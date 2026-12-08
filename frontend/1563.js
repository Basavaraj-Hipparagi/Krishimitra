const BASE_CROPS = window.KRISHI_PDF_CROPS || [];
const BASE_SCHEMES = window.KRISHI_SCHEMES_DATA || [];
const BASE_INSURANCE = (window.KRISHI_INSURANCE_DATA && window.KRISHI_INSURANCE_DATA.en) || {};

const DEFAULT_MANDI = {
  paddy: { min: 2380, max: 2560, modal: 2461, market: "Gangavathi APMC (Ref)", type: "MSP" },
  ragi: { min: 4850, max: 5350, modal: 5205, market: "Tumakuru APMC (Ref)", type: "MSP" },
  maize: { min: 2220, max: 2490, modal: 2400, market: "Davangere APMC (Ref)", type: "MSP" },
  jowar: { min: 3850, max: 4210, modal: 4073, market: "Vijayapura APMC (Ref)", type: "MSP" },
  "red-gram": { min: 7650, max: 8280, modal: 8000, market: "Kalaburagi APMC (Ref)", type: "MSP" },
  groundnut: { min: 7150, max: 7740, modal: 7517, market: "Challakere APMC (Ref)", type: "MSP" },
  cotton: { min: 8050, max: 8790, modal: 8667, market: "Raichur APMC (Ref)", type: "MSP" },
  sugarcane: { min: 350, max: 390, modal: 365, market: "Belagavi Mill Zone (FRP)", type: "FRP" }
};

let overrides = {
  cropEdits: {},
  customCrops: [],
  schemeEdits: {},
  customSchemes: [],
  insuranceEdits: null,
  mandiRates: {}
};

let feedbackCount = "—";

let editingCropMode = "existing"; // "existing" | "new"
let editingSchemeMode = "existing";

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function showAdminToast(message, type = "success") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast-pop toast-${type}`;
  toast.innerHTML = `<span class="toast-ico">${type === "error" ? "❌" : "✅"}</span><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("toast-exit");
    setTimeout(() => toast.remove(), 250);
  }, 3200);
}

function readLocalOverrides() {
  try {
    const raw = localStorage.getItem("krishiPortalOverrides");
    if (raw) {
      const parsed = JSON.parse(raw);
      overrides = {
        cropEdits: parsed.cropEdits || {},
        customCrops: Array.isArray(parsed.customCrops) ? parsed.customCrops : [],
        schemeEdits: parsed.schemeEdits || {},
        customSchemes: Array.isArray(parsed.customSchemes) ? parsed.customSchemes : [],
        insuranceEdits: parsed.insuranceEdits || null,
        mandiRates: parsed.mandiRates || {}
      };
    }
  } catch (_) {}
}

async function persistOverrides(toastMsg = "Changes saved and synced to live portal!") {
  const badge = document.getElementById("syncBadge");
  try {
    const res = await fetch("/api/portal-data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(overrides)
    });
    if (!res.ok) throw new Error("Database save failed");
    try { localStorage.setItem("krishiPortalOverrides", JSON.stringify(overrides)); } catch {}
    if (badge) {
      badge.textContent = `● Synced (${new Date().toLocaleTimeString()})`;
    }
  } catch (_) {
    if (badge) badge.textContent = "● Save failed";
    showAdminToast("Could not publish changes. Keep this tab open and try saving again.", "error");
    return;
  }
  refreshOverviewStats();
  showAdminToast(toastMsg, "success");
}

async function loadInitialData() {
  readLocalOverrides();
  try {
    const res = await fetch("/api/portal-data");
    if (res.ok) {
      const data = await res.json();
      if (data && data.ok && data.overrides && Object.keys(data.overrides).length > 0) {
        overrides = {
          cropEdits: data.overrides.cropEdits || {},
          customCrops: Array.isArray(data.overrides.customCrops) ? data.overrides.customCrops : [],
          schemeEdits: data.overrides.schemeEdits || {},
          customSchemes: Array.isArray(data.overrides.customSchemes) ? data.overrides.customSchemes : [],
          insuranceEdits: data.overrides.insuranceEdits || null,
          mandiRates: data.overrides.mandiRates || {}
        };
        localStorage.setItem("krishiPortalOverrides", JSON.stringify(overrides));
      }
    }
  } catch (_) {}
  refreshAllEditors();
}

