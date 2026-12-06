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
  const stopWords = new Set("a an the i my me to in on is was was i want need for can how apply please has had of do what where with after then".split(" "));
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

  function localized(service) {
    const translation = locale().services?.[service.id];
    return translation ? { ...service, ...translation, when: "", keywords: [...service.keywords, ...translation.keywords] } : service;
  }

  function rank(search) {
    const phrase = normalize(search);
    const words = phrase.split(" ").filter(word => word.length > 1 && !stopWords.has(word));
    return data.services.map(localized).map(service => {
      const keywords = [service.title, ...service.keywords].map(normalize);
      const joined = new Set(keywords.join(" ").split(" "));
      const score = keywords.reduce((best, keyword) => {
        if (phrase === keyword) return Math.max(best, 14);
        return keyword && phrase.includes(keyword) ? Math.max(best, keyword.includes(" ") ? 8 : 3) : best;
      }, 0) + words.filter(word => joined.has(word)).length;
      return { service, score };
    }).filter(item => item.score >= 2).sort((a, b) => b.score - a.score);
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
    const includeChecklist = !query && (category === "all" || category === "checklist");
    const entries = includeChecklist ? [...cards, { id: "checklist", category: "checklist", title: ui("checklist"), description: ui("checkIntro") }] : cards;

    status.textContent = query && !entries.length ? ui("noResults")
      : query ? `${ui("results")} (${new Intl.NumberFormat(language).format(entries.length)})` : "";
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
        return `<p>${escape(block).replace(/https:\/\/[^\s<)]+/g, url => `<a href="${url}" rel="noopener noreferrer">${url}</a>`)}</p>`;
      }
      const [headings, ...rows] = block;
      return `<div class="service-table"><table><thead><tr>${headings.map(text => `<th scope="col">${escape(text)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(([label, value]) => `<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`).join("")}</tbody>
      </table></div>`;
    }).join("");
  }

  function panel(title, content, open = false) {
    return `<details class="service-panel" ${open ? "open" : ""}><summary>${escape(title)}</summary><div class="service-panel-body">${content}</div></details>`;
  }

  function governmentLinks(keys) {
    return `<ul class="service-links">${keys.map(key => {
      const [label, href] = data.links[key];
      return `<li><a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(locale().linkLabels?.[key] || label)} <span aria-hidden="true">↗</span></a></li>`;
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
      panel(ui("checkFull"), `<p>${escape(ui("checkFullNote"))}</p><div lang="en">${data.source.map(section =>
        panel(section.title, referenceBlocks(section.blocks))).join("")}</div>`);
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
      <p class="service-date">${escape(ui("date"))} <time datetime="${data.checked}">${new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(data.checked))}</time></p>`;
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
    const matches = rank(query);
    if (matches.length === 1 || (matches.length > 1 && matches[0].score >= 8 && matches[0].score - matches[1].score >= 3)) {
      openGuide(matches[0].service.id, "service-card-" + matches[0].service.id);
    } else if (query) {
      status.focus({ preventScroll: true });
    }
  });

  input.addEventListener("input", () => {
    if (!input.value.trim() && query) {
      query = "";
      renderDashboard();
    }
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
    if (button) openGuide(button.dataset.openService, button.id);
  });

  detail.addEventListener("click", event => {
    if (!event.target.closest("[data-service-back]")) return;
    active = "";
    detail.hidden = true;
    dashboard.hidden = false;
    (document.getElementById(lastTriggerId) || input).focus({ preventScroll: true });
    root.scrollIntoView({ block: "start" });
  });

  window.FarmerServices = {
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
