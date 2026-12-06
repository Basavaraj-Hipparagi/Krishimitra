const I18N = window.KRISHI_I18N || {};
const PDF_CROPS = window.KRISHI_PDF_CROPS || [];
const SCHEMES_DATA = window.KRISHI_SCHEMES_DATA || [];
const INSURANCE_DATA = window.KRISHI_INSURANCE_DATA || {};

let currentLang = "en";
let activeCategory = "all";
let searchQuery = "";
let selectedCropId = PDF_CROPS[0]?.id || "paddy";
let activeDetailTab = "all";
let isDrawerOpen = false;

let activeSchemeFilter = "all";
let selectedSchemeId = SCHEMES_DATA[0]?.id || "pm-kisan";
let isSchemeDrawerOpen = false;

let activeInsuranceTab = "pmfby";
let isInsuranceExpanded = false;

let mandiCategory = "all";
let mandiSort = "high";
let mandiView = "cards";
let mandiLiveData = null; // { source, updatedAt, rates }
let mandiPollTimer = null;

let locationState = "idle"; // 'idle' | 'unsupported' | 'requesting' | 'received' | 'denied' | 'offline'
let lastWeatherData = null;
let weatherRequest = 0;
let locationRequest = 0;
let feedbackStatusKey = "";

// Farmer WhatsApp OTP Auth State
let farmerSession = null;
let translatedFarmRegion = null;
const usesCropDatabase = location.protocol !== "file:";

function normalizeDistrict(value) {
  const key = String(value || "").toLowerCase().replace(/\bdistrict\b/g, "").replace(/[^a-z]/g, "");
  return ({
    belgaum:"belagavi", belgavi:"belagavi", bellary:"ballari", bagalkot:"bagalkote",
    bangaloreurban:"bengaluruurban", bangalorerural:"bengalururural", bengalurusouth:"ramanagara",
    chikkaballapur:"chikkaballapura", chickmagalur:"chikkamagaluru", chikkamagalur:"chikkamagaluru",
    gulbarga:"kalaburagi", bijapur:"vijayapura", davangere:"davanagere",
    mysore:"mysuru", shimoga:"shivamogga", tumkur:"tumakuru", chamarajanagara:"chamarajanagar"
  })[key] || key;
}

function matchFarmLocation(address, districts) {
  if (address.country_code !== "in" || !/karnataka/i.test(address.state || "")) return null;
  function findDistrict(name) {
    return name && districts.find(item => normalizeDistrict(item.name) === normalizeDistrict(name));
  }
  const areas = [address.state_district, address.district, address.county, address.region];
  const district = areas.map(findDistrict).find(Boolean);
  if (!district) return null;
  const markedTaluk = Object.values(address).find(value =>
    typeof value === "string" && /\b(?:taluk(?:a)?|tehsil|subdistrict)\b/i.test(value));
  const taluk = address.taluk || address.tehsil || address.subdistrict || address.sub_district || markedTaluk ||
    [address.county, address.district, address.state_district].find(value => value && !findDistrict(value));
  return { id: district.id, taluk: taluk?.replace(/\s+(?:taluk(?:a)?|tehsil|subdistrict)\s*$/i, "").trim() || null };
}

function visibleFarmRegion() {
  const region = farmerSession?.region;
  return translatedFarmRegion?.source === region && translatedFarmRegion?.language === currentLang
    ? translatedFarmRegion.data : region;
}

async function translateFarmRegion() {
  const region = farmerSession?.region;
  const language = currentLang;
  if (!region || language === "en") return;
  if (translatedFarmRegion?.source === region && translatedFarmRegion.language === language) return;
  try {
    const query = new URLSearchParams({ district: region.id, lang: language });
    const response = await fetch(`/api/district-crops?${query}`, { signal: AbortSignal.timeout(22000) });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.translated || farmerSession?.region !== region || currentLang !== language) return;
    translatedFarmRegion = { source: region, language, data: { ...region, ...data } };
    renderCropCards();
    if (isDrawerOpen) renderCropDetail(false);
  } catch {
    // Keep bundled translations when online translation is unavailable.
  }
}

function farmLocationLine(region) {
  return `${t("farmTaluk")}: ${region.taluk || t("farmTalukUnknown")} · ${t("farmDistrict")}: ${(window.KRISHI_DISTRICT_NAMES?.[currentLang]?.[region.id - 1] || region.district.name)}`;
}

let activeOtpPhone = "";
let fallbackDemoOtp = null;
let pendingProtectedAction = null;
let activePage = "home";

// Live Admin Overrides (from 1563.html via localStorage + /api/portal-data)
let portalOverrides = {
  cropEdits: {},
  customCrops: [],
  schemeEdits: {},
  customSchemes: [],
  insuranceEdits: null,
  mandiRates: {}
};

function loadLocalOverrides() {
  try {
    const raw = localStorage.getItem("krishiPortalOverrides");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        portalOverrides = {
          cropEdits: parsed.cropEdits || {},
          customCrops: Array.isArray(parsed.customCrops) ? parsed.customCrops : [],
          schemeEdits: parsed.schemeEdits || {},
          customSchemes: Array.isArray(parsed.customSchemes) ? parsed.customSchemes : [],
          insuranceEdits: parsed.insuranceEdits || null,
          mandiRates: parsed.mandiRates || {}
        };
      }
    }
  } catch (_) {}
}

let publishedRevision;
let publishedArticles = [];
let syncingPublishedContent = false;

function renderPublishedArticles() {
  const labels = {
    en: ["Agriculture Information", "Other Related Information"],
    kn: ["ಕೃಷಿ ಮಾಹಿತಿ", "ಇತರೆ ಸಂಬಂಧಿತ ಮಾಹಿತಿ"],
    hi: ["कृषि की जानकारी", "अन्य संबंधित जानकारी"],
    mr: ["शेतीविषयक माहिती", "इतर संबंधित माहिती"]
  };
  for (const container of document.querySelectorAll("[data-managed-articles]")) {
    const category = container.dataset.managedArticles;
    const items = publishedArticles.filter(item => item.category === category);
    container.hidden = !items.length;
    container.replaceChildren();
    if (!items.length) continue;
    const title = document.createElement("h3");
    title.style.gridColumn = "1 / -1";
    title.textContent = (labels[currentLang] || labels.en)[category === "agriculture" ? 0 : 1];
    container.append(title);
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.heading)) groups.set(item.heading, []);
      groups.get(item.heading).push(item);
    }
    for (const [heading, entries] of groups) {
      const group = document.createElement("section");
      const name = document.createElement("h4");
      name.textContent = heading;
      group.append(name);
      for (const item of entries) {
        const article = document.createElement("article");
        const title = document.createElement("h5");
        const body = document.createElement("p");
        title.textContent = item.title;
        body.textContent = item.body;
        body.style.whiteSpace = "pre-line";
        article.append(title, body);
        group.append(article);
      }
      container.append(group);
    }
  }
}

async function syncPublishedDistrict(revision) {
  const session = farmerSession;
  const region = session?.region;
  if (!region || region.revision === revision) return false;
  const response = await fetch("/api/district-crops?district=" + encodeURIComponent(region.id),
    { cache: "no-store", signal: AbortSignal.timeout(6000) });
  if (!response.ok) return false;
  const updated = await response.json();
  if (farmerSession !== session || session.region !== region) return false;
  session.region = { ...region, ...updated };
  session.locationText = farmLocationLine(session.region);
  document.getElementById("farmerLocLabel").textContent = session.locationText;
  try { sessionStorage.setItem("krishiFarmerSession", JSON.stringify(session)); } catch {}
  void translateFarmRegion();
  return true;
}

async function syncOverridesFromServer() {
  if (syncingPublishedContent) return;
  syncingPublishedContent = true;
  try {
    const res = await fetch("/api/portal-data", { cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.ok) return;
    const changed = publishedRevision !== data.revision;
    if (changed) {
      publishedRevision = data.revision;
      publishedArticles = Array.isArray(data.articles) ? data.articles : [];
      renderPublishedArticles();
      const ov = data.overrides || {};
      if (Object.keys(ov).length > 0) {
        portalOverrides = {
          cropEdits: ov.cropEdits || {},
          customCrops: Array.isArray(ov.customCrops) ? ov.customCrops : [],
          schemeEdits: ov.schemeEdits || {},
          customSchemes: Array.isArray(ov.customSchemes) ? ov.customSchemes : [],
          insuranceEdits: ov.insuranceEdits || null,
          mandiRates: ov.mandiRates || {}
        };
        try { localStorage.setItem("krishiPortalOverrides", JSON.stringify(portalOverrides)); } catch {}
      }
      window.FarmerServices?.refresh();
    }
    const updatedDistrict = typeof data.revision === "number" && await syncPublishedDistrict(data.revision).catch(() => false);
    if (!changed && !updatedDistrict) return;
    renderCropCards();
    renderSchemes();
    if (isInsuranceExpanded) renderInsurance();
    renderMandiSection();
    if (updatedDistrict) void fetchLiveMandiRates();
    if (isDrawerOpen) {
      if (getAllCropsForLang(currentLang).some(crop => crop.id === selectedCropId)) renderCropDetail(false);
      else closeCropDrawer();
    }
    if (isSchemeDrawerOpen) renderSchemeDetail(false);
  } catch {
    // Retry at the next refresh and keep the currently rendered information.
  } finally {
    syncingPublishedContent = false;
  }
}

loadLocalOverrides();

function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container || !message) return;
  const icons = { success: "✅", error: "❌", info: "ℹ️" };
  const toast = document.createElement("div");
  toast.className = `toast-pop toast-${type}`;
  toast.setAttribute("role", "status");
  toast.innerHTML = `
    <span class="toast-ico" aria-hidden="true">${icons[type] || icons.info}</span>
    <span>${escapeHtml(message)}</span>
    <button type="button" class="toast-close" aria-label="Dismiss notification">×</button>
  `;
  const dismiss = () => {
    toast.classList.add("toast-exit");
    setTimeout(() => toast.remove(), 260);
  };
  toast.querySelector(".toast-close")?.addEventListener("click", dismiss);
  container.appendChild(toast);
  setTimeout(dismiss, 4200);
}

function t(key) {
  return I18N[currentLang]?.[key] ?? I18N.en?.[key] ?? "";
}