function refreshOverviewStats() {
  document.getElementById("statTotalCrops").textContent = BASE_CROPS.length + overrides.customCrops.length;
  document.getElementById("statTotalSchemes").textContent = BASE_SCHEMES.length + overrides.customSchemes.length;
  document.getElementById("statFeedbackCount").textContent = feedbackCount;
}

/* ==================== 1. CROPS EDITOR ==================== */
const CROP_FIELDS = [
  "cropName", "subtitle", "categoryLabel", "seasonShort", "yieldShort", "marketShort",
  "suitableSeason", "bestSoil", "suitableClimate", "seedRate", "sowingMethod",
  "bestVarieties", "fertilizerRequirement", "irrigation", "pestControl",
  "harvestingTime", "expectedYield", "marketValue"
];

function populateCropSelector(selectedId = null) {
  const sel = document.getElementById("cropSelector");
  const all = [
    ...BASE_CROPS.map(c => ({ id: c.id, name: (overrides.cropEdits[c.id]?.fields?.cropName) || c.en.cropName, custom: false })),
    ...overrides.customCrops.map(c => ({ id: c.id, name: `${c.cropName} (Custom)`, custom: true }))
  ];
  sel.innerHTML = all.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
  if (selectedId && all.some(c => c.id === selectedId)) sel.value = selectedId;
  loadSelectedCropIntoForm();
}

function loadSelectedCropIntoForm() {
  editingCropMode = "existing";
  const id = document.getElementById("cropSelector").value;
  const custom = overrides.customCrops.find(c => c.id === id);
  const base = BASE_CROPS.find(c => c.id === id);

  document.getElementById("deleteCropBtn").classList.toggle("is-hidden", !custom);
  document.getElementById("resetCropBtn").classList.toggle("is-hidden", !base);

  if (custom) {
    document.getElementById("c_icon").value = custom.icon || "🌱";
    document.getElementById("c_category").value = custom.category || "cereals";
    CROP_FIELDS.forEach(f => {
      const el = document.getElementById(`c_${f}`);
      if (el) el.value = custom[f] || "";
    });
  } else if (base) {
    const edit = overrides.cropEdits[id] || {};
    const fields = { ...base.en, ...(edit.fields || {}) };
    document.getElementById("c_icon").value = edit.icon || base.icon;
    document.getElementById("c_category").value = edit.category || base.category;
    CROP_FIELDS.forEach(f => {
      const el = document.getElementById(`c_${f}`);
      if (el) el.value = fields[f] || "";
    });
  }
}

document.getElementById("cropSelector").addEventListener("change", loadSelectedCropIntoForm);

document.getElementById("newCropBtn").addEventListener("click", () => {
  editingCropMode = "new";
  document.getElementById("deleteCropBtn").classList.add("is-hidden");
  document.getElementById("resetCropBtn").classList.add("is-hidden");
  document.getElementById("c_icon").value = "🌱";
  document.getElementById("c_category").value = "cereals";
  CROP_FIELDS.forEach(f => {
    const el = document.getElementById(`c_${f}`);
    if (el) el.value = "";
  });
  document.getElementById("c_cropName").focus();
});

document.getElementById("cropEditForm").addEventListener("submit", async e => {
  e.preventDefault();
  const payload = {
    icon: document.getElementById("c_icon").value.trim() || "🌱",
    category: document.getElementById("c_category").value
  };
  const fields = {};
  CROP_FIELDS.forEach(f => {
    fields[f] = document.getElementById(`c_${f}`).value.trim() || "-";
  });

  if (editingCropMode === "new") {
    const newId = `crop-${Date.now()}`;
    overrides.customCrops.push({ id: newId, ...payload, ...fields });
    await persistOverrides(`Added new crop "${fields.cropName}"!`);
    populateCropSelector(newId);
    renderMandiEditor();
    return;
  }

  const id = document.getElementById("cropSelector").value;
  const customIdx = overrides.customCrops.findIndex(c => c.id === id);
  if (customIdx >= 0) {
    overrides.customCrops[customIdx] = { id, ...payload, ...fields };
  } else {
    overrides.cropEdits[id] = { ...payload, fields };
  }
  await persistOverrides(`Updated crop "${fields.cropName}"!`);
  populateCropSelector(id);
  renderMandiEditor();
});

