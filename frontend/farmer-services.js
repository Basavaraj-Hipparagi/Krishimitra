(() => {
  "use strict";

  let data;
  let locales;
  let pendingCatalog;
  const root = document.getElementById("farmerServices");
  if (!root) return;

  const icons = { records: "📄", survey: "📐", taluk: "🏛️", ac: "⚖️", checklist: "📋" };
  const dashboard = root.querySelector("#serviceDashboard");
  const detail = root.querySelector("#serviceDetail");
  const form = root.querySelector("#serviceSearchForm");
  const input = root.querySelector("#serviceQuery");
  const filters = root.querySelector("#serviceCategories");
  const results = root.querySelector("#serviceResults");
  const status = root.querySelector("#serviceResultStatus");
  const catalogContent = root.querySelector("#serviceCatalogContent");
  const feedback = root.querySelector("#serviceCatalogFeedback");
  const catalogStatus = root.querySelector("#serviceCatalogStatus");
  const retry = root.querySelector("#serviceCatalogRetry");
  const stopWords = new Set("a an the i my me to in on is was want need for can how apply please has had of do what where with after then it".split(" "));
  const categoryKeywords = {
    survey: ["survey", "surveys", "surveying", "land measurement", "ಸರ್ವೆ", "ಸಮೀಕ್ಷೆ", "ಭೂಮಾಪನ", "ಸರ್ವೇ", "सर्वे", "सर्वेक्षण", "भूमापन", "जमीन मोजणी"],
    records: ["land records", "rtc", "pahani"],
    taluk: ["tahsildar", "tehsildar", "taluk office"],
    ac: ["assistant commissioner", "ac office"],
    checklist: ["document", "documents", "document checklist", "checklist", "ದಾಖಲೆ", "दस्तावेज़", "कागदपत्र"]
  };
  let language = "en";
  let category = "all";
  let query = "";
  let active = "";
  let lastTriggerId = "";

  const locale = () => locales[language];
  const ui = key => locale().ui[key];
  const appCopy = key => window.KRISHI_I18N[language]?.[key] || window.KRISHI_I18N.en[key];

  function renderOfficialPortals() {
    root.querySelector("#serviceOfficialPortals").innerHTML = governmentLinks(data.officialPortalIds);
  }

  function loadCatalog(refresh = false) {
    if ((data && !refresh) || pendingCatalog) return;
    feedback.hidden = Boolean(data);
    catalogStatus.textContent = appCopy("farmerServicesLoading");
    retry.hidden = true;
    pendingCatalog = fetch("/api/farmer-services", { signal: AbortSignal.timeout(8000) })
      .then(response => {
        if (!response.ok) throw new Error("Farmer Services unavailable");
        return response.json();
      })
      .then(catalog => {
        if (!Array.isArray(catalog.data?.services) || !catalog.locales?.en) throw new Error("Incomplete catalog");
        data = catalog.data;
        locales = catalog.locales;
        feedback.hidden = true;
        catalogContent.hidden = false;
        applyLabels();
        renderOfficialPortals();
        renderDashboard();
        if (active) renderDetails();
      })
      .catch(() => {
        catalogStatus.textContent = appCopy("farmerServicesLoadError");
        retry.hidden = false;
      })
      .finally(() => { pendingCatalog = null; });
  }

  retry.addEventListener("click", () => loadCatalog());
  function escape(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function normalize(value) {
    return value.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  }

  function localizedReference(text) {
    const translations = window.KRISHI_PUBLIC_TRANSLATIONS?.[language];
    return translations && Object.hasOwn(translations, text) ? translations[text] : text;
  }

  function localized(service) {
    const translation = locale().services?.[service.id];
    return translation ? { ...service, ...translation, when: localizedReference(service.when), keywords: [...service.keywords, ...translation.keywords] } : service;
  }

  function searchTokens(value) {
    return normalize(value).split(" ").filter(word => word && !stopWords.has(word));
  }

  function matchStrength(query, fields) {
    const words = new Set(fields.flatMap(value => typeof value === "string" ? searchTokens(value) : []));
    return query.reduce((score, word) => {
      if (words.has(word)) return score + 2;
      if (word.length >= 4 && [...words].some(candidate => candidate.startsWith(word))) return score + 1;
      return score;
    }, 0);
  }

  function categoryLabels(key) {
    return [ui(key), locales.en.ui[key], ...(categoryKeywords[key] || [])];
  }

  function rank(search) {
    const query = [...new Set(searchTokens(search))];
    if (!query.length) return [];
    return data.services.map(raw => {
      const service = localized(raw);
      const group = serviceGroup(service);
      const source = data.groups[raw.group];
      const categoryFields = categoryLabels(service.category);
      const main = [service.title, raw.title, ...service.keywords, ...categoryFields];
      const support = [service.description, raw.description, service.when, raw.when,
        service.question, raw.question, service.answer, raw.answer,
        ui(service.office + "Office"), locales.en.ui[service.office + "Office"],
        ...(group?.documents || []), ...(group?.steps || []), group?.warning,
        ...(source?.documents || []), ...(source?.steps || []), source?.warning];
      const categoryMatch = categoryFields.some(label => searchTokens(label).join(" ") === query.join(" "));
      const titleMatch = [service.title, raw.title].some(title => searchTokens(title).join(" ") === query.join(" "));
      const score = (categoryMatch ? 25 : 0) + (titleMatch ? 20 : 0) +
        4 * matchStrength(query, main) + matchStrength(query, support);
      return { service, score };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  }

  function applyLabels() {
    document.querySelectorAll("[data-service-label]").forEach(el => {
      el.textContent = ui(el.dataset.serviceLabel);
    });
    input.placeholder = ui("searchHint");
    root.querySelector("[data-service-aria]").setAttribute("aria-label", ui("browse"));
  }

  function renderDashboard() {
    filters.innerHTML = ["all", ...Object.keys(icons)].map(key => `
      <button type="button" class="service-filter" data-category-key="${key}" aria-pressed="${key === category}">
        ${icons[key] ? `<span aria-hidden="true">${icons[key]}</span>` : ""} ${escape(ui(key))}
      </button>`).join("");
    const candidates = query ? rank(query).map(item => item.service) : data.services.map(localized);
    const cards = candidates.filter(service => category === "all" || service.category === category);
    const checklistMatch = query && matchStrength(searchTokens(query), categoryLabels("checklist")) > 0;
    const includeChecklist = (!query || checklistMatch) && (category === "all" || category === "checklist");
    const entries = includeChecklist ? [...cards, { id: "checklist", category: "checklist", title: ui("checklist"), description: ui("checkIntro") }] : cards;

    status.textContent = query && !entries.length ? ui("noResults")
      : query ? `${ui("results")} (${new Intl.NumberFormat(language, { numberingSystem: "latn" }).format(entries.length)})` : "";
    results.innerHTML = entries.map(service => `
      <article class="service-card" data-service-category="${service.category}">
        <span class="service-card-icon" aria-hidden="true">${icons[service.category]}</span>
        <div><p class="service-card-category">${escape(ui(service.category))}</p>
          <h3><button id="service-card-${service.id}" class="service-card-open" type="button" data-open-service="${service.id}">${escape(service.title)}<span aria-hidden="true">↗</span></button></h3>
          <p>${escape(service.description)}</p>
        </div>
      </article>`).join("");
  }

  function documentList(values) {
    return `<ul class="service-documents">${values.map(value =>
      `<li><span aria-hidden="true">→</span><span>${escape(value)}</span></li>`).join("")}</ul>`;
  }

  function list(values) {
    return `<ol class="service-steps">${values.map(value => `<li>${escape(value)}</li>`).join("")}</ol>`;
  }

  function referenceBlocks(blocks) {
    return blocks.map(block => {
      if (!Array.isArray(block)) {
        return `<p>${escape(localizedReference(block)).replace(/https:\/\/[^\s<)]+/g, url => `<a href="${url}" rel="noopener noreferrer">${url}</a>`)}</p>`;
      }
      const [headings, ...rows] = block;
      return `<div class="service-table"><table><thead><tr>${headings.map(text => `<th scope="col">${escape(localizedReference(text))}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(([label, value]) => `<tr><th scope="row">${escape(localizedReference(label))}</th><td>${escape(localizedReference(value))}</td></tr>`).join("")}</tbody>
      </table></div>`;
    }).join("");
  }

  function panel(title, content, open = false) {
    return `<details class="service-panel" ${open ? "open" : ""}><summary>${escape(title)}</summary><div class="service-panel-body">${content}</div></details>`;
  }

  function governmentLinks(keys) {
    return `<ul class="service-links">${keys.map(key => {
      const [label, href] = data.links[key];
      return `<li><a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(locale().linkLabels?.[key] || localizedReference(label))} <span aria-hidden="true">↗</span></a></li>`;
    }).join("")}</ul>`;
  }

  function checklistDetail() {
    const records = locale().records || data.records;
    return panel(ui("checkVerify"), `<p>${escape(ui("docHint"))}</p>` +
        documentList(locale().checklist || data.checklist), true) +
      panel(ui("checkByService"), data.services.map(localized).map(service =>
        panel(service.title, documentList(serviceDocuments(service)))).join("")) +
      panel(ui("checkRecords"), `<dl class="service-records">${records.map(([label, value]) =>
        `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl>`) +
      panel(ui("links"), governmentLinks([...data.officialPortalIds, "surveySource", "landAct"])) +
      panel(ui("checkFull"), `<p>${escape(ui("checkFullNote"))}</p><div>${data.source.map(section =>
        panel(localizedReference(section.title), referenceBlocks(section.blocks))).join("")}</div>`);
  }

  function serviceGroup(service) {
    return locale().groups?.[service.group] || data.groups[service.group];
  }

  function serviceDocuments(service) {
    const documents = [...serviceGroup(service).documents];
    if (service.group === "1.9") {
      if (language === "en") {
        documents.splice(3, 2, locale().certificates[service.id]);
      } else {
        documents[3] = locale().certificates[service.id];
      }
    }
    return documents;
  }

  function serviceDetail(service) {
    const group = serviceGroup(service);
    const office = `<div class="service-office"><h3>${escape(ui("where"))}</h3><p>${escape(ui(service.office + "Office"))}</p></div>`;
    const when = service.when ? `<h3>${escape(ui("when"))}</h3><p>${escape(service.when)}</p>` : "";
    const side = `<aside class="service-detail-sidebar">${office}${panel(ui("links"), governmentLinks(service.links), true)}</aside>`;
    return `<div class="service-detail-layout">${side}<div class="service-detail-main">${when}` +
      panel(ui("documents"), `<p>${escape(ui("docHint"))}</p>` + documentList(serviceDocuments(service)), true) +
      panel(ui("steps"), list(group.steps), true) +
      panel(ui("conditions"), `<p>${escape(group.warning)}</p>`, true) +
      panel(ui("faq"), `<dl class="service-records"><div><dt>${escape(service.question)}</dt><dd>${escape(service.answer)}</dd></div>
        <div><dt>${escape(ui("commonFaq"))}</dt><dd>${escape(ui("commonAnswer"))}</dd></div></dl>`) + "</div></div>";
  }

  function renderDetails() {
    const raw = data.services.find(service => service.id === active);
    const service = raw && localized(raw);
    const title = service ? service.title : ui("checklist");
    const description = service ? service.description : ui("checkIntro");
    detail.innerHTML = `
      <button type="button" class="service-back" data-service-back>← ${escape(ui("back"))}</button>
      <div class="service-detail-intro">
        <span class="service-card-icon" aria-hidden="true">${icons[service?.category || "checklist"]}</span>
        <div><h2 id="serviceDetailTitle" tabindex="-1">${escape(title)}</h2><p>${escape(description)}</p></div>
      </div>
      ${service ? serviceDetail(service) : checklistDetail()}
      <p class="service-disclaimer">${escape(ui("disclaimer"))}</p>
      <p class="service-date">${escape(ui("date"))} <time datetime="${data.checked}">${new Intl.DateTimeFormat(language, { numberingSystem: "latn", dateStyle: "long", timeZone: "UTC" }).format(new Date(data.checked))}</time></p>`;
  }

  function openGuide(id, triggerId = "") {
    lastTriggerId = triggerId;
    active = id;
    renderDetails();
    dashboard.hidden = true;
    detail.hidden = false;
    const heading = detail.querySelector("#serviceDetailTitle");
    heading.focus({ preventScroll: true });
    root.scrollIntoView({ block: "start" });
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    category = "all";
    query = input.value.trim();
    renderDashboard();
    if (query) status.focus({ preventScroll: true });
  });

  input.addEventListener("input", () => {
    const next = input.value.trim();
    if (!data || next === query) return;
    query = next;
    category = "all";
    renderDashboard();
  });

  filters.addEventListener("click", event => {
    const button = event.target.closest("[data-category-key]");
    if (!button) return;
    category = button.dataset.categoryKey;
    query = "";
    input.value = "";
    renderDashboard();
    filters.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  });

  results.addEventListener("click", event => {
    const button = event.target.closest("[data-open-service]");
    if (!button) return;
    openGuide(button.dataset.openService, button.id);
    document.dispatchEvent(new CustomEvent("krishi-service-open", { detail: button.dataset.openService }));
  });

  detail.addEventListener("click", event => {
    if (!event.target.closest("[data-service-back]")) return;
    document.dispatchEvent(new Event("krishi-service-back"));
  });

  window.FarmerServices = {
    closeGuide(restoreFocus = false) {
      if (!active) return;
      active = "";
      detail.hidden = true;
      dashboard.hidden = false;
      if (restoreFocus) (document.getElementById(lastTriggerId) || input).focus({ preventScroll: true });
    },
    openGuide(id) {
      loadCatalog().then(() => {
        if (data && history.state?.krishiGuide?.id === id) openGuide(id, `service-card-${id}`);
      });
    },
    refresh() {
      if (data || pendingCatalog) {
        if (pendingCatalog) pendingCatalog.then(() => loadCatalog(true));
        else loadCatalog(true);
      }
    },
    setLanguage(next) {
      language = window.KRISHI_I18N[next] ? next : "en";
      if (!data) {
        catalogStatus.textContent = appCopy(retry.hidden ? "farmerServicesLoading" : "farmerServicesLoadError");
        return;
      }
      applyLabels();
      renderOfficialPortals();
      renderDashboard();
      if (active) renderDetails();
    },
    focusHeading() {
      loadCatalog();
      (active ? detail.querySelector("#serviceDetailTitle") : root.querySelector("#farmerServicesTitle"))?.focus({ preventScroll: true });
    },
    reset() {
      category = "all";
      query = "";
      active = "";
      lastTriggerId = "";
      input.value = "";
      detail.replaceChildren();
      detail.hidden = true;
      dashboard.hidden = false;
      if (data) renderDashboard();
    }
  };
})();