function isLoggedIn() {
  return Boolean(farmerSession && farmerSession.phone);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

/* ==================== INDICATOR HELPERS ==================== */
function positionPillIndicator(container, indicator) {
  if (!container || !indicator) return;
  const activeBtn = container.querySelector(".tab-btn.active");
  if (!activeBtn || activeBtn.offsetWidth === 0) return;
  indicator.style.width = `${activeBtn.offsetWidth}px`;
  indicator.style.height = `${activeBtn.offsetHeight}px`;
  indicator.style.transform = `translate(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px)`;
}

function positionUnderline(barId, underlineId) {
  const bar = document.getElementById(barId);
  const underline = document.getElementById(underlineId);
  if (!bar || !underline) return;
  const activeBtn = bar.querySelector(".detail-tab-btn.active");
  if (!activeBtn || activeBtn.offsetWidth === 0) return;
  underline.style.width = `${activeBtn.offsetWidth}px`;
  underline.style.transform = `translate(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop + activeBtn.offsetHeight - 3}px)`;
}

/* ==================== FARMER AUTH, PAGE SLIDE & LOCATION ==================== */
function switchPortalPage(pageName, forceAnimate = true) {
  if (!isLoggedIn()) return;
  const pages = document.querySelectorAll(".portal-page");
  const target = Array.from(pages).find(p => p.dataset.page === pageName) || pages[0];
  if (!target) return;

  activePage = target.dataset.page;
  pages.forEach(p => {
    p.classList.remove("active-page");
    if (p === target) {
      if (forceAnimate) {
        p.style.animation = "none";
        p.offsetHeight;
        p.style.animation = "";
      }
      p.classList.add("active-page");
      // Make sure reveal elements inside the switched page are visible immediately
      p.querySelectorAll(".reveal").forEach(r => r.classList.add("is-visible"));
    }
  });

  document.querySelectorAll("#mainNav a, #mobileNavDrawer a").forEach(a => {
    a.classList.toggle("active", a.dataset.pageLink === activePage);
  });

  window.scrollTo({ top: 0, behavior: "instant" });
  if (forceAnimate && activePage === "farmerServices") window.FarmerServices?.focusHeading();
  requestAnimationFrame(recalibrateIndicators);
}

function updateAuthUI() {
  const loggedIn = isLoggedIn();
  document.body.classList.toggle("farmer-authenticated", loggedIn);
  const explore = document.getElementById("exploreFarmerServices");
  explore.dataset.pageLink = loggedIn ? "farmerServices" : "schemes";
  explore.href = "#" + explore.dataset.pageLink;

  const loginOpenBtn = document.getElementById("loginOpen");
  const authPill = document.getElementById("farmerAuthPill");
  const locBar = document.getElementById("farmerLocationBar");
  const phoneShort = document.getElementById("farmerPhoneShort");
  const phoneBadge = document.getElementById("farmerPhoneBadge");

  loginOpenBtn?.classList.toggle("is-hidden", loggedIn);
  authPill?.classList.toggle("is-hidden", !loggedIn);
  locBar?.classList.toggle("is-hidden", !loggedIn);

  if (loggedIn && farmerSession) {
    if (phoneShort) phoneShort.textContent = farmerSession.phone;
    if (phoneBadge) phoneBadge.textContent = farmerSession.phone;
    if (farmerSession.locationText) {
      document.getElementById("farmerLocLabel").textContent = farmerSession.locationText;
    }
    switchPortalPage(activePage, false);
  } else {
    document.getElementById("profileDropdown")?.classList.add("is-hidden");
    document.getElementById("profileMenuBtn")?.setAttribute("aria-expanded", "false");
    isInsuranceExpanded = false;
    document.querySelectorAll(".portal-page").forEach(p => p.classList.remove("active-page"));
    document.getElementById("home")?.classList.add("active-page");
  }

  updateInsuranceGateUI();
  renderCropCards();
  renderSchemes();
  renderMandiSection();
}

function getOtpBoxes() {
  return Array.from(document.querySelectorAll("#otpSquareGroup .otp-digit-box"));
}

function syncOtpSquaresToHidden() {
  const boxes = getOtpBoxes();
  const code = boxes
    .map(b => {
      const v = b.value.replace(/\D/g, "").slice(0, 1);
      b.value = v;
      b.classList.toggle("filled", v.length === 1);
      return v;
    })
    .join("");
  const hidden = document.getElementById("farmerOtp");
  if (hidden) hidden.value = code;
  return code;
}

function clearOtpSquares(focusFirst = true) {
  const boxes = getOtpBoxes();
  boxes.forEach(b => {
    b.value = "";
    b.classList.remove("filled");
  });
  const hidden = document.getElementById("farmerOtp");
  if (hidden) hidden.value = "";
  if (focusFirst && boxes[0]) boxes[0].focus();
}

function shakeOtpSquares() {
  const group = document.getElementById("otpSquareGroup");
  if (!group) return;
  group.classList.remove("otp-shake");
  void group.offsetWidth;
  group.classList.add("otp-shake");
}

function openFarmerLoginModal(reasonKey = "modalSub", pending = null) {
  pendingProtectedAction = pending;
  const modal = document.getElementById("loginModal");
  const reasonEl = document.getElementById("loginGateReason");
  if (reasonEl) reasonEl.textContent = t(reasonKey);
  document.getElementById("loginError").textContent = "";
  modal.classList.add("show");
  if (!document.getElementById("otpVerifyForm").classList.contains("is-hidden")) {
    const firstEmpty = getOtpBoxes().find(b => !b.value) || getOtpBoxes()[0];
    firstEmpty?.focus();
  } else {
    document.getElementById("farmerPhone").focus();
  }
}

function closeFarmerLoginModal() {
  document.getElementById("loginModal").classList.remove("show");
}

function openLocationModal(statusText = "", isError = false) {
  const modal = document.getElementById("locationModal");
  if (!modal) return;
  const statusEl = document.getElementById("locModalStatus");
  if (statusEl) {
    if (statusText) {
      statusEl.textContent = statusText;
      statusEl.classList.remove("is-hidden");
      statusEl.classList.toggle("is-error", Boolean(isError));
    } else {
      statusEl.classList.add("is-hidden");
      statusEl.classList.remove("is-error");
    }
  }
  modal.classList.add("show");
}

function closeLocationModal() {
  document.getElementById("locationModal")?.classList.remove("show");
}

function normalizePhone10(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) return digits.slice(2);
  return null;
}

async function requestWhatsAppOtp(phone10) {
  const errEl = document.getElementById("loginError");
  const sendBtn = document.getElementById("sendOtpBtn");
  errEl.textContent = "";
  sendBtn.disabled = true;

  try {
    const res = await fetch("/api/auth/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: phone10 })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Unable to send OTP.");
    }
    activeOtpPhone = phone10;
    fallbackDemoOtp = null;
    showOtpVerifyStep(`+91 ${phone10}`, data.mode === "whatsapp-cloud-api" ? null : data.demoOtp);
  } catch (err) {
    // Fallback when index.html is opened via file:// without server.js running
    if (location.protocol === "file:" || err instanceof TypeError) {
      activeOtpPhone = phone10;
      fallbackDemoOtp = String(Math.floor(1000 + Math.random() * 9000));
      showOtpVerifyStep(`+91 ${phone10}`, fallbackDemoOtp);
    } else {
      errEl.textContent = err.message || t("invalidPhoneMsg");
    }
  } finally {
    sendBtn.disabled = false;
  }
}

function showOtpVerifyStep(formattedPhone, demoOtp) {
  document.getElementById("otpRequestForm").classList.add("is-hidden");
  document.getElementById("otpVerifyForm").classList.remove("is-hidden");
  const banner = document.getElementById("otpSentBanner");
  if (demoOtp) {
    banner.innerHTML = t("otpSentDemo").replace("{phone}", escapeHtml(formattedPhone)).replace("{otp}", escapeHtml(demoOtp));
  } else {
    banner.textContent = t("otpSentLive").replace("{phone}", formattedPhone);
  }
  clearOtpSquares(true);
}

async function verifyWhatsAppOtp(otpValue) {
  const errEl = document.getElementById("loginError");
  const verifyBtn = document.getElementById("verifyOtpBtn");
  errEl.textContent = "";
  verifyBtn.disabled = true;

  try {
    if (fallbackDemoOtp) {
      if (otpValue !== fallbackDemoOtp) {
        throw new Error(t("invalidOtpToast") || t("invalidOtpMsg"));
      }
      completeFarmerLogin(`+91 ${activeOtpPhone}`, `demo-${Date.now()}`);
      return;
    }

    const res = await fetch("/api/auth/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: activeOtpPhone, otp: otpValue })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || t("invalidOtpMsg"));
    }
    completeFarmerLogin(data.phone, data.token);
  } catch (err) {
    const msg = err.message || t("invalidOtpToast") || t("invalidOtpMsg");
    errEl.textContent = msg;
    shakeOtpSquares();
    showToast(t("invalidOtpToast") || msg, "error");
  } finally {
    verifyBtn.disabled = false;
  }
}

function completeFarmerLogin(phoneDisplay, token) {
  farmerSession = {
    phone: phoneDisplay,
    token,
    region: null,
    locationText: t("detectingLoc"),
    lat: null,
    lon: null
  };
  sessionStorage.setItem("krishiFarmerSession", JSON.stringify(farmerSession));
  closeFarmerLoginModal();

  // Reset modal forms for future logins
  document.getElementById("otpVerifyForm").classList.add("is-hidden");
  document.getElementById("otpRequestForm").classList.remove("is-hidden");
  clearOtpSquares(false);
  fallbackDemoOtp = null;

  updateAuthUI();
  fetchLiveMandiRates(true);
  startMandiAutoSync();
  showToast(t("loginSuccessToast") || "Login successful!", "success");

  if (pendingProtectedAction) {
    const action = pendingProtectedAction;
    pendingProtectedAction = null;
    if (action.type === "crop") {
      switchPortalPage("crops");
      if (getAllCropsForLang(currentLang).some(crop => crop.id === action.id)) openCropDrawer(action.id);
    } else if (action.type === "scheme") {
      switchPortalPage("schemes");
      openSchemeDrawer(action.id);
    } else if (action.type === "insurance") {
      switchPortalPage("insurance");
      isInsuranceExpanded = true;
      updateInsuranceGateUI();
    } else if (action.type === "page") {
      switchPortalPage(action.page);
    }
  } else {
    switchPortalPage("home");
  }

  showSavedFarmLocation();
}