document.getElementById("resetCropBtn").addEventListener("click", async () => {
  const id = document.getElementById("cropSelector").value;
  delete overrides.cropEdits[id];
  await persistOverrides("Reset crop to built-in reference.");
  populateCropSelector(id);
});

document.getElementById("deleteCropBtn").addEventListener("click", async () => {
  const id = document.getElementById("cropSelector").value;
  overrides.customCrops = overrides.customCrops.filter(c => c.id !== id);
  delete overrides.mandiRates[id];
  await persistOverrides("Deleted custom crop.");
  populateCropSelector();
  renderMandiEditor();
});

/* ==================== 2. SCHEMES EDITOR ==================== */
const SCHEME_FIELDS = [
  "title", "partLabel", "shortBadge", "purpose", "eligibility",
  "benefits", "financialAssistance", "documents", "howToApply",
  "lastDate", "website", "helpline", "references"
];

function populateSchemeSelector(selectedId = null) {
  const sel = document.getElementById("schemeSelector");
  const all = [
    ...BASE_SCHEMES.map(s => ({ id: s.id, name: (overrides.schemeEdits[s.id]?.fields?.title) || s.en.title })),
    ...overrides.customSchemes.map(s => ({ id: s.id, name: `${s.title} (Custom)` }))
  ];
  sel.innerHTML = all.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("");
  if (selectedId && all.some(s => s.id === selectedId)) sel.value = selectedId;
  loadSelectedSchemeIntoForm();
}

function loadSelectedSchemeIntoForm() {
  editingSchemeMode = "existing";
  const id = document.getElementById("schemeSelector").value;
  const custom = overrides.customSchemes.find(s => s.id === id);
  const base = BASE_SCHEMES.find(s => s.id === id);

  document.getElementById("deleteSchemeBtn").classList.toggle("is-hidden", !custom);
  document.getElementById("resetSchemeBtn").classList.toggle("is-hidden", !base);

  if (custom) {
    document.getElementById("s_code").value = custom.code || "";
    document.getElementById("s_icon").value = custom.icon || "🏛️";
    document.getElementById("s_part").value = custom.part || "central";
    document.getElementById("s_websiteUrl").value = custom.websiteUrl || "";
    SCHEME_FIELDS.forEach(f => {
      const el = document.getElementById(`s_${f}`);
      if (el) el.value = custom[f] || "";
    });
  } else if (base) {
    const edit = overrides.schemeEdits[id] || {};
    const fields = { ...base.en, ...(edit.fields || {}) };
    document.getElementById("s_code").value = edit.code || base.code;
    document.getElementById("s_icon").value = edit.icon || base.icon;
    document.getElementById("s_part").value = edit.part || base.part;
    document.getElementById("s_websiteUrl").value = edit.websiteUrl || base.websiteUrl;
    SCHEME_FIELDS.forEach(f => {
      const el = document.getElementById(`s_${f}`);
      if (el) el.value = fields[f] || "";
    });
  }
}

document.getElementById("schemeSelector").addEventListener("change", loadSelectedSchemeIntoForm);

document.getElementById("newSchemeBtn").addEventListener("click", () => {
  editingSchemeMode = "new";
  document.getElementById("deleteSchemeBtn").classList.add("is-hidden");
  document.getElementById("resetSchemeBtn").classList.add("is-hidden");
  document.getElementById("s_code").value = String(BASE_SCHEMES.length + overrides.customSchemes.length + 1).padStart(2, "0");
  document.getElementById("s_icon").value = "🏛️";
  document.getElementById("s_part").value = "central";
  document.getElementById("s_websiteUrl").value = "https://agricoop.gov.in/";
  SCHEME_FIELDS.forEach(f => {
    const el = document.getElementById(`s_${f}`);
    if (el) el.value = "";
  });
  document.getElementById("s_title").focus();
});

