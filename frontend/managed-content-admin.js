(() => {
  const titles = { district: "District-wise Information", crop: "Crop Details", service: "Farmer Services",
    agriculture: "Agriculture Information", other: "Other Related Information" };
  const cropFields = { cropName:"Guide title", suitableSeason:"Season", bestSoil:"Soil", suitableClimate:"Climate",
    seedRate:"Seed rate", sowingMethod:"Sowing", bestVarieties:"Varieties", fertilizerRequirement:"Fertilizer",
    irrigation:"Irrigation", pestControl:"Pest management", harvestingTime:"Harvest", expectedYield:"Yield", marketValue:"Market reference" };
  const serviceCategories = { records:"Land Records", survey:"Survey Services", taluk:"Tahsildar Office", ac:"Assistant Commissioner Office" };
  const offices = { land:"Land records office", survey:"Survey office", taluk:"Tahsildar office", conversion:"Conversion authority",
    relief:"Crop relief office", certificate:"Certificate office", appeal:"Appeal authority" };
  const cropCategories = { "":"Automatic", cereals:"Cereals and millets", "pulses-oilseeds":"Pulses and oilseeds", cash:"Cash crops" };
  const node = id => document.getElementById(id);
  const e = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  let catalog;
  let kind = "district";
  let generation = 0;

  function text(name, label, value, multiline = false, required = true) {
    const attributes = `name="${name}" ${required ? "required" : ""}`;
    return `<label class="admin1563-field">${e(label)}${multiline
      ? `<textarea ${attributes} rows="3">${e(value)}</textarea>` : `<input ${attributes} value="${e(value)}">`}</label>`;
  }
  function select(name, label, choices, current) {
    return `<label class="admin1563-field">${e(label)}<select name="${name}">${Object.entries(choices).map(([key, label]) =>
      `<option value="${e(key)}" ${key === current ? "selected" : ""}>${e(label)}</option>`).join("")}</select></label>`;
  }

  function entries() {
    if (kind === "district") return catalog.districts;
    if (kind === "crop") return catalog.crops;
    if (kind === "service") return catalog.services;
    return catalog.articles.filter(item => item.category === kind);
  }

  function editForm() {
    const id = node("managedRecord").value;
    const item = entries().find(entry => String(entry.id) === id) || {};
    let fields = "";
    if (kind === "district") {
      const current = new Map(catalog.mappings.filter(row => row.district_id === item.id).map(row => [row.crop_id, row.listing]));
      fields = text("name", "District name", item.name) + text("soil", "Major soil types", item.soil, true) +
        `<fieldset class="managed-crop-map"><legend>Crops grown in this district</legend>${catalog.crops.map(crop =>
          `<div><label><input type="checkbox" name="districtCrop" value="${e(crop.id)}" ${current.has(crop.id) ? "checked" : ""}> ${e(crop.name)}</label>
          <input type="text" name="listing:${e(crop.id)}" aria-label="Local listing for ${e(crop.name)}" value="${e(current.get(crop.id) || crop.name)}"></div>`).join("")}</fieldset>`;
    } else if (kind === "crop") {
      fields = (id ? "" : text("newId", "Crop code (for example, pearl-millet)", "")) +
        text("name", "Crop name", item.name) + select("category", "Crop category", cropCategories, item.category || "") +
        Object.entries(cropFields).map(([key, label]) => text(key, label, item.guide?.[key], key !== "cropName", false)).join("");
    } else if (kind === "service") {
      fields = (id ? "" : text("newId", "Service code (for example, land-record-copy)", "")) +
        select("category", "Service category", serviceCategories, item.category) + select("office", "Responsible office", offices, item.office) +
        text("title", "Service title", item.title) + text("description", "Explanation", item.description, true) + text("when", "When to use it", item.when, true) +
        text("documents", "Documents (one per line)", item.documents?.join("\n"), true) + text("steps", "Procedure (one step per line)", item.steps?.join("\n"), true) +
        text("warning", "Important conditions", item.warning, true) + text("question", "FAQ question", item.question) + text("answer", "FAQ answer", item.answer, true) +
        text("officialLinks", "Official links (label | HTTPS address, one per line)", item.officialLinks?.map(link => link.join(" | ")).join("\n"), true, false) +
        text("keywords", "Search terms (comma separated)", item.keywords?.join(", "), false, false);
    } else {
      fields = text("title", "Title", item.title) + text("heading", "Subheading", item.heading) + text("body", "Information", item.body, true);
    }
    node("managedFields").innerHTML = fields;
  }

  function render(preferred) {
    node("managedTitle").textContent = titles[kind];
    node("managedRecord").innerHTML = '<option value="">Add new record</option>' + entries().map(item =>
      `<option value="${e(item.id)}">${e(item.heading ? item.heading + " / " + item.title : item.name || item.title)}</option>`).join("");
    node("managedRecord").value = preferred != null ? String(preferred) : String(entries()[0]?.id ?? "");
    editForm();
    node("managedForm").hidden = false;
  }

  async function load(preferred) {
    const request = ++generation;
    const response = await fetch("/api/admin/content", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load database content.");
    if (request !== generation) return;
    catalog = data;
    render(preferred);
  }

  document.querySelectorAll("[data-managed-kind]").forEach(link => link.addEventListener("click", async () => {
    kind = link.dataset.managedKind;
    node("managedTitle").textContent = titles[kind];
    node("managedForm").hidden = true;
    node("managedStatus").textContent = "Loading stored records…";
    try {
      await load();
      node("managedStatus").textContent = "";
    } catch (error) { node("managedStatus").textContent = error.message; }
  }));
  node("managedRecord").addEventListener("change", editForm);
  node("managedNew").addEventListener("click", () => {
    node("managedRecord").value = "";
    editForm();
    node("managedFields").querySelector("input,select")?.focus();
  });
  node("managedForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = node("managedSave");
    const formData = new FormData(form);
    const record = Object.fromEntries(formData);
    const savedKind = kind;
    record.id = node("managedRecord").value;
    if (kind === "district") record.crops = formData.getAll("districtCrop").map(id => ({ id, listing: formData.get("listing:" + id) }));
    if (kind === "crop") record.guide = Object.fromEntries(Object.keys(cropFields).map(key => [key, formData.get(key)]));
    if (kind === "other" || kind === "agriculture") record.category = kind;
    button.disabled = true;
    node("managedStatus").textContent = "Saving…";
    try {
      const response = await fetch("/api/admin/content", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: savedKind === "other" || savedKind === "agriculture" ? "article" : savedKind, record })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save.");
      if (kind === savedKind) {
        node("managedStatus").textContent = "Saved and published.";
        try { await load(result.id); } catch { node("managedStatus").textContent = "Saved and published. Reopen this category to reload the editor."; }
      }
    } catch (error) {
      node("managedStatus").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
})();