function logoutFarmer() {
  farmerSession = null;
  mandiLiveData = null;
  sessionStorage.removeItem("krishiFarmerSession");
  window.FarmerServices?.reset();
  if (mandiPollTimer) {
    clearInterval(mandiPollTimer);
    mandiPollTimer = null;
  }
  closeLocationModal();
  if (isDrawerOpen) closeCropDrawer();
  if (isSchemeDrawerOpen) closeSchemeDrawer();
  activePage = "home";
  updateAuthUI();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showSavedFarmLocation() {
  const session = farmerSession;
  if (!session) return;
  if (usesCropDatabase && !session.region) {
    openLocationModal();
    return;
  }
  if (Number.isFinite(session.lat) && Number.isFinite(session.lon)) {
    return fetchWeatherByCoords(session.lat, session.lon, session.locationText);
  }
  openLocationModal();
}

async function detectAndShowFarmerLocation(fromModal = false) {
  const label = document.getElementById("farmerLocLabel");
  const status = document.getElementById("locModalStatus");
  const button = document.getElementById("allowLocationBtn");
  const session = farmerSession;
  const request = ++locationRequest;

  function showStatus(message, isError) {
    if (!fromModal || !status) return;
    status.textContent = message;
    status.classList.remove("is-hidden");
    status.classList.toggle("is-error", isError);
  }

  function showFailure(message, state) {
    if (label) label.textContent = session?.region || Number.isFinite(session?.lat) ? session.locationText : message;
    locationState = state;
    updateDynamicStatuses();
    showStatus(message, true);
  }

  if (!window.isSecureContext || !navigator.geolocation) {
    showFailure(t("farmGpsSecure"), "unsupported");
    return;
  }

  showStatus(t("detectingLoc"), false);
  if (button) button.disabled = true;
  try {
    const { coords } = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 600000
      });
    });
    if (farmerSession !== session || request !== locationRequest) return;

    const { latitude: lat, longitude: lon } = coords;
    const coordinates = `${Math.abs(lat).toFixed(3)}°${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(3)}°${lon < 0 ? "W" : "E"}`;
    function saveLocation(place) {
      if (label) label.textContent = place;
      if (!session) return;
      Object.assign(session, { lat, lon, locationText: place });
      sessionStorage.setItem("krishiFarmerSession", JSON.stringify(session));
    }

    if (!session || !usesCropDatabase) {
      if (fromModal) closeLocationModal();
      void fetchWeatherByCoords(lat, lon, coordinates);
      return;
    }

    showStatus(t("farmResolving"), false);
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.search = new URLSearchParams({ format: "jsonv2", lat, lon, zoom: "12", addressdetails: "1", "accept-language": "en" });
    const [geoResponse, districtResponse] = await Promise.all([
      fetch(url, { signal: AbortSignal.timeout(6000) }),
      fetch("/api/districts", { signal: AbortSignal.timeout(6000) })
    ]);
    if (!geoResponse.ok || !districtResponse.ok) throw new Error("farmLookupFailed");
    const [{ address = {} }, districts] = await Promise.all([geoResponse.json(), districtResponse.json()]);
    const match = matchFarmLocation(address, districts);
    if (!match) throw new Error("farmOutside");
    const response = await fetch(`/api/district-crops?district=${match.id}`, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error("farmLookupFailed");
    const data = await response.json();
    if (farmerSession !== session || request !== locationRequest) return;

    if (isDrawerOpen) closeCropDrawer();
    session.region = { ...data, id: match.id, taluk: match.taluk, source: "gps" };
    saveLocation(farmLocationLine(session.region));
    renderCropCards();
    renderMandiSection();
    void fetchLiveMandiRates();
    void translateFarmRegion();
    if (fromModal) closeLocationModal();
    void fetchWeatherByCoords(lat, lon, farmLocationLine(session.region));
  } catch (error) {
    if (farmerSession !== session || request !== locationRequest) return;
    const messages = { 1: "farmGpsDenied", 2: "farmGpsUnavailable", 3: "farmGpsTimeout" };
    showFailure(t(messages[error?.code] || (error.message === "farmOutside" ? "farmOutside" : "farmLookupFailed")),
      error?.code === 1 ? "denied" : "unavailable");
  } finally {
    if (button) button.disabled = false;
  }
}
function getAllCropsForLang(langCode) {
  const dict = I18N[langCode] || I18N.en;
  const cropEdits = portalOverrides.cropEdits || {};
  const builtIn = PDF_CROPS.map(crop => {
    const localized = crop[langCode] || crop.en;
    const edit = cropEdits[crop.id];
    const mergedFields = edit ? { ...localized, ...(edit.fields || {}) } : localized;
    return {
      id: crop.id,
      icon: (edit && edit.icon) || crop.icon,
      category: (edit && edit.category) || crop.category,
      ...mergedFields
    };
  });

  const adminCustom = (portalOverrides.customCrops || []).map((c, idx) => ({
    id: c.id || `admin-crop-${idx}`,
    icon: c.icon || "🌱",
    category: c.category || "cereals",
    cropName: c.cropName || "Custom Crop",
    subtitle: c.subtitle || dict.customSubtitle,
    categoryLabel: c.categoryLabel || dict.customCategoryLabel,
    seasonShort: c.seasonShort || dict.customSeasonShort,
    yieldShort: c.yieldShort || dict.customYieldShort,
    marketShort: c.marketShort || dict.customMarketShort,
    suitableSeason: c.suitableSeason || "-",
    bestSoil: c.bestSoil || "-",
    suitableClimate: c.suitableClimate || "-",
    seedRate: c.seedRate || "-",
    sowingMethod: c.sowingMethod || "-",
    bestVarieties: c.bestVarieties || "-",
    fertilizerRequirement: c.fertilizerRequirement || "-",
    irrigation: c.irrigation || "-",
    pestControl: c.pestControl || "-",
    harvestingTime: c.harvestingTime || "-",
    expectedYield: c.expectedYield || "-",
    marketValue: c.marketValue || "-"
  }));

  let legacyCustom = [];
  try {
    const stored = JSON.parse(localStorage.getItem("krishiCrops") || "[]");
    if (Array.isArray(stored)) {
      legacyCustom = stored
        .filter(item => item && item.n && item.i)
        .map((item, idx) => ({
          id: `custom-${idx}`,
          icon: "🌱",
          category: "all",
          cropName: item.n,
          subtitle: dict.customSubtitle,
          categoryLabel: dict.customCategoryLabel,
          seasonShort: dict.customSeasonShort,
          yieldShort: dict.customYieldShort,
          marketShort: dict.customMarketShort,
          suitableSeason: dict.customSubtitle,
          bestSoil: item.i,
          suitableClimate: "KVK / Local Advisory",
          seedRate: "-",
          sowingMethod: "-",
          bestVarieties: "-",
          fertilizerRequirement: "-",
          irrigation: "-",
          pestControl: "-",
          harvestingTime: "-",
          expectedYield: "-",
          marketValue: "-"
        }));
    }
  } catch (_) {
    legacyCustom = [];
  }
  const region = visibleFarmRegion();
  if (!region || !Array.isArray(region.crops)) {
    return usesCropDatabase && isLoggedIn() ? [] : [...builtIn, ...adminCustom, ...legacyCustom];
  }

  const cereals = new Set(["paddy", "ragi", "maize", "jowar", "bajra", "wheat"]);
  const pulsesAndOilseeds = new Set(["red-gram", "groundnut", "bengal-gram", "horse-gram",
    "black-gram", "green-gram", "soybean", "sunflower", "safflower", "field-bean"]);
  return region.crops.map(({ id, name, guide, listing, category: managedCategory }) => {
    const base = builtIn.find(crop => crop.id === id);
    const category = managedCategory || (cereals.has(id) ? "cereals" : pulsesAndOilseeds.has(id) ? "pulses-oilseeds" : "cash");
    const categoryLabel = category === "cereals" ? dict.catCereals
      : category === "pulses-oilseeds" ? dict.catPulses : dict.catCash;
    const edit = cropEdits[id];
    const localized = managedCategory == null && !region.translated && langCode !== "en" ? PDF_CROPS.find(crop => crop.id === id)?.[langCode] : null;
    const fields = managedCategory == null ? { ...guide, ...localized, ...edit?.fields } : guide || {};
    return {
      ...fields,
      id,
      icon: base?.icon || "🌱",
      category: managedCategory == null ? edit?.category || category : category,
      categoryLabel,
      cropName: managedCategory == null ? edit?.fields?.cropName || localized?.cropName || window.KRISHI_REGIONAL_NAMES?.[id]?.[langCode] || guide?.cropName || name : guide?.cropName || name,
      subtitle: localized?.subtitle || (langCode === "en" ? listing : ""),
      seasonShort: fields.seasonShort || fields.suitableSeason || "—",
      yieldShort: fields.yieldShort || fields.expectedYield || "—",
      marketShort: fields.marketShort || t("viewGuide"),
      hasGuide: Boolean(guide)
    };
  });
}

function getFilteredCrops() {
  const crops = getAllCropsForLang(currentLang);
  return crops.filter(crop => {
    const matchesCat = activeCategory === "all" || crop.category === activeCategory;
    if (!matchesCat) return false;
    if (!searchQuery) return true;
    const raw = PDF_CROPS.find(p => p.id === crop.id);
    const enFields = raw ? Object.values(raw.en).join(" ") : "";
    const haystack = [
      crop.cropName,
      crop.subtitle,
      crop.suitableSeason,
      crop.bestSoil,
      crop.bestVarieties,
      crop.marketValue,
      enFields
    ].join(" ").toLowerCase();
    return haystack.includes(searchQuery);
  });
}