document.getElementById("schemeEditForm").addEventListener("submit", async e => {
  e.preventDefault();
  const meta = {
    code: document.getElementById("s_code").value.trim() || "09",
    icon: document.getElementById("s_icon").value.trim() || "🏛️",
    part: document.getElementById("s_part").value,
    websiteUrl: document.getElementById("s_websiteUrl").value.trim() || "https://agricoop.gov.in/"
  };
  const fields = {};
  SCHEME_FIELDS.forEach(f => {
    fields[f] = document.getElementById(`s_${f}`).value.trim() || "-";
  });

  if (editingSchemeMode === "new") {
    const newId = `scheme-${Date.now()}`;
    overrides.customSchemes.push({ id: newId, ...meta, ...fields });
    await persistOverrides(`Added scheme "${fields.title}"!`);
    populateSchemeSelector(newId);
    return;
  }

  const id = document.getElementById("schemeSelector").value;
  const customIdx = overrides.customSchemes.findIndex(s => s.id === id);
  if (customIdx >= 0) {
    overrides.customSchemes[customIdx] = { id, ...meta, ...fields };
  } else {
    overrides.schemeEdits[id] = { ...meta, fields };
  }
  await persistOverrides(`Updated scheme "${fields.title}"!`);
  populateSchemeSelector(id);
});

document.getElementById("resetSchemeBtn").addEventListener("click", async () => {
  const id = document.getElementById("schemeSelector").value;
  delete overrides.schemeEdits[id];
  await persistOverrides("Reset scheme to default.");
  populateSchemeSelector(id);
});

document.getElementById("deleteSchemeBtn").addEventListener("click", async () => {
  const id = document.getElementById("schemeSelector").value;
  overrides.customSchemes = overrides.customSchemes.filter(s => s.id !== id);
  await persistOverrides("Deleted custom scheme.");
  populateSchemeSelector();
});

/* ==================== 3. INSURANCE & CLAIM PROTECTION EDITOR ==================== */
function getWorkingInsurance() {
  const ov = overrides.insuranceEdits || {};
  return {
    pmfbyHeading: ov.pmfbyHeading || BASE_INSURANCE.pmfbyHeading || "",
    pmfbyRows: (ov.pmfbyRows || BASE_INSURANCE.pmfbyRows || []).map(r => ({ ...r })),
    premiumRows: (ov.premiumRows || BASE_INSURANCE.premiumRows || []).map(r => [...r]),
    premiumNote: ov.premiumNote || BASE_INSURANCE.premiumNote || "",
    rwbcisHeading: ov.rwbcisHeading || BASE_INSURANCE.rwbcisHeading || "",
    rwbcisBody: ov.rwbcisBody || BASE_INSURANCE.rwbcisBody || "",
    rwbcisHighlights: (ov.rwbcisHighlights || BASE_INSURANCE.rwbcisHighlights || []).map(h => ({ ...h })),
    samrakshaneHeading: ov.samrakshaneHeading || BASE_INSURANCE.samrakshaneHeading || "",
    samrakshaneRows: (ov.samrakshaneRows || BASE_INSURANCE.samrakshaneRows || []).map(r => ({ ...r })),
    claimHeading: ov.claimHeading || BASE_INSURANCE.claimHeading || "",
    claimSteps: (ov.claimSteps || BASE_INSURANCE.claimSteps || []).map(s => ({ ...s })),
    glossaryNote: ov.glossaryNote || BASE_INSURANCE.glossaryNote || ""
  };
}

let workingIns = getWorkingInsurance();

