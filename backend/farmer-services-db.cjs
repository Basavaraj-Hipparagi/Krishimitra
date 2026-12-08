const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function openFarmerServices(directory, dataDirectory = directory) {
  const seed = fs.readFileSync(path.join(directory, "farmer-services.sql"), "utf8");
  const revision = createHash("sha256").update(seed).digest("hex");
  const db = new DatabaseSync(path.join(dataDirectory, ".farmer-services.sqlite"));

  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    db.exec("BEGIN IMMEDIATE;");
    db.exec("CREATE TABLE IF NOT EXISTS content_revision (id INTEGER PRIMARY KEY CHECK (id = 1), digest TEXT NOT NULL);");
    const installed = db.prepare("SELECT digest FROM content_revision WHERE id = 1").get();
    if (installed?.digest !== revision) {
      db.exec(seed);
      db.prepare("INSERT INTO content_revision VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET digest = excluded.digest").run(revision);
    }
    db.exec("COMMIT;");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK;");
    db.close();
    throw error;
  }

  const services = db.prepare("SELECT id, category, group_id, content FROM services ORDER BY position");
  const groups = db.prepare("SELECT id, content FROM service_groups");
  const links = db.prepare("SELECT id, label, url FROM official_links");
  const locales = db.prepare("SELECT language, content FROM service_locales");
  const source = db.prepare("SELECT title, blocks FROM source_sections ORDER BY position");
  const resources = db.prepare("SELECT id, content FROM service_resources");

  return function readCatalog() {
    const content = Object.fromEntries(resources.all().map(row => [row.id, JSON.parse(row.content)]));
    return {
      data: {
        ...content,
        services: services.all().map(row => ({
          id: row.id, category: row.category, group: row.group_id, ...JSON.parse(row.content)
        })),
        groups: Object.fromEntries(groups.all().map(row => [row.id, JSON.parse(row.content)])),
        links: Object.fromEntries(links.all().map(row => [row.id, [row.label, row.url]])),
        source: source.all().map(row => ({ title: row.title, blocks: JSON.parse(row.blocks) }))
      },
      locales: Object.fromEntries(locales.all().map(row => [row.language, JSON.parse(row.content)]))
    };
  };
}

module.exports = { openFarmerServices };