function renderCropCards() {
  const grid = document.getElementById("cropCards");
  if (!grid) return;
  const filtered = getFilteredCrops();
  const region = visibleFarmRegion();
  const summary = document.getElementById("regionalCropSummary");
  const needsRegion = usesCropDatabase && isLoggedIn() && !Array.isArray(region?.crops);
  document.getElementById("cropGpsPrompt").hidden = !needsRegion;
  summary.hidden = !region;
  if (region) summary.textContent = `${farmLocationLine(region)} · ${t("farmSoils")}: ${region.district.soil}`;
  if (needsRegion) {
    grid.textContent = "";
    return;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state"><strong>${escapeHtml(t("noCropsTitle"))}</strong><p class="small" style="margin-top:6px;">${escapeHtml(t("noCropsHint"))}</p></div>`;
    return;
  }

  if (!isDrawerOpen && !filtered.some(c => c.id === selectedCropId)) {
    selectedCropId = filtered[0].id;
  }

  const loggedIn = isLoggedIn();
  const selectedLabel = t("selectedBadge");
  const seasonLbl = t("cardSeasonLabel");
  const yieldLbl = t("cardYieldLabel");
  const valueLbl = t("cardValueLabel");
  const actionLabel = loggedIn ? t("viewGuide") : t("viewGuideLocked");

  grid.innerHTML = filtered.map((crop, idx) => {
    const isActive = loggedIn && isDrawerOpen && crop.id === selectedCropId;
    const guideLabel = crop.hasGuide === false ? t("farmViewListing") : actionLabel;
    return `
      <article class="info-card ${isActive ? "active" : ""}" data-crop-id="${escapeHtml(crop.id)}" data-selected-label="${escapeHtml(selectedLabel)}" tabindex="0" role="button" aria-pressed="${isActive}" style="animation-delay: ${idx * 45}ms">
        <div>
          <div class="crop-card-top">
            <div class="crop-icon">${crop.icon}</div>
            <div>
              <h3>${escapeHtml(crop.cropName)}</h3>
              <span class="crop-subname">${escapeHtml(crop.subtitle)}</span>
            </div>
          </div>
          <div class="crop-card-meta">
            <div><span>🗓️</span><span><strong>${escapeHtml(seasonLbl)}</strong> ${escapeHtml(crop.seasonShort)}</span></div>
            <div><span>📊</span><span><strong>${escapeHtml(yieldLbl)}</strong> ${escapeHtml(crop.yieldShort)}</span></div>
            <div><span>💰</span><span><strong>${escapeHtml(valueLbl)}</strong> ${escapeHtml(crop.marketShort)}</span></div>
          </div>
        </div>
        <div class="crop-card-footer">
          <span class="tag">${escapeHtml(crop.categoryLabel)}</span>
          <span class="card-action-hint">${escapeHtml(guideLabel)}</span>
        </div>
      </article>
    `;
  }).join("");

  grid.querySelectorAll(".info-card").forEach(card => {
    const handleOpen = () => {
      if (!isLoggedIn()) {
        openFarmerLoginModal("loginReasonGuide", { type: "crop", id: card.dataset.cropId });
        return;
      }
      openCropDrawer(card.dataset.cropId);
    };
    card.addEventListener("click", handleOpen);
    card.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleOpen();
      }
    });
  });
}

function buildSpecCard(icon, label, value, extraClass = "") {
  return `
    <div class="spec-item ${extraClass}">
      <div class="spec-icon">${icon}</div>
      <div>
        <div class="spec-label">${escapeHtml(label)}</div>
        <div class="spec-value">${escapeHtml(value)}</div>
      </div>
    </div>
  `;
}

function renderCropDetail(animateSlide = false) {
  const crops = getAllCropsForLang(currentLang);
  const crop = crops.find(c => c.id === selectedCropId);
  if (!crop) return;

  const labels = t("specLabels");

  document.getElementById("detailIcon").textContent = crop.icon;
  document.getElementById("detailCategoryLabel").textContent = crop.categoryLabel;
  document.getElementById("drawerCropName").textContent = crop.cropName;
  const region = farmerSession?.region;
  const location = document.getElementById("drawerCropLocation");
  location.hidden = !region;
  if (region) location.textContent = farmLocationLine(region);
  const season = document.getElementById("detailSeasonPill");
  season.hidden = crop.hasGuide === false || !crop.seasonShort;
  season.textContent = crop.seasonShort || "";
  const market = document.getElementById("detailMarketPill");
  market.hidden = crop.hasGuide === false || !crop.marketShort || crop.marketShort === t("viewGuide");
  market.textContent = crop.marketShort || "";

  const body = document.getElementById("cropDetailBody");
  const tabs = document.getElementById("detailTabBar");
  tabs.hidden = crop.hasGuide === false;
  if (crop.hasGuide === false) {
    body.innerHTML = `<p class="guide-no-details">${escapeHtml(t("farmGuideUnavailable"))}</p>`;
    body.scrollTop = 0;
    return;
  }

  const specsAll = [
    { icon: "🗓️", label: labels.suitableSeason, value: crop.suitableSeason },
    { icon: "🪨", label: labels.bestSoil, value: crop.bestSoil },
    { icon: "☀️", label: labels.suitableClimate, value: crop.suitableClimate },
    { icon: "🌱", label: labels.seedRate, value: crop.seedRate },
    { icon: "🚜", label: labels.sowingMethod, value: crop.sowingMethod },
    { icon: "🧬", label: labels.bestVarieties, value: crop.bestVarieties },
    { icon: "🧪", label: labels.fertilizerRequirement, value: crop.fertilizerRequirement },
    { icon: "💧", label: labels.irrigation, value: crop.irrigation },
    { icon: "🛡️", label: labels.pestControl, value: crop.pestControl },
    { icon: "🧺", label: labels.harvestingTime, value: crop.harvestingTime },
    { icon: "📈", label: labels.expectedYield, value: crop.expectedYield },
    { icon: "💰", label: labels.marketValue, value: crop.marketValue, extra: "full-span market-highlight" }
  ];

  const stages = [
    { key: "growing", title: "tabGrowing", items: [0, 1, 2, 5] },
    { key: "sowing", title: "tabSowing", items: [3, 4, 6, 7] },
    { key: "harvest", title: "tabHarvest", items: [8, 9, 10, 11] }
  ];
  const visibleStages = stages.filter(stage => activeDetailTab === "all" || stage.key === activeDetailTab);
  const animClass = animateSlide ? "drawer-slide-content" : "tab-panel-animate";
  body.innerHTML = `<div class="guide-stages ${animClass}">${visibleStages.map(stage => `
    <section class="guide-stage guide-stage--${stage.key}">
      <h4>${escapeHtml(t(stage.title))}</h4>
      <div class="spec-grid">${stage.items.map(index => {
        const item = specsAll[index];
        return buildSpecCard(item.icon, item.label, item.value || "—", item.extra || "");
      }).join("")}</div>
    </section>`).join("")}</div>`;
  body.scrollTop = 0;

  positionUnderline("detailTabBar", "detailTabUnderline");
}

function openCropDrawer(cropId) {
  if (!isLoggedIn()) {
    openFarmerLoginModal("loginReasonGuide", { type: "crop", id: cropId });
    return;
  }
  if (!getAllCropsForLang(currentLang).some(crop => crop.id === cropId)) {
    switchPortalPage("crops");
    return;
  }
  if (isSchemeDrawerOpen) closeSchemeDrawer();
  selectedCropId = cropId;
  activeDetailTab = "all";
  document.querySelectorAll("#detailTabBar [data-tab]").forEach(tab => {
    const active = tab.dataset.tab === activeDetailTab;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  isDrawerOpen = true;
  renderCropCards();
  renderCropDetail(true);

  const backdrop = document.getElementById("cropDrawerBackdrop");
  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  document.body.classList.add("drawer-open");
  document.getElementById("drawerCloseBtn").focus();
  requestAnimationFrame(() => positionUnderline("detailTabBar", "detailTabUnderline"));
}

function closeCropDrawer() {
  if (!isDrawerOpen) return;
  isDrawerOpen = false;
  const backdrop = document.getElementById("cropDrawerBackdrop");
  backdrop.classList.remove("open");
  backdrop.setAttribute("aria-hidden", "true");
  document.body.classList.remove("drawer-open");
  renderCropCards();
  const card = document.querySelector(`#cropCards [data-crop-id="${CSS.escape(selectedCropId)}"]`);
  card?.focus({ preventScroll: true });
}

/* ==================== SCHEMES & SCHEME SLIDE DRAWER ==================== */
function getAllSchemesForLang(langCode) {
  const schemeEdits = portalOverrides.schemeEdits || {};
  const builtIn = SCHEMES_DATA.map(scheme => {
    const loc = scheme[langCode] || scheme.en;
    const edit = schemeEdits[scheme.id];
    const mergedLoc = edit ? { ...loc, ...(edit.fields || {}) } : loc;
    return {
      id: scheme.id,
      code: (edit && edit.code) || scheme.code,
      icon: (edit && edit.icon) || scheme.icon,
      part: (edit && edit.part) || scheme.part,
      websiteUrl: (edit && edit.websiteUrl) || scheme.websiteUrl,
      loc: mergedLoc
    };
  });

  const adminSchemes = (portalOverrides.customSchemes || []).map((s, idx) => ({
    id: s.id || `admin-scheme-${idx}`,
    code: s.code || `S${idx + 1}`,
    icon: s.icon || "🏛️",
    part: s.part || "central",
    websiteUrl: s.websiteUrl || "https://agricoop.gov.in/",
    loc: {
      title: s.title || "Custom Scheme",
      shortBadge: s.shortBadge || "Farmer Support",
      partLabel: s.partLabel || (s.part === "karnataka" ? "Karnataka Govt. Scheme" : "Central Govt. Scheme"),
      purpose: s.purpose || "-",
      eligibility: s.eligibility || "-",
      benefits: s.benefits || "-",
      financialAssistance: s.financialAssistance || "-",
      documents: s.documents || "-",
      howToApply: s.howToApply || "-",
      lastDate: s.lastDate || "-",
      website: s.website || "-",
      helpline: s.helpline || "1800-180-1551",
      references: s.references || "Admin Portal Entry"
    }
  }));

  return [...builtIn, ...adminSchemes];
}

function renderSchemes() {
  const grid = document.getElementById("schemeGrid");
  if (!grid) return;

  const loggedIn = isLoggedIn();
  const allSchemes = getAllSchemesForLang(currentLang);
  const filtered = allSchemes.filter(s => activeSchemeFilter === "all" || s.part === activeSchemeFilter);
  const viewBtnLabel = loggedIn ? t("viewSchemeDetails") : t("viewSchemeLocked");

  grid.innerHTML = filtered.map((scheme, idx) => {
    const loc = scheme.loc;
    return `
      <article class="scheme-card" data-scheme-id="${escapeHtml(scheme.id)}" tabindex="0" role="button" style="animation-delay: ${idx * 45}ms">
        <span class="scheme-symbol">${scheme.icon}</span>
        <div class="scheme-card-content">
          <div>
            <div class="scheme-card-meta">
              <span class="scheme-code">${escapeHtml(scheme.code)}</span>
              <span class="tag">${escapeHtml(loc.partLabel)}</span>
              <span class="tag tag-gold">${escapeHtml(loc.shortBadge)}</span>
            </div>
            <h3>${escapeHtml(loc.title)}</h3>
            <p>${escapeHtml(loc.purpose)} ${escapeHtml(loc.benefits)}</p>
          </div>
          <div class="scheme-card-footer">
            <span class="scheme-helpline-chip">📞 ${escapeHtml((loc.helpline || "").split(";")[0])}</span>
            <span class="scheme-drawer-cta">${escapeHtml(viewBtnLabel)}</span>
          </div>
        </div>
      </article>
    `;
  }).join("");

  grid.querySelectorAll(".scheme-card").forEach(card => {
    const handleOpen = () => {
      if (!isLoggedIn()) {
        openFarmerLoginModal("loginReasonGuide", { type: "scheme", id: card.dataset.schemeId });
        return;
      }
      openSchemeDrawer(card.dataset.schemeId);
    };
    card.addEventListener("click", handleOpen);
    card.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleOpen();
      }
    });
  });
}