function renderInsuranceEditor() {
  workingIns = getWorkingInsurance();
  document.getElementById("ins_pmfbyHeading").value = workingIns.pmfbyHeading;
  document.getElementById("ins_premiumNote").value = workingIns.premiumNote;
  document.getElementById("ins_rwbcisHeading").value = workingIns.rwbcisHeading;
  document.getElementById("ins_rwbcisBody").value = workingIns.rwbcisBody;
  document.getElementById("ins_samrakshaneHeading").value = workingIns.samrakshaneHeading;
  document.getElementById("ins_claimHeading").value = workingIns.claimHeading;
  document.getElementById("ins_glossaryNote").value = workingIns.glossaryNote;

  document.getElementById("insPmfbyRowsWrap").innerHTML = workingIns.pmfbyRows.map((r, i) => `
    <label class="admin1563-field">${escapeHtml(r.label)}
      <textarea data-pmfby-idx="${i}">${escapeHtml(r.value)}</textarea>
    </label>
  `).join("");

  document.getElementById("insPremiumRowsWrap").innerHTML = workingIns.premiumRows.map((row, i) => `
    <div class="admin1563-mandi-row" style="grid-template-columns:1.5fr 0.8fr 1fr;">
      <input data-prem-row="${i}" data-prem-col="0" value="${escapeHtml(row[0])}" placeholder="Category">
      <input data-prem-row="${i}" data-prem-col="1" value="${escapeHtml(row[1])}" placeholder="Farmer Share">
      <input data-prem-row="${i}" data-prem-col="2" value="${escapeHtml(row[2])}" placeholder="Example">
    </div>
  `).join("");

  document.getElementById("insRwbcisHighlightsWrap").innerHTML = workingIns.rwbcisHighlights.map((h, i) => `
    <label class="admin1563-field">${escapeHtml(h.icon)} ${escapeHtml(h.label)}
      <textarea data-rwbcis-idx="${i}">${escapeHtml(h.value)}</textarea>
    </label>
  `).join("");

  document.getElementById("insSamrakshaneRowsWrap").innerHTML = workingIns.samrakshaneRows.map((r, i) => `
    <label class="admin1563-field">${escapeHtml(r.label)}
      <textarea data-sam-idx="${i}">${escapeHtml(r.value)}</textarea>
    </label>
  `).join("");

  renderClaimStepsEditor();
}

function renderClaimStepsEditor() {
  document.getElementById("insClaimStepsWrap").innerHTML = workingIns.claimSteps.map((s, i) => `
    <div class="admin1563-grid" style="background:#f7fbf3;border:1px solid #dde8d6;padding:12px;border-radius:12px;margin-bottom:10px;">
      <label class="admin1563-field">Step ${escapeHtml(s.num)} Title
        <input data-claim-title="${i}" value="${escapeHtml(s.title)}">
      </label>
      <label class="admin1563-field">Step Description
        <textarea data-claim-text="${i}">${escapeHtml(s.text)}</textarea>
      </label>
    </div>
  `).join("");
}

document.getElementById("addClaimStepBtn").addEventListener("click", () => {
  const nextNum = String(workingIns.claimSteps.length + 1).padStart(2, "0");
  workingIns.claimSteps.push({ num: nextNum, title: "New Claim Step", text: "Enter instructions for farmers." });
  renderClaimStepsEditor();
});

document.querySelectorAll("#insAdminTabs .admin1563-subtab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#insAdminTabs .admin1563-subtab").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.insPanel;
    ["pmfby", "rwbcis", "samrakshane", "claims"].forEach(name => {
      document.getElementById(`insPanel_${name}`).classList.toggle("is-hidden", name !== target);
    });
  });
});

