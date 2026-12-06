/**
 * KrishiMitra Lightweight Backend Server (Node.js built-ins only — zero npm install required)
 * Provides:
 *  1. Static file hosting for the portal
 *  2. WhatsApp OTP generation & verification (/api/auth/send-otp, /api/auth/verify-otp)
 *     - Live mode via Meta WhatsApp Business Cloud API (WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID)
 *     - Or Twilio WhatsApp API (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_WHATSAPP_FROM)
 *     - Safe Demo Sandbox fallback when API credentials are not configured
 *  3. Continuous Daily Mandi Price sync (/api/mandi-prices)
 *     - Live mode via Agmarknet / data.gov.in API (DATA_GOV_API_KEY)
 *     - Automatic scheduled refresh every 15 minutes
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const { openAdminContent } = require("./admin-content-db.cjs");
const { openFarmerServices } = require("./farmer-services-db.cjs");
const https = require("https");

// Load .env file if present
const backendEnv = path.join(__dirname, ".env");
const envPath = fs.existsSync(backendEnv) ? backendEnv : path.join(__dirname, "..", ".env");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
const BACKEND_DIR = __dirname;
const FRONTEND_DIR = path.join(__dirname, "..", "frontend");
const readFarmerServices = openFarmerServices(BACKEND_DIR);
const contactDb = new DatabaseSync(path.join(BACKEND_DIR, ".contacts.sqlite"));
contactDb.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS contact_submissions (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    message TEXT NOT NULL,
    submitted_at TEXT NOT NULL
  );
`);
const insertContact = contactDb.prepare("INSERT INTO contact_submissions(name, message, submitted_at) VALUES (?, ?, ?)");
const listContacts = contactDb.prepare("SELECT id, name, message, submitted_at FROM contact_submissions ORDER BY id DESC");

const adminContent = openAdminContent(BACKEND_DIR);
const cropDb = adminContent.db;
const listDistricts = cropDb.prepare("SELECT id, name FROM districts ORDER BY name");
const getDistrict = cropDb.prepare("SELECT name, soil FROM districts WHERE id = ?");
const getDistrictCrops = cropDb.prepare(`
  SELECT crops.id, crops.name, crops.guide, district_crops.listing, managed_crops.category
  FROM district_crops JOIN crops ON crops.id = district_crops.crop_id
  LEFT JOIN managed_crops ON managed_crops.id = crops.id
  WHERE district_id = ?
  ORDER BY crops.name COLLATE NOCASE
`);
const cropTranslations = new Map();

async function translateCropRegion(region, language) {
  const result = structuredClone(region);
  const fields = [[result.district, "soil"]];
  for (const crop of result.crops) {
    if (crop.guide) for (const key of Object.keys(crop.guide)) {
      if (key !== "cropName") fields.push([crop.guide, key]);
    }
  }
  const endpoint = new URL("https://translation.googleapis.com/language/translate/v2");
  endpoint.searchParams.set("key", process.env.GOOGLE_TRANSLATE_API_KEY);
  const groups = [];
  for (let start = 0; start < fields.length; start += 25) groups.push(fields.slice(start, start + 25));
  await Promise.all(groups.map(async group => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: group.map(([obj, key]) => obj[key]), source: "en", target: language, format: "text" }),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("Crop translation failed");
    const { data } = await response.json();
    if (data.translations.length !== group.length) throw new Error("Incomplete crop translation");
    group.forEach(([obj, key], index) => { obj[key] = data.translations[index].translatedText; });
  }));
  return { ...result, translated: true };
}


const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

// In-memory OTP store: phone -> { otp, expiresAt, attempts }
const otpStore = new Map();
const sessionStore = new Map();

function readPortalOverrides() {
  return JSON.parse(adminContent.settings().overrides);
}

function isLocalAdmin(req, url) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    (!req.headers.origin || req.headers.origin === url.origin);
}

// Mandi cache refreshed automatically on schedule
const MANDI_REFRESH_MS = 15 * 60 * 1000;
const mandiCache = {
  source: "msp-reference",
  updatedAt: new Date().toISOString(),
  rates: {
    paddy: { min: 2380, max: 2560, modal: 2461, market: "Gangavathi APMC (Ref)", arrivalDate: null },
    ragi: { min: 4850, max: 5350, modal: 5205, market: "Tumakuru APMC (Ref)", arrivalDate: null },
    maize: { min: 2220, max: 2490, modal: 2400, market: "Davangere APMC (Ref)", arrivalDate: null },
    jowar: { min: 3850, max: 4210, modal: 4073, market: "Vijayapura APMC (Ref)", arrivalDate: null },
    "red-gram": { min: 7650, max: 8280, modal: 8000, market: "Kalaburagi APMC (Ref)", arrivalDate: null },
    groundnut: { min: 7150, max: 7740, modal: 7517, market: "Challakere APMC (Ref)", arrivalDate: null },
    cotton: { min: 8050, max: 8790, modal: 8667, market: "Raichur APMC (Ref)", arrivalDate: null },
    sugarcane: { min: 350, max: 390, modal: 365, market: "Belagavi Mill Zone (FRP)", arrivalDate: null }
  }
};

function normalizeIndianPhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return digits;
  }
  return null;
}

function httpsJsonRequest(urlString, options = {}, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(urlString);
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = https.request(
      {
        hostname: urlObj.hostname,
        port: urlObj.port || 443,
        path: urlObj.pathname + urlObj.search,
        method: options.method || "GET",
        headers: {
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          ...(options.headers || {})
        }
      },
      res => {
        let data = "";
        res.on("data", chunk => (data += chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data || "{}");
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
            }
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error("Request timeout"));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function deliverOtpViaWhatsApp(phoneE164NoPlus, otp) {
  const metaToken = process.env.WHATSAPP_TOKEN;
  const metaPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const templateName = process.env.WHATSAPP_OTP_TEMPLATE || "krishimitra_otp";
  const templateLang = process.env.WHATSAPP_OTP_LANG || "en_US";

  if (metaToken && metaPhoneId) {
    const endpoint = `https://graph.facebook.com/v21.0/${metaPhoneId}/messages`;
    const body =
      process.env.WHATSAPP_SEND_TEXT === "true"
        ? {
            messaging_product: "whatsapp",
            to: phoneE164NoPlus,
            type: "text",
            text: {
              body: `KrishiMitra Login OTP: ${otp}. Valid for 5 minutes. Do not share this code.`
            }
          }
        : {
            messaging_product: "whatsapp",
            to: phoneE164NoPlus,
            type: "template",
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: "body",
                  parameters: [{ type: "text", text: otp }]
                },
                {
                  type: "button",
                  sub_type: "url",
                  index: "0",
                  parameters: [{ type: "text", text: otp }]
                }
              ]
            }
          };

    await httpsJsonRequest(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${metaToken}` }
    }, body);

    return { mode: "whatsapp-cloud-api", sent: true };
  }

  return { mode: "demo", sent: false };
}

const COMMODITY_MATCHERS = [
  { id: "paddy", keywords: ["paddy", "dhan", "rice"] },
  { id: "ragi", keywords: ["ragi", "finger millet"] },
  { id: "maize", keywords: ["maize"] },
  { id: "jowar", keywords: ["jowar", "sorghum"] },
  { id: "red-gram", keywords: ["arhar", "tur", "red gram", "pigeon pea"] },
  { id: "groundnut", keywords: ["groundnut"] },
  { id: "cotton", keywords: ["cotton"] },
  { id: "sugarcane", keywords: ["sugarcane"] }
];

const districtMandiCache = new Map();
const districtMarketNames = {
  Bagalkote: ["Bagalkot"], Ballari: ["Bellary"], Belagavi: ["Belgaum"],
  "Bengaluru Rural": ["Bangalore Rural", "Bengaluru (Rural)"],
  "Bengaluru Urban": ["Bangalore", "Bangalore Urban", "Bengaluru (Urban)"],
  Chamarajanagar: ["Chamaraj Nagar"], Chikkaballapura: ["Chikkaballapur", "Chikballapur"],
  Chikkamagaluru: ["Chikmagalur", "Chikmagalore"], Davanagere: ["Davangere"],
  Kalaburagi: ["Gulbarga"], Kodagu: ["Coorg"], Mysuru: ["Mysore"],
  Ramanagara: ["Bengaluru South", "Ramanagaram"], Shivamogga: ["Shimoga"],
  Tumakuru: ["Tumkur"], Vijayapura: ["Bijapur"], Vijayanagara: ["Vijayanagar"]
};

function marketKey(value) {
  return String(value || "").toLowerCase()
    .replace(/\bdistrict\b/g, "").replace(/[^a-z]/g, "");
}

function marketDate(value) {
  const raw = String(value || "").trim();
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : raw.slice(0, 10);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso) : null;
  return parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

function getLocalMandiRates(records, districtNames, localCrops) {
  const districtKeys = new Set(districtNames.map(marketKey));
  const commodities = new Map();
  const extraAliases = {
    "bengal-gram": ["Bengal Gram", "Chana", "Chick Peas"],
    "black-gram": ["Urad"],
    "green-gram": ["Moong"],
    "red-gram": ["Red gram/Arhar/Tur"],
    bajra: ["Pearl Millet", "Sajje"], chilli: ["Dry Chillies", "Chillies", "Green Chilli"],
    "horse-gram": ["Kulthi"], pepper: ["Black Pepper"], soybean: ["Soyabean"],
    "field-bean": ["Avare", "Field Beans", "Green Avare"],
    cashew: ["Cashewnuts"], banana: ["Banana - Green"], sunflower: ["Sunflower/Sunflower Seed"]
  };
  for (const crop of localCrops) {
    const aliases = COMMODITY_MATCHERS.find(matcher => matcher.id === crop.id)?.keywords || [];
    const listing = crop.listing.split("(")[0].trim();
    for (const name of [crop.id, listing, ...aliases, ...(extraAliases[crop.id] || [])]) {
      commodities.set(marketKey(name), crop.id);
    }
  }
  const rates = {};
  for (const record of records) {
    if (marketKey(record.state) !== "karnataka" || !districtKeys.has(marketKey(record.district))) continue;
    const id = commodities.get(marketKey(String(record.commodity || "").split("(")[0]));
    const modal = Number(record.modal_price);
    const arrivalDate = marketDate(record.arrival_date);
    const market = String(record.market || "").trim();
    if (!id || !market || !arrivalDate || !Number.isFinite(modal) || modal <= 0) continue;
    const previous = rates[id];
    if (previous && (previous.arrivalDate > arrivalDate ||
        (previous.arrivalDate === arrivalDate && previous.market.localeCompare(market) <= 0))) continue;
    rates[id] = {
      modal, market, arrivalDate,
      min: Number(record.min_price) > 0 ? Number(record.min_price) : null,
      max: Number(record.max_price) > 0 ? Number(record.max_price) : null,
      variety: String(record.variety || "")
    };
  }
  return rates;
}

const publicMandiBase = "https://mandi-api.onrender.com/v1";
const publicMarketCache = { markets: null, expiresAt: 0, pending: null };

async function fetchPublicMandi(path, params) {
  const query = new URLSearchParams({ state: "Karnataka", ...params });
  const response = await fetch(`${publicMandiBase}/${path}?${query}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(path === "markets" ? 25000 : 10000)
  });
  if (!response.ok) throw new Error(`Public mandi feed returned HTTP ${response.status}`);
  const body = await response.json();
  if (body.success !== true || !Array.isArray(body.data)) throw new Error("Invalid public mandi response");
  return body.data;
}

function publicKarnatakaMarkets() {
  if (publicMarketCache.markets && Date.now() < publicMarketCache.expiresAt) return publicMarketCache.markets;
  if (!publicMarketCache.pending) {
    publicMarketCache.pending = fetchPublicMandi("markets", {})
      .then(markets => {
        publicMarketCache.markets = markets;
        publicMarketCache.expiresAt = Date.now() + 6 * 60 * 60 * 1000;
        return markets;
      })
      .catch(error => {
        if (publicMarketCache.markets) return publicMarketCache.markets;
        throw error;
      })
      .finally(() => { publicMarketCache.pending = null; });
  }
  return publicMarketCache.pending;
}

async function publicDistrictRecords(districtNames) {
  const districtKeys = new Set(districtNames.map(marketKey));
  const directory = await publicKarnatakaMarkets();
  const markets = [...new Set(directory
    .filter(entry => districtKeys.has(marketKey(entry.district)))
    .map(entry => typeof entry.market === "string" ? entry.market.trim() : "")
    .filter(Boolean))];

  const records = [];
  let failed = false;
  for (let start = 0; start < markets.length; start += 5) {
    const batch = markets.slice(start, start + 5);
    const results = await Promise.allSettled(batch.map(market => fetchPublicMandi("prices", { market })));
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        const market = marketKey(batch[index]);
        records.push(...result.value.filter(record => marketKey(record.market) === market &&
          districtKeys.has(marketKey(record.district))));
      } else {
        failed = true;
      }
    });
  }
  if (failed && !records.length) throw new Error("Public district reports unavailable");
  return records;
}

function districtMandiPrices(id, district, force) {
  const apiKey = process.env.DATA_GOV_API_KEY;
  const key = Number(id);
  const provider = apiKey ? "data-gov-in" : "public-mandi-api";
  const payload = (source, rates = {}, updatedAt = null) =>
    ({ ok: true, districtId: key, source, provider, rates, updatedAt });

  const entry = districtMandiCache.get(key) || {};
  if (entry.promise) return entry.promise;
  const age = Date.now() - (entry.checkedAt || 0);
  if (entry.result && age < (force || entry.result.source === "unavailable" ? 15000 : MANDI_REFRESH_MS)) {
    return entry.result;
  }

  entry.promise = (async () => {
    try {
      const districtNames = [district.name, ...(districtMarketNames[district.name] || [])];
      const resource = process.env.AGMARKNET_RESOURCE_ID || "9ef84268-d588-465a-a308-a864a43d0070";
      const crops = getDistrictCrops.all(key);
      const records = [];
      let rates = {};
      if (!apiKey) {
        rates = getLocalMandiRates(await publicDistrictRecords(districtNames), districtNames, crops);
      }
      for (const name of apiKey ? districtNames : []) {
        const url = new URL(`https://api.data.gov.in/resource/${encodeURIComponent(resource)}`);
        url.search = new URLSearchParams({
          "api-key": apiKey, format: "json", limit: "1000",
          "filters[state]": "Karnataka", "filters[district]": name,
          "sort[arrival_date]": "desc"
        });
        const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
        if (!response.ok) throw new Error("Mandi feed unavailable");
        const data = await response.json();
        if (!Array.isArray(data.records)) throw new Error("Invalid mandi response");
        records.push(...data.records);
        rates = getLocalMandiRates(records, districtNames, crops);
        if (Object.keys(rates).length) break;
      }
      entry.result = payload(Object.keys(rates).length ? "agmarknet-live" : "no-reports", rates, new Date().toISOString());
    } catch {
      const last = entry.result;
      entry.result = last && Object.keys(last.rates).length
        ? payload("cached", last.rates, last.updatedAt) : payload("unavailable");
    } finally {
      entry.checkedAt = Date.now();
      entry.promise = null;
    }
    return entry.result;
  })();
  districtMandiCache.set(key, entry);
  return entry.promise;
}

async function refreshMandiFromAgmarknet() {
  const apiKey = process.env.DATA_GOV_API_KEY;
  if (!apiKey) {
    mandiCache.updatedAt = new Date().toISOString();
    return;
  }

  try {
    const resourceId = process.env.AGMARKNET_RESOURCE_ID || "9ef84268-d588-465a-a308-a864a43d0070";
    const stateFilter = process.env.AGMARKNET_STATE || "Karnataka";
    const url = `https://api.data.gov.in/resource/${resourceId}?api-key=${encodeURIComponent(apiKey)}&format=json&limit=100&filters%5Bstate%5D=${encodeURIComponent(stateFilter)}`;
    const json = await httpsJsonRequest(url);
    const records = Array.isArray(json.records) ? json.records : [];

    if (records.length > 0) {
      let updatedCount = 0;
      for (const matcher of COMMODITY_MATCHERS) {
        const match = records.find(r => {
          const name = String(r.commodity || "").toLowerCase();
          return matcher.keywords.some(kw => name.includes(kw));
        });
        if (match) {
          const min = Number(match.min_price);
          const max = Number(match.max_price);
          const modal = Number(match.modal_price);
          if (Number.isFinite(modal) && modal > 0) {
            mandiCache.rates[matcher.id] = {
              min: Number.isFinite(min) && min > 0 ? min : modal,
              max: Number.isFinite(max) && max > 0 ? max : modal,
              modal,
              market: [match.market, match.district].filter(Boolean).join(", ") || "Karnataka APMC",
              arrivalDate: match.arrival_date || null
            };
            updatedCount++;
          }
        }
      }
      if (updatedCount > 0) {
        mandiCache.source = "agmarknet-live";
      }
    }
    mandiCache.updatedAt = new Date().toISOString();
  } catch (err) {
    console.warn("[Mandi Sync] Agmarknet refresh skipped:", err.message);
  }
}

refreshMandiFromAgmarknet();
setInterval(refreshMandiFromAgmarknet, MANDI_REFRESH_MS);

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      if (raw === null) return;
      raw += chunk;
      if (raw.length > limit) {
        raw = null;
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (raw === null) return;
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    return res.end();
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = reqUrl.pathname;

  if (pathname === "/api/contact" && req.method === "POST") {
    let body;
    try {
      body = await readBody(req, 24000);
    } catch {
      return sendJson(res, 400, { error: "Invalid contact submission." });
    }
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!name || !message || name.length > 120 || message.length > 4000) {
      return sendJson(res, 400, { error: "Enter a name and a message within the allowed lengths." });
    }
    try {
      const result = insertContact.run(name, message, new Date().toISOString());
      return sendJson(res, 201, { ok: true, id: Number(result.lastInsertRowid) });
    } catch (error) {
      console.warn("[Contact] Save failed:", error.code);
      return sendJson(res, 503, { error: "Contact submission is temporarily unavailable." });
    }
  }

  if (pathname === "/api/admin/contact" && req.method === "GET") {
    const localAddress = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(reqUrl.hostname);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (!localAddress || !localHost) {
      res.statusCode = 403;
      return res.end(JSON.stringify({ error: "Open the admin panel on localhost to view submissions." }));
    }
    try {
      return res.end(JSON.stringify({ submissions: listContacts.all() }));
    } catch (error) {
      console.warn("[Contact] Read failed:", error.code);
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "Contact submissions could not be loaded." }));
    }
  }

  if (req.method === "GET" && pathname === "/api/farmer-services") {
    try {
      return sendJson(res, 200, adminContent.publishedServices(readFarmerServices()));
    } catch (error) {
      console.warn("[Farmer Services] Catalog read failed:", error.message);
      return sendJson(res, 503, { error: "Farmer Services is temporarily unavailable." });
    }
  }

  if (pathname === "/api/admin/content" && ["GET", "POST"].includes(req.method)) {
    if (!isLocalAdmin(req, reqUrl)) return sendJson(res, 403, { error: "Open Admin Panel 1563 on localhost to manage content." });
    try {
      if (req.method === "GET") return sendJson(res, 200, adminContent.readCatalog(readFarmerServices()));
      const { kind, record } = await readBody(req);
      const id = adminContent.update(kind, record, readFarmerServices());
      cropTranslations.clear();
      districtMandiCache.clear();
      return sendJson(res, 200, { ok: true, id, revision: adminContent.settings().revision });
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/districts") {
    return sendJson(res, 200, listDistricts.all());
  }

  if (req.method === "GET" && pathname === "/api/district-crops") {
    const id = Number(reqUrl.searchParams.get("district"));
    const district = Number.isSafeInteger(id) ? getDistrict.get(id) : null;
    if (!district) return sendJson(res, 404, { error: "Select a Karnataka district." });
    const crops = getDistrictCrops.all(id).map(crop => ({
      ...crop,
      guide: crop.guide ? JSON.parse(crop.guide) : null
    }));
    const region = { district, crops, revision: adminContent.settings().revision };
    const language = reqUrl.searchParams.get("lang");
    if (process.env.GOOGLE_TRANSLATE_API_KEY && ["kn", "hi", "mr"].includes(language)) {
      const cacheKey = `${id}:${language}:${region.revision}`;
      if (!cropTranslations.has(cacheKey)) cropTranslations.set(cacheKey, translateCropRegion(region, language));
      try {
        return sendJson(res, 200, await cropTranslations.get(cacheKey));
      } catch {
        cropTranslations.delete(cacheKey);
      }
    }
    return sendJson(res, 200, region);
  }

  if (req.method === "POST" && pathname === "/api/auth/send-otp") {
    try {
      const body = await readBody(req);
      const phone = normalizeIndianPhone(body.phone);
      if (!phone) {
        return sendJson(res, 400, { ok: false, error: "Enter a valid 10-digit Indian mobile number." });
      }
      const otp = String(crypto.randomInt(1000, 9999));
      otpStore.set(phone, {
        otp,
        expiresAt: Date.now() + 5 * 60 * 1000,
        attempts: 0
      });

      const delivery = await deliverOtpViaWhatsApp(phone, otp);
      const masked = `+${phone.slice(0, 2)} ${phone.slice(2, 4)}••••${phone.slice(-4)}`;

      return sendJson(res, 200, {
        ok: true,
        mode: delivery.mode,
        maskedPhone: masked,
        expiresInSeconds: 300,
        ...(delivery.mode === "demo" ? { demoOtp: otp } : {})
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || "Unable to generate OTP." });
    }
  }

  if (req.method === "POST" && pathname === "/api/auth/verify-otp") {
    try {
      const body = await readBody(req);
      const phone = normalizeIndianPhone(body.phone);
      const otp = String(body.otp || "").trim();
      if (!phone || !/^\d{4}$/.test(otp)) {
        return sendJson(res, 400, { ok: false, error: "Enter a valid mobile number and 4-digit OTP." });
      }

      const record = otpStore.get(phone);
      if (!record || Date.now() > record.expiresAt) {
        otpStore.delete(phone);
        return sendJson(res, 400, { ok: false, error: "OTP expired or not requested. Please resend OTP." });
      }

      record.attempts += 1;
      if (record.attempts > 5) {
        otpStore.delete(phone);
        return sendJson(res, 429, { ok: false, error: "Too many invalid attempts. Request a new OTP." });
      }

      if (record.otp !== otp) {
        return sendJson(res, 401, { ok: false, error: "Incorrect OTP. Please try again." });
      }

      otpStore.delete(phone);
      const token = crypto.randomBytes(24).toString("hex");
      sessionStore.set(token, { phone, createdAt: Date.now() });

      return sendJson(res, 200, {
        ok: true,
        token,
        phone: `+91 ${phone.slice(2)}`
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || "Verification failed." });
    }
  }

  if (req.method === "GET" && pathname === "/api/portal-data") {
    return sendJson(res, 200, { ok: true, revision: adminContent.settings().revision, overrides: readPortalOverrides(), articles: adminContent.articles() });
  }

  if (req.method === "POST" && pathname === "/api/portal-data") {
    if (!isLocalAdmin(req, reqUrl)) return sendJson(res, 403, { error: "Open Admin Panel 1563 on localhost to manage content." });
    try {
      const body = await readBody(req);
      const overrides = body && typeof body === "object" ? body : {};
      adminContent.writeOverrides(overrides);

      if (overrides.mandiRates && typeof overrides.mandiRates === "object") {
        for (const [cropId, val] of Object.entries(overrides.mandiRates)) {
          if (val && Number.isFinite(Number(val.modal)) && Number(val.modal) > 0) {
            mandiCache.rates[cropId] = {
              min: Number(val.min) || Number(val.modal),
              max: Number(val.max) || Number(val.modal),
              modal: Number(val.modal),
              market: String(val.market || "Admin Updated Rate"),
              arrivalDate: new Date().toISOString().slice(0, 10)
            };
          }
        }
        mandiCache.updatedAt = new Date().toISOString();
      }
      return sendJson(res, 200, { ok: true, overrides });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || "Unable to save portal data." });
    }
  }

  if (req.method === "GET" && pathname === "/api/mandi-prices") {
    const districtParam = reqUrl.searchParams.get("district");
    if (districtParam !== null) {
      const id = Number(districtParam);
      const district = Number.isSafeInteger(id) ? getDistrict.get(id) : null;
      if (!district) return sendJson(res, 404, { ok: false, error: "Unknown district." });
      return sendJson(res, 200, await districtMandiPrices(id, district, reqUrl.searchParams.get("force") === "1"));
    }
    if (reqUrl.searchParams.get("force") === "1") {
      await refreshMandiFromAgmarknet();
    }
    const savedOverrides = readPortalOverrides();
    const mergedRates = { ...mandiCache.rates };
    if (savedOverrides.mandiRates && typeof savedOverrides.mandiRates === "object") {
      for (const [cropId, val] of Object.entries(savedOverrides.mandiRates)) {
        if (val && Number.isFinite(Number(val.modal)) && Number(val.modal) > 0) {
          mergedRates[cropId] = {
            min: Number(val.min) || Number(val.modal),
            max: Number(val.max) || Number(val.modal),
            modal: Number(val.modal),
            market: String(val.market || "Admin Updated Rate"),
            arrivalDate: val.arrivalDate || new Date().toISOString().slice(0, 10)
          };
        }
      }
    }
    return sendJson(res, 200, {
      ok: true,
      source: mandiCache.source,
      updatedAt: mandiCache.updatedAt,
      refreshIntervalSeconds: MANDI_REFRESH_MS / 1000,
      rates: mergedRates
    });
  }

  // Static URLs are relative to the frontend folder.
  const relPath = pathname === "/" ? "index.html" : pathname === "/1563" ? "1563.html" : pathname.slice(1);
  if (relPath.split(/[\\/]/).some(part => part.startsWith("."))) {
    res.writeHead(404);
    return res.end("Not found");
  }
  const filePath = path.resolve(FRONTEND_DIR, relPath);
  const relativeFile = path.relative(FRONTEND_DIR, filePath);
  if (relativeFile === ".." || relativeFile.startsWith(".." + path.sep) || path.isAbsolute(relativeFile)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": relPath === "manifest.json"
        ? "application/manifest+json; charset=utf-8"
        : MIME_TYPES[ext] || "application/octet-stream"
    };
    if (relPath === "sw.js" || relPath === "manifest.json") headers["Cache-Control"] = "no-cache";
    res.writeHead(200, headers);
    res.end(content);
  });
});

server.listen(PORT, () => {
  console.log(`KrishiMitra server running at http://localhost:${PORT}`);
});