function renderSchemeDetail(animateSlide = false) {
  const allSchemes = getAllSchemesForLang(currentLang);
  const scheme = allSchemes.find(s => s.id === selectedSchemeId) || allSchemes[0];
  if (!scheme) return;

  const loc = scheme.loc;
  const lbl = t("schemeFieldLabels");

  document.getElementById("schemeDrawerIcon").textContent = scheme.icon;
  document.getElementById("schemeDrawerPart").textContent = `${scheme.code} • ${loc.partLabel}`;
  document.getElementById("drawerSchemeTitle").textContent = loc.title;
  document.getElementById("schemeDrawerBadge").textContent = loc.shortBadge;

  const fields = [
    { icon: "🎯", label: lbl.purpose, value: loc.purpose },
    { icon: "✅", label: lbl.eligibility, value: loc.eligibility },
    { icon: "🎁", label: lbl.benefits, value: loc.benefits },
    { icon: "💰", label: lbl.financialAssistance, value: loc.financialAssistance, extra: "market-highlight" },
    { icon: "📄", label: lbl.documents, value: loc.documents, extra: "full-span" },
    { icon: "📝", label: lbl.howToApply, value: loc.howToApply },
    { icon: "📅", label: lbl.lastDate, value: loc.lastDate },
    { icon: "🌐", label: lbl.website, value: loc.website },
    { icon: "📞", label: lbl.helpline, value: loc.helpline },
    { icon: "📚", label: lbl.references, value: loc.references, extra: "full-span" }
  ];

  const body = document.getElementById("schemeDetailBody");
  const animClass = animateSlide ? "drawer-slide-content" : "tab-panel-animate";
  body.innerHTML = `
    <div class="${animClass}">
      <div class="spec-grid">
        ${fields.map(f => buildSpecCard(f.icon, f.label, f.value, f.extra || "")).join("")}
      </div>
      <div class="scheme-portal-bar">
        <span class="small" style="color:var(--ink);font-weight:600;">${escapeHtml(loc.website)}</span>
        <a class="btn btn-primary btn-sm" href="${escapeHtml(scheme.websiteUrl)}" target="_blank" rel="noopener">${escapeHtml(t("visitPortalBtn"))}</a>
      </div>
    </div>
  `;
  body.scrollTop = 0;
}

function openSchemeDrawer(schemeId) {
  if (!isLoggedIn()) {
    openFarmerLoginModal("loginReasonGuide", { type: "scheme", id: schemeId });
    return;
  }
  if (isDrawerOpen) closeCropDrawer();
  selectedSchemeId = schemeId;
  isSchemeDrawerOpen = true;
  renderSchemeDetail(true);

  const backdrop = document.getElementById("schemeDrawerBackdrop");
  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  document.body.classList.add("drawer-open");
}

function closeSchemeDrawer() {
  isSchemeDrawerOpen = false;
  const backdrop = document.getElementById("schemeDrawerBackdrop");
  backdrop.classList.remove("open");
  backdrop.setAttribute("aria-hidden", "true");
  document.body.classList.remove("drawer-open");
}

/* ==================== CROP INSURANCE HUB & VIEW GATE ==================== */
function updateInsuranceGateUI() {
  const loggedIn = isLoggedIn();
  const shell = document.getElementById("insuranceShell");
  const note = document.getElementById("insuranceGateNote");
  const btn = document.getElementById("viewInsuranceBtn");
  if (!shell || !note || !btn) return;

  if (!loggedIn) {
    shell.classList.add("is-hidden");
    note.textContent = t("insuranceGatePrompt");
    btn.textContent = t("viewInsuranceBtn");
    return;
  }

  note.textContent = t("insuranceUnlockedPrompt");
  if (isInsuranceExpanded) {
    shell.classList.remove("is-hidden");
    btn.textContent = t("hideInsuranceBtn");
    renderInsurance();
  } else {
    shell.classList.add("is-hidden");
    btn.textContent = t("viewInsuranceUnlockedBtn");
  }
}

function getEffectiveInsuranceData(langCode) {
  const base = INSURANCE_DATA[langCode] || INSURANCE_DATA.en;
  const ov = portalOverrides.insuranceEdits;
  if (!base || !ov) return base;
  return {
    ...base,
    pmfbyHeading: ov.pmfbyHeading || base.pmfbyHeading,
    pmfbyRows: Array.isArray(ov.pmfbyRows) && ov.pmfbyRows.length ? ov.pmfbyRows : base.pmfbyRows,
    premiumRows: Array.isArray(ov.premiumRows) && ov.premiumRows.length ? ov.premiumRows : base.premiumRows,
    premiumNote: ov.premiumNote || base.premiumNote,
    rwbcisHeading: ov.rwbcisHeading || base.rwbcisHeading,
    rwbcisBody: ov.rwbcisBody || base.rwbcisBody,
    rwbcisHighlights: Array.isArray(ov.rwbcisHighlights) && ov.rwbcisHighlights.length ? ov.rwbcisHighlights : base.rwbcisHighlights,
    samrakshaneHeading: ov.samrakshaneHeading || base.samrakshaneHeading,
    samrakshaneRows: Array.isArray(ov.samrakshaneRows) && ov.samrakshaneRows.length ? ov.samrakshaneRows : base.samrakshaneRows,
    claimHeading: ov.claimHeading || base.claimHeading,
    claimSteps: Array.isArray(ov.claimSteps) && ov.claimSteps.length ? ov.claimSteps : base.claimSteps,
    glossaryNote: ov.glossaryNote || base.glossaryNote
  };
}

function renderInsurance() {
  const ins = getEffectiveInsuranceData(currentLang);
  if (!ins) return;

  document.getElementById("insuranceEyebrow").textContent = ins.eyebrow;
  document.getElementById("insuranceTitle").innerHTML = ins.title;
  document.getElementById("insuranceSub").textContent = ins.sub;
  document.getElementById("insTabPmfby").textContent = ins.tabs.pmfby;
  document.getElementById("insTabRwbcis").textContent = ins.tabs.rwbcis;
  document.getElementById("insTabSamrakshane").textContent = ins.tabs.samrakshane;
  document.getElementById("insTabClaims").textContent = ins.tabs.claims;

  const body = document.getElementById("insurancePanelBody");
  let html = "";

  if (activeInsuranceTab === "pmfby") {
    const icons = ["🎯", "✅", "🛡️", "💰", "📄", "📝", "📅", "🌐", "📞"];
    html = `
      <div class="tab-panel-animate">
        <h3 class="insurance-sub-heading">${escapeHtml(ins.pmfbyHeading)}</h3>
        <div class="spec-grid">
          ${ins.pmfbyRows.map((r, i) => buildSpecCard(icons[i] || "📌", r.label, r.value, i === 3 ? "market-highlight" : "")).join("")}
        </div>
        <h3 class="insurance-sub-heading spaced">${escapeHtml(ins.premiumTitle)}</h3>
        <div class="table-wrap">
          <table>
            <thead><tr>${ins.premiumHeaders.map(h => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
            <tbody>
              ${ins.premiumRows.map(row => `<tr><td><strong>${escapeHtml(row[0])}</strong></td><td><span class="tag">${escapeHtml(row[1])}</span></td><td>${escapeHtml(row[2])}</td></tr>`).join("")}
            </tbody>
          </table>
        </div>
        <p class="small" style="margin-top:10px;">${escapeHtml(ins.premiumNote)}</p>
      </div>
    `;
  } else if (activeInsuranceTab === "rwbcis") {
    html = `
      <div class="tab-panel-animate">
        <h3 class="insurance-sub-heading">${escapeHtml(ins.rwbcisHeading)}</h3>
        <div class="insurance-lead-box">${escapeHtml(ins.rwbcisBody)}</div>
        <div class="spec-grid">
          ${ins.rwbcisHighlights.map(h => buildSpecCard(h.icon, h.label, h.value)).join("")}
        </div>
      </div>
    `;
  } else if (activeInsuranceTab === "samrakshane") {
    const icons = ["🏛️", "🛡️", "✅", "💰", "📄", "📝", "📅", "🌐", "📞"];
    html = `
      <div class="tab-panel-animate">
        <h3 class="insurance-sub-heading">${escapeHtml(ins.samrakshaneHeading)}</h3>
        <div class="spec-grid">
          ${ins.samrakshaneRows.map((r, i) => buildSpecCard(icons[i] || "📌", r.label, r.value, i === 3 ? "market-highlight" : "")).join("")}
        </div>
      </div>
    `;
  } else {
    html = `
      <div class="tab-panel-animate">
        <h3 class="insurance-sub-heading">${escapeHtml(ins.claimHeading)}</h3>
        <div class="claim-steps-grid">
          ${ins.claimSteps.map(step => `
            <div class="claim-step-card">
              <div class="claim-step-num">${escapeHtml(step.num)}</div>
              <div>
                <h4>${escapeHtml(step.title)}</h4>
                <p>${escapeHtml(step.text)}</p>
              </div>
            </div>
          `).join("")}
        </div>
        <p class="notice" style="margin-top:20px;">${escapeHtml(ins.glossaryNote)}</p>
      </div>
    `;
  }

  body.innerHTML = html;
  requestAnimationFrame(() => positionUnderline("insuranceTabBar", "insuranceTabUnderline"));
}