document.getElementById("insuranceEditForm").addEventListener("submit", async e => {
  e.preventDefault();
  workingIns.pmfbyHeading = document.getElementById("ins_pmfbyHeading").value.trim();
  workingIns.premiumNote = document.getElementById("ins_premiumNote").value.trim();
  workingIns.rwbcisHeading = document.getElementById("ins_rwbcisHeading").value.trim();
  workingIns.rwbcisBody = document.getElementById("ins_rwbcisBody").value.trim();
  workingIns.samrakshaneHeading = document.getElementById("ins_samrakshaneHeading").value.trim();
  workingIns.claimHeading = document.getElementById("ins_claimHeading").value.trim();
  workingIns.glossaryNote = document.getElementById("ins_glossaryNote").value.trim();

  document.querySelectorAll("[data-pmfby-idx]").forEach(el => {
    const idx = Number(el.dataset.pmfbyIdx);
    if (workingIns.pmfbyRows[idx]) workingIns.pmfbyRows[idx].value = el.value.trim();
  });
  document.querySelectorAll("[data-prem-row]").forEach(el => {
    const r = Number(el.dataset.premRow);
    const c = Number(el.dataset.premCol);
    if (workingIns.premiumRows[r]) workingIns.premiumRows[r][c] = el.value.trim();
  });
  document.querySelectorAll("[data-rwbcis-idx]").forEach(el => {
    const idx = Number(el.dataset.rwbcisIdx);
    if (workingIns.rwbcisHighlights[idx]) workingIns.rwbcisHighlights[idx].value = el.value.trim();
  });
  document.querySelectorAll("[data-sam-idx]").forEach(el => {
    const idx = Number(el.dataset.samIdx);
    if (workingIns.samrakshaneRows[idx]) workingIns.samrakshaneRows[idx].value = el.value.trim();
  });
  document.querySelectorAll("[data-claim-title]").forEach(el => {
    const idx = Number(el.dataset.claimTitle);
    if (workingIns.claimSteps[idx]) workingIns.claimSteps[idx].title = el.value.trim();
  });
  document.querySelectorAll("[data-claim-text]").forEach(el => {
    const idx = Number(el.dataset.claimText);
    if (workingIns.claimSteps[idx]) workingIns.claimSteps[idx].text = el.value.trim();
  });

  overrides.insuranceEdits = workingIns;
  await persistOverrides("Updated Crop Insurance & Claim Protection!");
});

document.getElementById("resetInsuranceBtn").addEventListener("click", async () => {
  overrides.insuranceEdits = null;
  await persistOverrides("Reset Insurance & Claim Protection to default.");
  renderInsuranceEditor();
});

/* ==================== 4. MANDI RATES EDITOR ==================== */
function renderMandiEditor() {
  const wrap = document.getElementById("mandiRowsEditor");
  const crops = [
    ...BASE_CROPS.map(c => ({ id: c.id, name: (overrides.cropEdits[c.id]?.fields?.cropName) || c.en.cropName })),
    ...overrides.customCrops.map(c => ({ id: c.id, name: c.cropName }))
  ];
  wrap.innerHTML = `
    <div class="admin1563-mandi-row" style="font-size:11.5px;font-weight:700;color:var(--muted);">
      <span>Crop</span><span>Modal ₹/q</span><span>Min ₹/q</span><span>Max ₹/q</span><span>APMC / Market</span><span>Type</span>
    </div>
    ${crops.map(c => {
      const base = DEFAULT_MANDI[c.id] || { min: 2200, max: 2600, modal: 2400, market: "Local APMC", type: "MSP" };
      const cur = { ...base, ...(overrides.mandiRates[c.id] || {}) };
      return `
        <div class="admin1563-mandi-row" data-mandi-crop="${escapeHtml(c.id)}">
          <strong>${escapeHtml(c.name)}</strong>
          <input type="number" class="m_modal" value="${escapeHtml(cur.modal)}" min="1">
          <input type="number" class="m_min" value="${escapeHtml(cur.min)}" min="1">
          <input type="number" class="m_max" value="${escapeHtml(cur.max)}" min="1">
          <input type="text" class="m_market" value="${escapeHtml(cur.market)}">
          <select class="m_type">
            <option value="MSP" ${cur.type === "MSP" ? "selected" : ""}>MSP</option>
            <option value="FRP" ${cur.type === "FRP" ? "selected" : ""}>FRP</option>
          </select>
        </div>
      `;
    }).join("")}
  `;
}

