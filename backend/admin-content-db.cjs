const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const guideFields = ["cropName", "suitableSeason", "bestSoil", "suitableClimate", "seedRate",
  "sowingMethod", "bestVarieties", "fertilizerRequirement", "irrigation", "pestControl",
  "harvestingTime", "expectedYield", "marketValue"];
const serviceCategories = ["records", "survey", "taluk", "ac"];

function requiredText(value, label, max = 12000) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new Error(label + " is required and must be within " + max + " characters.");
  }
  return value.trim();
}

function openAdminContent(directory, dataDirectory = directory) {
  const db = new DatabaseSync(path.join(dataDirectory, ".portal-content.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'districts'").get()) {
    db.exec(fs.readFileSync(path.join(directory, "crop-data.sql"), "utf8"));
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS managed_crops (id TEXT PRIMARY KEY REFERENCES crops(id), category TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS portal_settings (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL, overrides TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS managed_services (id TEXT PRIMARY KEY, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS portal_articles (
      id INTEGER PRIMARY KEY, category TEXT NOT NULL CHECK(category IN ('agriculture','other')),
      title TEXT NOT NULL, heading TEXT NOT NULL, body TEXT NOT NULL
    );
  `);
  const settings = db.prepare("SELECT revision, overrides FROM portal_settings WHERE id = 1");
  if (!settings.get()) {
    const legacy = path.join(directory, "portal-overrides.json");
    const overrides = fs.existsSync(legacy) ? JSON.parse(fs.readFileSync(legacy, "utf8")) : {};
    db.prepare("INSERT OR IGNORE INTO portal_settings VALUES (1, 1, ?)").run(JSON.stringify(overrides));
  }
  const bump = db.prepare("UPDATE portal_settings SET revision = revision + 1 WHERE id = 1");
  const articleRows = db.prepare("SELECT * FROM portal_articles ORDER BY category, heading, title, id");
  const serviceRows = db.prepare("SELECT id, content FROM managed_services ORDER BY rowid");

  function save(change) {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const result = change();
      bump.run();
      db.exec("COMMIT;");
      return result;
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    }
  }

  function publishedServices(base) {
    const edits = serviceRows.all().map(row => JSON.parse(row.content));
    if (!edits.length) return base;
    const { data, locales } = structuredClone(base);
    for (const { service, details, links } of edits) {
      const index = data.services.findIndex(item => item.id === service.id);
      if (index < 0) data.services.push(service);
      else data.services[index] = service;
      data.groups[service.group] = details;
      links.forEach(([label, url], index) => {
        data.links[service.links[index]] = [label, url];
      });
      for (const locale of Object.values(locales)) {
        if (locale.services) delete locale.services[service.id];
      }
    }
    return { data, locales };
  }

  function readCatalog(base) {
    const catalog = publishedServices(base);
    return {
      districts: db.prepare("SELECT * FROM districts ORDER BY name").all(),
      crops: db.prepare("SELECT crops.*, managed_crops.category FROM crops LEFT JOIN managed_crops USING(id) ORDER BY name").all()
        .map(row => ({ ...row, guide: row.guide ? JSON.parse(row.guide) : null })),
      mappings: db.prepare("SELECT * FROM district_crops ORDER BY district_id, crop_id").all(),
      services: catalog.data.services.map(service => ({
        ...service, ...catalog.data.groups[service.group],
        officialLinks: service.links.map(key => catalog.data.links[key])
      })),
      articles: articleRows.all()
    };
  }

  function update(kind, input, base) {
    return save(() => {
      if (kind === "district") {
        const name = requiredText(input.name, "District name", 100);
        const soil = requiredText(input.soil, "Major soils", 3000);
        const id = input.id ? Number(input.id) : Number(db.prepare("INSERT INTO districts(name, soil) VALUES (?, ?)").run(name, soil).lastInsertRowid);
        if (input.id && !db.prepare("UPDATE districts SET name = ?, soil = ? WHERE id = ?").run(name, soil, id).changes) throw new Error("District not found.");
        if (!Array.isArray(input.crops)) throw new Error("Invalid district crop list.");
        db.prepare("DELETE FROM district_crops WHERE district_id = ?").run(id);
        const insert = db.prepare("INSERT INTO district_crops VALUES (?, ?, ?)");
        for (const item of input.crops) insert.run(id, item.id, requiredText(item.listing, "Local listing", 200));
        return id;
      }
      if (kind === "crop") {
        const name = requiredText(input.name, "Crop name", 200);
        const id = input.id || requiredText(input.newId, "Crop code", 80);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error("Use lowercase letters, numbers and hyphens in the crop code.");
        const guide = Object.fromEntries(guideFields.map(key => [key, typeof input.guide?.[key] === "string" ? input.guide[key].trim() : ""]));
        const serialized = Object.values(guide).some(Boolean) ? JSON.stringify({ ...guide, cropName: guide.cropName || name }) : null;
        if (input.id) {
          if (!db.prepare("UPDATE crops SET name = ?, guide = ? WHERE id = ?").run(name, serialized, id).changes) throw new Error("Crop not found.");
        } else db.prepare("INSERT INTO crops VALUES (?, ?, ?)").run(id, name, serialized);
        const category = ["cereals", "pulses-oilseeds", "cash"].includes(input.category) ? input.category : "";
        db.prepare("INSERT INTO managed_crops VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET category = excluded.category").run(id, category);
        return id;
      }
      if (kind === "service") {
        const id = input.id || requiredText(input.newId, "Service code", 80);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id === "checklist") throw new Error("Use a unique lowercase service code with hyphens.");
        const existing = publishedServices(base).data.services.find(item => item.id === id);
        if (Boolean(input.id) !== Boolean(existing)) throw new Error("Select an existing service or use a different code.");
        if (!serviceCategories.includes(input.category) || !["land","survey","taluk","conversion","relief","certificate","appeal"].includes(input.office)) throw new Error("Select a service category and office.");
        const service = { id, category: input.category, group: "admin:" + id, office: input.office, keywords: String(input.keywords || "").split(",").map(item => item.trim()).filter(Boolean) };
        for (const key of ["title", "description", "when", "question", "answer"]) service[key] = requiredText(input[key], key);
        const lines = (key) => requiredText(input[key], key).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const details = { documents: lines("documents"), steps: lines("steps"), warning: requiredText(input.warning, "Conditions") };
        const links = String(input.officialLinks || "").split(/\r?\n/).filter(line => line.trim()).map(line => {
          const separator = line.indexOf("|");
          if (separator < 1) throw new Error("Use a link label followed by | and its HTTPS address.");
          const url = new URL(line.slice(separator + 1).trim());
          if (url.protocol !== "https:" || url.username || url.password) throw new Error("Use HTTPS links without credentials.");
          return [line.slice(0, separator).trim(), url.href];
        });
        service.links = links.map((_, index) => "admin:" + id + ":" + index);
        db.prepare("INSERT INTO managed_services VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET content=excluded.content")
          .run(id, JSON.stringify({ service, details, links }));
        return id;
      }
      if (kind === "article") {
        if (!["agriculture", "other"].includes(input.category)) throw new Error("Select an information category.");
        const values = [input.category, requiredText(input.title, "Title", 180), requiredText(input.heading, "Subheading", 120), requiredText(input.body, "Information")];
        if (!input.id) return Number(db.prepare("INSERT INTO portal_articles(category,title,heading,body) VALUES (?,?,?,?)").run(...values).lastInsertRowid);
        if (!db.prepare("UPDATE portal_articles SET category=?,title=?,heading=?,body=? WHERE id=?").run(...values, input.id).changes) throw new Error("Information record not found.");
        return input.id;
      }
      throw new Error("Unknown content category.");
    });
  }

  return { db, guideFields, publishedServices, readCatalog, update, settings: () => settings.get(),
    articles: () => articleRows.all(),
    writeOverrides: overrides => save(() => db.prepare("UPDATE portal_settings SET overrides = ? WHERE id = 1").run(JSON.stringify(overrides))) };
}

module.exports = { openAdminContent };