/* ==================== LIVE WEATHER (OPEN-METEO) ==================== */
const WEATHER_CODES = {
  0: { icon: "☀️", en: "Clear sky", kn: "ಸ್ಪಷ್ಟ ಆಕಾಶ", hi: "साफ आसमान", mr: "निरभ्र आकाश" },
  1: { icon: "🌤️", en: "Mainly clear", kn: "ಮುಖ್ಯವಾಗಿ ಶುಭ್ರ", hi: "मुख्यतः साफ", mr: "मुख्यतः स्वच्छ" },
  2: { icon: "⛅", en: "Partly cloudy", kn: "ಭಾಗಶಃ ಮೋಡ", hi: "आंशिक बादल", mr: "अंशतः ढगाळ" },
  3: { icon: "☁️", en: "Overcast", kn: "ಮೋಡ ಕವಿದ ವಾತಾವರಣ", hi: "घने बादल", mr: "दाट ढगाळ" },
  45: { icon: "🌫️", en: "Foggy", kn: "ಮಂಜು", hi: "कोहरा", mr: "धुके" },
  48: { icon: "🌫️", en: "Depositing rime fog", kn: "ದಟ್ಟ ಮಂಜು", hi: "घना कोहरा", mr: "दाट धुके" },
  51: { icon: "🌦️", en: "Light drizzle", kn: "ಸಣ್ಣ ತುಂತುರು ಮಳೆ", hi: "हल्की बूंदाबांदी", mr: "हलकी रिमझिम" },
  53: { icon: "🌦️", en: "Moderate drizzle", kn: "ಮಧ್ಯಮ ತುಂತುರು ಮಳೆ", hi: "मध्यम बूंदाबांदी", mr: "मध्यम रिमझिम" },
  55: { icon: "🌧️", en: "Dense drizzle", kn: "ತೀವ್ರ ತುಂತುರು ಮಳೆ", hi: "तेज बूंदाबांदी", mr: "जोरदार रिमझिम" },
  61: { icon: "🌧️", en: "Slight rain", kn: "ಸಣ್ಣ ಮಳೆ", hi: "हल्की बारिश", mr: "हलका पाऊस" },
  63: { icon: "🌧️", en: "Moderate rain", kn: "ಮಧ್ಯಮ ಮಳೆ", hi: "मध्यम बारिश", mr: "मध्यम पाऊस" },
  65: { icon: "⛈️", en: "Heavy rain", kn: "ಭಾರೀ ಮಳೆ", hi: "भारी बारिश", mr: "मुसळधार पाऊस" },
  80: { icon: "🌦️", en: "Rain showers", kn: "ಮಳೆ ತುಂತುರು", hi: "बौछारें", mr: "पावसाच्या सरी" },
  81: { icon: "🌧️", en: "Moderate showers", kn: "ಮಧ್ಯಮ ಮಳೆ ಸರಿ", hi: "मध्यम बौछारें", mr: "मध्यम सरी" },
  82: { icon: "⛈️", en: "Violent showers", kn: "ಭಾರೀ ಮಳೆ ಸರಿ", hi: "तेज बौछारें", mr: "जोरदार सरी" },
  95: { icon: "⛈️", en: "Thunderstorm", kn: "ಗುಡುಗು ಸಹಿತ ಮಳೆ", hi: "आंधी-तूफान", mr: "वादळी पाऊस" }
};

function getWeatherCondition(code) {
  const entry = WEATHER_CODES[code] || WEATHER_CODES[2];
  return { icon: entry.icon, text: entry[currentLang] || entry.en };
}

function renderWeatherCard() {
  if (!lastWeatherData) return;
  const { place, temp, humidity, wind, rain, code, isFallback } = lastWeatherData;
  const cond = getWeatherCondition(code);

  document.getElementById("weatherIcon").textContent = cond.icon;
  document.getElementById("weatherPlace").textContent = place;
  document.getElementById("weatherTemp").textContent = `${Math.round(temp)}°C`;
  document.getElementById("weatherDesc").textContent = isFallback ? cond.text : `${cond.text} • ${t("weatherUpdated")}`;
  document.getElementById("weatherHumidityVal").textContent = `${Math.round(humidity)}%`;
  document.getElementById("weatherWindVal").textContent = `${Math.round(wind)} km/h`;
  document.getElementById("weatherRainVal").textContent = `${Number(rain).toFixed(1)} mm`;

  const miniWeather = document.getElementById("farmerLocWeather");
  if (miniWeather) {
    miniWeather.textContent = `${cond.icon} ${Math.round(temp)}°C • ${cond.text}`;
  }

  let tip = t("weatherTipMild");
  if (rain > 0.5 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(code)) {
    tip = t("weatherTipRain");
  } else if (temp >= 31) {
    tip = t("weatherTipHot");
  }
  document.getElementById("weatherAdvisory").textContent = `${t("weatherAdvisoryPrefix")} ${tip}`;
}

async function fetchWeatherByCoords(lat, lon, label) {
  const request = ++weatherRequest;
  locationState = "requesting";
  updateDynamicStatuses();
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&timezone=auto`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error("Weather request failed");
    const data = await res.json();
    if (request !== weatherRequest) return;
    const cur = data.current;
    lastWeatherData = {
      place: label,
      temp: cur.temperature_2m,
      humidity: cur.relative_humidity_2m,
      wind: cur.wind_speed_10m,
      rain: cur.precipitation,
      code: cur.weather_code,
      isFallback: false
    };
    locationState = "received";
    renderWeatherCard();
    updateDynamicStatuses();
  } catch (_) {
    if (request !== weatherRequest) return;
    lastWeatherData = { place: label, temp: 27, humidity: 62, wind: 11, rain: 0, code: 2, isFallback: true };
    locationState = "offline";
    renderWeatherCard();
    updateDynamicStatuses();
  }
}

/* ==================== CONTINUOUS DAILY MANDI SYNC & UI ==================== */
async function fetchLiveMandiRates(force = false) {
  const session = farmerSession;
  const districtId = session?.region?.id;
  if (!districtId) return;
  const query = new URLSearchParams({ district: districtId, force: force ? "1" : "0" });
  try {
    const response = await fetch(`/api/mandi-prices?${query}`, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error("Mandi API unavailable");
    const data = await response.json();
    if (!data.ok || data.districtId !== districtId) throw new Error("Unexpected district");
    if (farmerSession !== session || session.region?.id !== districtId) return;
    mandiLiveData = data;
    renderMandiSection();
  } catch {
    if (farmerSession !== session || session.region?.id !== districtId) return;
    const previous = mandiLiveData?.districtId === districtId ? mandiLiveData : null;
    mandiLiveData = previous && Object.keys(previous.rates).length
      ? { ...previous, source: "cached" } : { districtId, source: "unavailable", rates: {} };
    renderMandiSection();
  }
}

function startMandiAutoSync() {
  if (mandiPollTimer) clearInterval(mandiPollTimer);
  // Poll every 60 seconds so daily price changes reflect continuously
  mandiPollTimer = setInterval(() => {
    if (isLoggedIn()) fetchLiveMandiRates(false);
  }, 60 * 1000);
}

const SUGARCANE_FRP = {
  amount: 365,
  season: "2026–27",
  recovery: "10.25%",
  starts: "2026-10-01",
  ends: "2027-09-30",
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2258113&lang=1&noshow=1&reg=3"
};

const TOBACCO_AUCTION = {
  amount: 24000,
  reportedOn: "2026-12-04",
  source: "https://mysoremirror.com/hunsur-farmers-to-stage-dharna-from-december-15-over-tobacco-price-crash/"
};

function renderMandiSection() {
  const board = document.getElementById("mandiCardsGrid");
  const tableWrap = document.getElementById("mandiTableWrap");
  const table = document.getElementById("priceRows");
  const region = farmerSession?.region;
  const regionId = region?.id;
  const data = regionId && mandiLiveData?.districtId === regionId ? mandiLiveData : null;
  const statusKeys = {
    "agmarknet-live": "mandiLocalLive", cached: "mandiLocalCached",
    "no-reports": "mandiLocalEmpty", unavailable: "mandiLocalUnavailable"
  };

  document.getElementById("mandiLocation").textContent = region ? farmLocationLine(region) : "";
  document.getElementById("mandiPublicSource").hidden = data?.provider !== "public-mandi-api";
  document.getElementById("mandiGpsBtn").hidden = Boolean(regionId);
  document.getElementById("syncMandiBtn").hidden = !regionId;
  const status = document.getElementById("mandiSyncSourceLabel");
  status.textContent = t(regionId ? statusKeys[data?.source] || "mandiLocalLoading" : "mandiLocalNeedsGps");
  const updated = document.getElementById("mandiLastUpdated");
  updated.textContent = data?.updatedAt
    ? `${t("mandiLastUpdatedPrefix")} ${new Date(data.updatedAt).toLocaleString(currentLang + "-IN")}` : "";

  const districtCrops = regionId ? getAllCropsForLang(currentLang) : [];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const frp = today >= SUGARCANE_FRP.starts && today <= SUGARCANE_FRP.ends ? SUGARCANE_FRP : null;
  const items = districtCrops
    .filter(crop => mandiCategory === "all" || crop.category === mandiCategory)
    .map(crop => {
      const quote = data?.rates?.[crop.id];
      const reference = !quote && ({
        sugarcane: frp,
        tobacco: today >= TOBACCO_AUCTION.reportedOn ? TOBACCO_AUCTION : null
      })[crop.id];
      return { crop, quote, reference };
    });
  const locale = currentLang + "-IN";
  const price = value => new Intl.NumberFormat(locale).format(value);
  const quotedCount = districtCrops.filter(crop => data?.rates?.[crop.id]).length;
  const coverage = document.getElementById("mandiCoverage");
  coverage.textContent = data
    ? t("mandiCoverage").replace("{quoted}", price(quotedCount)).replace("{total}", price(districtCrops.length)) : "";

  items.sort((a, b) => {
    const alphabetic = a.crop.cropName.localeCompare(b.crop.cropName, currentLang);
    if (mandiSort === "az") return alphabetic;
    if (!a.quote || !b.quote) return Number(Boolean(b.quote)) - Number(Boolean(a.quote)) || alphabetic;
    const difference = a.quote.modal - b.quote.modal;
    return (mandiSort === "low" ? difference : -difference) || alphabetic;
  });

  const unit = escapeHtml(t("mandiUnitQuintal"));
  const marketDate = value => new Date(value + "T00:00:00Z").toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const missingLabel = escapeHtml(t(!data ? "mandiLocalLoading" :
    data.source === "unavailable" || data.source === "cached" ? "mandiLocalUnavailable" : "mandiLocalNoQuote"));

  const referenceDetails = reference => {
    const tobacco = reference === TOBACCO_AUCTION;
    const label = tobacco ? t("mandiTobaccoReference") : t("mandiFrpLabel").replace("{season}", reference.season);
    const detail = tobacco
      ? t("mandiTobaccoReported").replace("{price}", price(reference.amount / 100)).replace("{date}", marketDate(reference.reportedOn))
      : t("mandiFrpRecovery").replace("{recovery}", reference.recovery);
    return `<a href="${reference.source}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a> · ${escapeHtml(detail)}`;
  };
  board.innerHTML = items.map(({ crop, quote, reference }) => {
    const range = quote && quote.min != null && quote.max != null
      ? `<div class="mandi-rate-sub">${escapeHtml(t("mandiLocalRange"))} ₹${price(quote.min)}–₹${price(quote.max)} ${unit}</div>` : "";
    return `
      <article class="mandi-rate-card">
        <div class="mandi-rate-head">
          <div class="mandi-rate-title">
            <div class="mandi-rate-icon" aria-hidden="true">${escapeHtml(crop.icon)}</div>
            <div><h3>${escapeHtml(crop.cropName)}</h3><small>${escapeHtml(quote?.variety || crop.categoryLabel)}</small></div>
          </div>
        </div>
        ${quote ? `
          <div class="mandi-rate-price-box">
            <div class="mandi-rate-price"><span class="mandi-currency">₹</span><span class="mandi-num">${price(quote.modal)}</span><span class="mandi-unit">${unit}</span></div>
            ${range}
          </div>
          <div class="mandi-rate-meta">
            <div><strong>${escapeHtml(quote.market)}</strong></div>
            <time datetime="${escapeHtml(quote.arrivalDate)}">${escapeHtml(marketDate(quote.arrivalDate))}</time>
          </div>` : reference ? `
          <div class="mandi-rate-price-box mandi-frp-reference">
            <div class="mandi-rate-sub">${referenceDetails(reference)}</div>
            <div class="mandi-rate-price"><span class="mandi-currency">₹</span><span class="mandi-num">${price(reference.amount)}</span><span class="mandi-unit">${unit}</span></div>
          </div>
          <p class="mandi-rate-meta">${missingLabel}</p>` : `
          <p class="mandi-rate-price-box mandi-rate-missing">${missingLabel}</p>`}
      </article>`;
  }).join("");

  table.innerHTML = items.map(({ crop, quote, reference }) => `
    <tr>
      <td><strong>${escapeHtml(crop.cropName)}</strong></td>
      <td>${escapeHtml(quote?.market || "—")}</td>
      <td>${escapeHtml(quote?.variety || "—")}</td>
      <td>${quote ? `<span class="mandi-table-price">₹${price(quote.modal)}</span> ${unit}` : reference
        ? `<span class="mandi-table-price">₹${price(reference.amount)}</span> ${unit}<br><small>${referenceDetails(reference)}<br>${missingLabel}</small>`
        : missingLabel}</td>
      <td>${(quote?.arrivalDate || reference?.reportedOn) ? escapeHtml(marketDate(quote?.arrivalDate || reference.reportedOn)) : "—"}</td>
    </tr>`).join("");

  document.getElementById("mandiCategoryEmpty").hidden = !regionId || items.length > 0;
  board.classList.toggle("is-hidden", mandiView !== "cards" || !items.length);
  tableWrap.classList.toggle("is-hidden", mandiView !== "table" || !items.length);
}