document.getElementById("mandiEditForm").addEventListener("submit", async e => {
  e.preventDefault();
  const next = {};
  document.querySelectorAll("[data-mandi-crop]").forEach(row => {
    const id = row.dataset.mandiCrop;
    const modal = Number(row.querySelector(".m_modal").value) || 0;
    const min = Number(row.querySelector(".m_min").value) || modal;
    const max = Number(row.querySelector(".m_max").value) || modal;
    const market = row.querySelector(".m_market").value.trim() || "APMC Market";
    const type = row.querySelector(".m_type").value || "MSP";
    if (modal > 0) next[id] = { modal, min, max, market, type };
  });
  overrides.mandiRates = next;
  await persistOverrides("Updated Mandi Rates across live portal!");
});

document.getElementById("resetMandiBtn").addEventListener("click", async () => {
  overrides.mandiRates = {};
  await persistOverrides("Reset Mandi Rates to 2026–27 benchmarks.");
  renderMandiEditor();
});

/* ==================== 5. FEEDBACK & SIDEBAR NAV ==================== */
async function renderFeedbackList() {
  const list = document.getElementById("feedbackList");
  const status = document.getElementById("adminFeedbackStatus");
  const refresh = document.getElementById("refreshFeedbackBtn");
  if (refresh.disabled) return;
  refresh.disabled = true;
  status.textContent = "Loading contact submissions…";
  try {
    const response = await fetch("/api/admin/contact", { cache: "no-store", signal: AbortSignal.timeout(8000) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load contact submissions.");
    if (!Array.isArray(data.submissions)) throw new Error("Invalid contact response.");
    feedbackCount = data.submissions.length;
    list.innerHTML = feedbackCount ? data.submissions.map(entry =>
      `<li><strong>${escapeHtml(entry.name)}</strong> <time class="small" datetime="${escapeHtml(entry.submitted_at)}">${escapeHtml(new Date(entry.submitted_at).toLocaleString())}</time><div style="white-space: pre-wrap; overflow-wrap: anywhere;">${escapeHtml(entry.message)}</div></li>`
    ).join("") : '<li class="small">No contact submissions yet.</li>';
    status.textContent = "";
    refreshOverviewStats();
  } catch (error) {
    status.textContent = error.message || "Could not load contact submissions.";
  } finally {
    refresh.disabled = false;
  }
}

document.getElementById("refreshFeedbackBtn").addEventListener("click", renderFeedbackList);

document.getElementById("resetAllBtn").addEventListener("click", async () => {
  overrides = { cropEdits: {}, customCrops: [], schemeEdits: {}, customSchemes: [], insuranceEdits: null, mandiRates: {} };
  await persistOverrides("All portal content reset to original defaults.");
  refreshAllEditors();
});

const adminMenu = document.getElementById("adminMenu");
const compactAdmin = matchMedia("(max-width: 760px)");
const syncAdminMenu = () => { adminMenu.open = !compactAdmin.matches; };
syncAdminMenu();
compactAdmin.addEventListener("change", syncAdminMenu);

const adminLinks = [...document.querySelectorAll("[data-admin-tab]")];
adminLinks.forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    const tab = link.dataset.adminTab;
    if (tab === "feedback") void renderFeedbackList();
    adminLinks.forEach(item => {
      item.classList.toggle("active", item === link);
      if (item === link) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });
    document.querySelectorAll(".admin1563-section").forEach(section => {
      section.classList.toggle("active", section.dataset.section === tab);
    });
    document.getElementById("adminActiveSection").textContent = link.textContent.trim();
    if (compactAdmin.matches) adminMenu.open = false;
    if (location.hash !== link.hash) history.replaceState(null, "", link.hash);
  });
});

function refreshVisibleFeedback() {
  if (!document.hidden && document.querySelector('[data-section="feedback"]').classList.contains("active")) {
    void renderFeedbackList();
  }
}
window.addEventListener("focus", refreshVisibleFeedback);
setInterval(refreshVisibleFeedback, 20000);
window.addEventListener("DOMContentLoaded", () => {
  adminLinks.find(link => link.hash === location.hash)?.click();
});

function refreshAllEditors() {
  refreshOverviewStats();
  populateCropSelector();
  populateSchemeSelector();
  renderInsuranceEditor();
  renderMandiEditor();
  renderFeedbackList();
}

loadInitialData();