/* ==================== MULTILINGUAL STATE SYNC ==================== */
function updateDynamicStatuses() {
  const locStatus = document.getElementById("locationStatus");
  const weatherPlace = document.getElementById("weatherPlace");
  const weatherDesc = document.getElementById("weatherDesc");

  if (!lastWeatherData) {
    if (weatherDesc) weatherDesc.textContent = t("weatherDescDefault");
    if (weatherPlace) weatherPlace.textContent = t("weatherPlaceDefault");
  } else {
    renderWeatherCard();
  }

  if (locStatus) {
    const map = {
      idle: "locationNotReq",
      unsupported: "locationUnsupported",
      requesting: "weatherFetching",
      received: "locationReceived",
      denied: "locationDenied",
      unavailable: "locationDenied",
      offline: "weatherOfflineFallback"
    };
    locStatus.textContent = t(map[locationState] || "locationNotReq");
  }

  const fbStatus = document.getElementById("feedbackStatus");
  if (fbStatus && feedbackStatusKey) {
    fbStatus.textContent = t(feedbackStatusKey);
  }
}

function applyLanguage(langCode) {
  currentLang = I18N[langCode] ? langCode : "en";
  document.documentElement.lang = currentLang;
  window.FarmerServices?.setLanguage(currentLang);
  renderPublishedArticles();
  void translateFarmRegion();
  if (farmerSession?.region) {
    farmerSession.locationText = farmLocationLine(farmerSession.region);
    document.getElementById("farmerLocLabel").textContent = farmerSession.locationText;
  }

  document.querySelectorAll("[data-i18n]").forEach(el => {
    const val = t(el.dataset.i18n);
    if (val) el.innerHTML = val;
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    const val = t(el.dataset.i18nPlaceholder);
    if (val) el.placeholder = val;
  });

  document.querySelectorAll("[data-i18n-aria-label]").forEach(el => {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  });

  renderCropCards();
  renderSchemes();
  renderInsurance();
  updateInsuranceGateUI();
  renderMandiSection();
  if (isDrawerOpen) renderCropDetail(false);
  if (isSchemeDrawerOpen) renderSchemeDetail(false);
  updateDynamicStatuses();
  requestAnimationFrame(recalibrateIndicators);
}

/* ==================== EVENT LISTENERS ==================== */
/* Navigation links & Mobile Left Slide-In Drawer */
function openMobileNav() {
  const drawer = document.getElementById("mobileNavDrawer");
  const backdrop = document.getElementById("navDrawerBackdrop");
  drawer?.classList.add("open");
  drawer?.setAttribute("aria-hidden", "false");
  backdrop?.classList.add("open");
  backdrop?.setAttribute("aria-hidden", "false");
}

function closeMobileNav() {
  const drawer = document.getElementById("mobileNavDrawer");
  const backdrop = document.getElementById("navDrawerBackdrop");
  drawer?.classList.remove("open");
  drawer?.setAttribute("aria-hidden", "true");
  backdrop?.classList.remove("open");
  backdrop?.setAttribute("aria-hidden", "true");
}

function closeProfileDropdown() {
  document.getElementById("profileDropdown")?.classList.add("is-hidden");
  document.getElementById("profileMenuBtn")?.setAttribute("aria-expanded", "false");
}

document.querySelectorAll("[data-page-link]").forEach(link => {
  link.addEventListener("click", e => {
    const pageName = link.dataset.pageLink;
    closeMobileNav();
    closeProfileDropdown();

    if (["mandi", "farmerServices"].includes(pageName) && !isLoggedIn()) {
      e.preventDefault();
      openFarmerLoginModal("loginReasonGuide", { type: "page", page: pageName });
      return;
    }

    if (isLoggedIn()) {
      e.preventDefault();
      switchPortalPage(pageName, true);
    }
  });
});

/* Farmer Auth Modal, Profile Dropdown, OTP Square Boxes, Location Modal & Logout */
document.getElementById("loginOpen")?.addEventListener("click", () => openFarmerLoginModal("modalSub", null));
document.getElementById("loginClose")?.addEventListener("click", closeFarmerLoginModal);
document.getElementById("loginModal")?.addEventListener("click", e => {
  if (e.target.id === "loginModal") closeFarmerLoginModal();
});
document.getElementById("profileMenuBtn")?.addEventListener("click", e => {
  e.stopPropagation();
  const dropdown = document.getElementById("profileDropdown");
  if (!dropdown) return;
  const willOpen = dropdown.classList.contains("is-hidden");
  dropdown.classList.toggle("is-hidden", !willOpen);
  e.currentTarget.setAttribute("aria-expanded", String(willOpen));
});
document.addEventListener("click", e => {
  const wrap = document.getElementById("farmerAuthPill");
  if (wrap && !wrap.contains(e.target)) {
    closeProfileDropdown();
  }
});
document.getElementById("logoutBtn")?.addEventListener("click", () => {
  closeProfileDropdown();
  logoutFarmer();
});
document.getElementById("refreshFarmerLocBtn")?.addEventListener("click", () => openLocationModal("", false));
document.getElementById("locModalClose")?.addEventListener("click", closeLocationModal);
document.getElementById("locationModal")?.addEventListener("click", e => {
  if (e.target.id === "locationModal") closeLocationModal();
});
document.getElementById("allowLocationBtn")?.addEventListener("click", () => detectAndShowFarmerLocation(true));

// Wire up 4 small square OTP digit boxes
const otpBoxes = getOtpBoxes();
otpBoxes.forEach((box, idx) => {
  box.addEventListener("input", e => {
    const digit = e.target.value.replace(/\D/g, "").slice(0, 1);
    e.target.value = digit;
    syncOtpSquaresToHidden();
    if (digit && idx < otpBoxes.length - 1) {
      otpBoxes[idx + 1].focus();
    }
  });
  box.addEventListener("keydown", e => {
    if (e.key === "Backspace" && !e.target.value && idx > 0) {
      otpBoxes[idx - 1].value = "";
      syncOtpSquaresToHidden();
      otpBoxes[idx - 1].focus();
    } else if (e.key === "ArrowLeft" && idx > 0) {
      e.preventDefault();
      otpBoxes[idx - 1].focus();
    } else if (e.key === "ArrowRight" && idx < otpBoxes.length - 1) {
      e.preventDefault();
      otpBoxes[idx + 1].focus();
    }
  });
  box.addEventListener("paste", e => {
    e.preventDefault();
    const pasted = (e.clipboardData || window.clipboardData).getData("text").replace(/\D/g, "").slice(0, otpBoxes.length);
    if (!pasted) return;
    pasted.split("").forEach((ch, offset) => {
      if (otpBoxes[offset]) otpBoxes[offset].value = ch;
    });
    syncOtpSquaresToHidden();
    const focusIdx = Math.min(pasted.length, otpBoxes.length - 1);
    otpBoxes[focusIdx]?.focus();
  });
});

document.getElementById("cropGpsBtn").addEventListener("click", () => openLocationModal());

document.getElementById("otpRequestForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const phone10 = normalizePhone10(document.getElementById("farmerPhone").value);
  if (!phone10) {
    document.getElementById("loginError").textContent = t("invalidPhoneMsg");
    return;
  }
  requestWhatsAppOtp(phone10);
});

document.getElementById("otpVerifyForm")?.addEventListener("submit", e => {
  e.preventDefault();
  const otp = syncOtpSquaresToHidden();
  if (!/^\d{4}$/.test(otp)) {
    const msg = t("invalidOtpToast") || t("invalidOtpMsg");
    document.getElementById("loginError").textContent = msg;
    shakeOtpSquares();
    showToast(msg, "error");
    return;
  }
  verifyWhatsAppOtp(otp);
});

document.getElementById("resendOtpBtn")?.addEventListener("click", () => {
  if (activeOtpPhone) requestWhatsAppOtp(activeOtpPhone);
});

document.getElementById("changePhoneBtn")?.addEventListener("click", () => {
  document.getElementById("otpVerifyForm").classList.add("is-hidden");
  document.getElementById("otpRequestForm").classList.remove("is-hidden");
  document.getElementById("loginError").textContent = "";
  clearOtpSquares(false);
  fallbackDemoOtp = null;
  document.getElementById("farmerPhone").focus();
});

/* View Insurance Gate Button */
document.getElementById("viewInsuranceBtn")?.addEventListener("click", () => {
  if (!isLoggedIn()) {
    openFarmerLoginModal("loginReasonGuide", { type: "insurance" });
    return;
  }
  isInsuranceExpanded = !isInsuranceExpanded;
  updateInsuranceGateUI();
  requestAnimationFrame(recalibrateIndicators);
});

/* Crop Drawer */
document.getElementById("drawerCloseBtn")?.addEventListener("click", closeCropDrawer);
document.getElementById("cropDrawerBackdrop")?.addEventListener("click", e => {
  if (e.target.id === "cropDrawerBackdrop") closeCropDrawer();
});

/* Scheme Drawer */
document.getElementById("schemeDrawerCloseBtn")?.addEventListener("click", closeSchemeDrawer);
document.getElementById("schemeDrawerBackdrop")?.addEventListener("click", e => {
  if (e.target.id === "schemeDrawerBackdrop") closeSchemeDrawer();
});

/* Crop Category Tabs */
const cropCatBar = document.getElementById("cropCategoryTabs");
const cropCatIndicator = document.getElementById("cropCatIndicator");
cropCatBar?.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    cropCatBar.querySelectorAll(".tab-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    activeCategory = btn.dataset.category;
    positionPillIndicator(cropCatBar, cropCatIndicator);
    renderCropCards();
  });
});

document.getElementById("cropSearch")?.addEventListener("input", e => {
  searchQuery = e.target.value.trim().toLowerCase();
  renderCropCards();
});

/* Crop Detail Inner Tabs */
const detailTabBar = document.getElementById("detailTabBar");
detailTabBar?.querySelectorAll(".detail-tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    detailTabBar.querySelectorAll(".detail-tab-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    activeDetailTab = btn.dataset.tab;
    renderCropDetail(false);
  });
});

/* Scheme Category Tabs */
const schemeCatBar = document.getElementById("schemeCategoryTabs");
const schemeCatIndicator = document.getElementById("schemeCatIndicator");
schemeCatBar?.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    schemeCatBar.querySelectorAll(".tab-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    activeSchemeFilter = btn.dataset.scheme;
    positionPillIndicator(schemeCatBar, schemeCatIndicator);
    renderSchemes();
  });
});

/* Insurance Tabs */
const insuranceTabBar = document.getElementById("insuranceTabBar");
insuranceTabBar?.querySelectorAll(".detail-tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    insuranceTabBar.querySelectorAll(".detail-tab-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    activeInsuranceTab = btn.dataset.insTab;
    renderInsurance();
  });
});

/* Weather Controls */
document.getElementById("mandiGpsBtn").addEventListener("click", () => openLocationModal());

document.getElementById("locateBtn")?.addEventListener("click", () => {
  openLocationModal("", false);
});

/* Mandi Controls */
const mandiCatBar = document.getElementById("mandiCategoryTabs");
const mandiCatIndicator = document.getElementById("mandiCatIndicator");
mandiCatBar?.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    mandiCatBar.querySelectorAll(".tab-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    mandiCategory = btn.dataset.mandiCat;
    positionPillIndicator(mandiCatBar, mandiCatIndicator);
    renderMandiSection();
  });
});

document.getElementById("mandiSort")?.addEventListener("change", e => {
  mandiSort = e.target.value;
  renderMandiSection();
});

document.querySelectorAll(".view-toggle-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".view-toggle-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    mandiView = btn.dataset.mandiView;
    renderMandiSection();
  });
});

document.getElementById("syncMandiBtn")?.addEventListener("click", () => fetchLiveMandiRates(true));

/* Language Selector */
const langSelect = document.getElementById("language");
langSelect?.addEventListener("change", () => applyLanguage(langSelect.value));

/* Mobile Left Slide-In Menu */
document.getElementById("menuToggle")?.addEventListener("click", openMobileNav);
document.getElementById("navDrawerClose")?.addEventListener("click", closeMobileNav);
document.getElementById("navDrawerBackdrop")?.addEventListener("click", closeMobileNav);

/* Esc key handling */
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    closeMobileNav();
    closeProfileDropdown();
    if (isDrawerOpen) closeCropDrawer();
    if (isSchemeDrawerOpen) closeSchemeDrawer();
    if (document.getElementById("loginModal")?.classList.contains("show")) closeFarmerLoginModal();
    if (document.getElementById("locationModal")?.classList.contains("show")) closeLocationModal();
  }
});

/* Feedback Form */
document.getElementById("feedbackForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const status = document.getElementById("feedbackStatus");
  const name = document.getElementById("feedbackName").value.trim();
  const message = document.getElementById("feedbackMessage").value.trim();
  if (!name || !message) {
    feedbackStatusKey = "feedbackRequired";
    status.textContent = t(feedbackStatusKey);
    return;
  }

  button.disabled = true;
  feedbackStatusKey = "feedbackSending";
  status.textContent = t(feedbackStatusKey);
  try {
    const response = await fetch("/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, message }),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("Contact submission failed");
    feedbackStatusKey = "feedbackSaved";
    form.reset();
  } catch {
    feedbackStatusKey = "feedbackError";
  } finally {
    status.textContent = t(feedbackStatusKey);
    button.disabled = false;
  }
});

/* Scroll Progress, Topbar Shadow, Back-to-Top & Active Nav (Guest scrolling mode) */
const scrollProgress = document.getElementById("scrollProgress");
const topbar = document.getElementById("topbar");
const backToTop = document.getElementById("backToTop");
const navLinks = Array.from(document.querySelectorAll("#mainNav a"));
const trackedSections = navLinks
  .map(a => document.querySelector(a.getAttribute("href")))
  .filter(Boolean);

function onScrollUpdate() {
  const doc = document.documentElement;
  const maxScroll = doc.scrollHeight - window.innerHeight;
  const pct = maxScroll > 0 ? (window.scrollY / maxScroll) * 100 : 0;
  if (scrollProgress) scrollProgress.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  if (topbar) topbar.classList.toggle("scrolled", window.scrollY > 20);
  if (backToTop) backToTop.classList.toggle("show", window.scrollY > 420);

  if (isLoggedIn()) return;

  let currentId = "home";
  for (const sec of trackedSections) {
    if (window.scrollY + 150 >= sec.offsetTop) {
      currentId = sec.id;
    }
  }
  document.querySelectorAll("#mainNav a, #mobileNavDrawer a").forEach(a => {
    a.classList.toggle("active", a.getAttribute("href") === `#${currentId}`);
  });
}

window.addEventListener("scroll", onScrollUpdate, { passive: true });
backToTop?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

/* IntersectionObserver for Reveal Animations */
const revealEls = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1, rootMargin: "0px 0px -30px 0px" }
  );
  revealEls.forEach(el => observer.observe(el));
} else {
  revealEls.forEach(el => el.classList.add("is-visible"));
}

function recalibrateIndicators() {
  positionPillIndicator(cropCatBar, cropCatIndicator);
  positionPillIndicator(schemeCatBar, schemeCatIndicator);
  positionPillIndicator(mandiCatBar, mandiCatIndicator);
  if (isInsuranceExpanded) positionUnderline("insuranceTabBar", "insuranceTabUnderline");
  if (isDrawerOpen) positionUnderline("detailTabBar", "detailTabUnderline");
}

/* Restore Saved Farmer Session & Initial Render */
try {
  const saved = JSON.parse(sessionStorage.getItem("krishiFarmerSession") || "null");
  if (saved && saved.phone) {
    if (saved.region?.source !== "gps") saved.region = null;
    if (saved.selectedCity) {
      delete saved.selectedCity;
      saved.locationText = saved.region ? farmLocationLine(saved.region) : t("detectingLoc");
      sessionStorage.setItem("krishiFarmerSession", JSON.stringify(saved));
    }
    farmerSession = saved;
  }
} catch (_) {
  farmerSession = null;
}

applyLanguage(langSelect ? langSelect.value : "en");
updateAuthUI();
onScrollUpdate();

if (isLoggedIn()) {
  fetchLiveMandiRates(false);
  startMandiAutoSync();
  if (farmerSession.region || ["crops", "mandi", "weather"].includes(activePage)) showSavedFarmLocation();
}

syncOverridesFromServer();
setInterval(syncOverridesFromServer, 15000);
window.addEventListener("storage", e => {
  if (e.key === "krishiPortalOverrides" || e.key === "krishiCrops") {
    loadLocalOverrides();
    renderCropCards();
    renderSchemes();
    if (isInsuranceExpanded) renderInsurance();
    renderMandiSection();
    if (isDrawerOpen) renderCropDetail(false);
    if (isSchemeDrawerOpen) renderSchemeDetail(false);
  }
});
window.addEventListener("focus", () => {
  loadLocalOverrides();
  syncOverridesFromServer();
});

window.addEventListener("load", recalibrateIndicators);
window.addEventListener("resize", recalibrateIndicators);
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(recalibrateIndicators);
}
