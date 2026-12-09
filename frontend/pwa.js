"use strict";

(() => {
  const install = document.getElementById("pwaInstall");
  const dock = install.closest(".pwa-float");
  if (dock && "IntersectionObserver" in window) {
    const hero = document.querySelector("#home .hero");
    const observer = new IntersectionObserver(([entry]) => { dock.hidden = !entry.isIntersecting; }, { threshold: 0.05 });
    observer.observe(hero);
  }
  const success = document.getElementById("pwaSuccess");
  const guide = document.getElementById("pwaGuide");
  const offline = document.getElementById("pwaOffline");
  const update = document.getElementById("pwaUpdate");
  const apply = document.getElementById("pwaApplyUpdate");
  const guideUpdate = document.getElementById("pwaGuideUpdate");
  const platform = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "ios"
    : /Android/i.test(navigator.userAgent) ? "android" : "desktop";
  guide.querySelectorAll("[data-install-platform]").forEach(instruction => {
    instruction.hidden = instruction.dataset.installPlatform !== platform;
  });
  const standalone = matchMedia("(display-mode: standalone)");
  let installed = false;
  let applyingUpdate = false;
  const standaloneMode = () => installed || standalone.matches || navigator.standalone === true;

  const copy = {
    en: ["Install", "Install", "Install KrishiMitra",
      "iPhone or iPad: Open this page in Safari. Tap Share, choose Add to Home Screen, enable Open as Web App if shown, then tap Add.",
      "Android: In Chrome, open the browser menu and choose Install app or Add to Home screen.",
      "Windows and other desktops: Look for the install icon in the address bar or the install option in the Chrome or Edge menu. In Safari on Mac, use File → Add to Dock.",
      "Installation needs an HTTPS address or localhost. On a phone, use the published HTTPS address.",
      "Close", "You're offline. Login, GPS lookup, market prices, and admin changes need a connection.",
      "A KrishiMitra update is ready.", "Reload to update", "KrishiMitra was installed successfully."],
    kn: ["ಸ್ಥಾಪಿಸಿ", "ಸ್ಥಾಪಿಸಿ", "ಕೃಷಿಮಿತ್ರ ಸ್ಥಾಪಿಸಿ",
      "iPhone ಅಥವಾ iPad: Safari ಯಲ್ಲಿ ಪುಟ ತೆರೆದು Share ಒತ್ತಿ. Add to Home Screen ಆಯ್ಕೆ ಮಾಡಿ. ಇದ್ದರೆ Open as Web App ಆನ್ ಮಾಡಿ, ನಂತರ Add ಒತ್ತಿ.",
      "Android: Chrome ಮೆನುವಿನಲ್ಲಿ Install app ಅಥವಾ Add to Home screen ಆಯ್ಕೆ ಮಾಡಿ.",
      "ಕಂಪ್ಯೂಟರ್: Chrome ಅಥವಾ Edge ವಿಳಾಸ ಪಟ್ಟಿಯಲ್ಲಿ ಸ್ಥಾಪನೆ ಗುರುತು ನೋಡಿ. Mac Safari ಯಲ್ಲಿ File → Add to Dock ಆಯ್ಕೆ ಮಾಡಿ.",
      "ಸ್ಥಾಪನೆಗೆ HTTPS ಅಥವಾ localhost ಬೇಕು. ಫೋನ್‌ನಲ್ಲಿ ಪ್ರಕಟಿಸಿದ HTTPS ವಿಳಾಸ ಬಳಸಿ.",
      "ಮುಚ್ಚಿ", "ನೀವು ಆಫ್‌ಲೈನ್‌ನಲ್ಲಿದ್ದೀರಿ. ಲಾಗಿನ್, ಸ್ಥಳ ಹುಡುಕಾಟ, ಮಾರುಕಟ್ಟೆ ದರ ಮತ್ತು ನಿರ್ವಾಹಕ ಬದಲಾವಣೆಗಳಿಗೆ ಸಂಪರ್ಕ ಬೇಕು.",
      "ಕೃಷಿಮಿತ್ರದ ಹೊಸ ಆವೃತ್ತಿ ಸಿದ್ಧವಾಗಿದೆ.", "ನವೀಕರಿಸಿ", "ಕೃಷಿಮಿತ್ರ ಯಶಸ್ವಿಯಾಗಿ ಸ್ಥಾಪಿಸಲಾಗಿದೆ."],
    hi: ["इंस्टॉल करें", "इंस्टॉल करें", "कृषिमित्र इंस्टॉल करें",
      "iPhone या iPad: Safari में यह पेज खोलें। Share दबाएँ, Add to Home Screen चुनें, Open as Web App दिखे तो चालू करें और Add दबाएँ।",
      "Android: Chrome के मेनू में Install app या Add to Home screen चुनें।",
      "कंप्यूटर: Chrome या Edge के एड्रेस बार में इंस्टॉल आइकन देखें। Mac पर Safari में File → Add to Dock चुनें।",
      "इंस्टॉल करने के लिए HTTPS या localhost चाहिए। फ़ोन पर प्रकाशित HTTPS पता खोलें।",
      "बंद करें", "आप ऑफ़लाइन हैं। लॉगिन, स्थान, मंडी भाव और एडमिन बदलावों के लिए इंटरनेट चाहिए।",
      "कृषिमित्र का नया संस्करण तैयार है।", "अपडेट करें", "कृषिमित्र इंस्टॉल हो गया है।"],
    mr: ["इन्स्टॉल करा", "इन्स्टॉल करा", "कृषिमित्र इन्स्टॉल करा",
      "iPhone किंवा iPad: Safari मध्ये हे पान उघडा. Share दाबा, Add to Home Screen निवडा, Open as Web App दिसल्यास सुरू करा आणि Add दाबा.",
      "Android: Chrome मेनूमध्ये Install app किंवा Add to Home screen निवडा.",
      "संगणक: Chrome किंवा Edge च्या अ‍ॅड्रेस बारमध्ये इन्स्टॉल चिन्ह शोधा. Mac वरील Safari मध्ये File → Add to Dock निवडा.",
      "इन्स्टॉल करण्यासाठी HTTPS किंवा localhost आवश्यक आहे. फोनवर प्रकाशित HTTPS पत्ता उघडा.",
      "बंद करा", "तुम्ही ऑफलाइन आहात. लॉगिन, स्थान, बाजारभाव आणि प्रशासकीय बदलांसाठी इंटरनेट आवश्यक आहे.",
      "कृषिमित्रचे नवीन संस्करण तयार आहे.", "अपडेट करा", "कृषिमित्र यशस्वीपणे इन्स्टॉल झाले."]
  };

  function localize() {
    const labels = copy[document.documentElement.lang] || copy.en;
    document.querySelectorAll("[data-pwa-copy]").forEach(element => {
      element.textContent = labels[Number(element.dataset.pwaCopy)];
    });
  }

  function refreshControls() {
    install.hidden = standaloneMode();
    if (window.krishiInstallPrompt) install.removeAttribute("aria-haspopup");
    else install.setAttribute("aria-haspopup", "dialog");
    offline.hidden = navigator.onLine;
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    window.krishiInstallPrompt = event;
    if (guide.open) {
      if (typeof guide.close === "function") guide.close();
      else guide.removeAttribute("open");
    }
    refreshControls();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    delete window.krishiInstallPrompt;
    refreshControls();
    if (success) {
      success.hidden = false;
      setTimeout(() => { success.hidden = true; }, 7000);
    }
  });
  if (standalone.addEventListener) standalone.addEventListener("change", refreshControls);
  else standalone.addListener(refreshControls);
  window.addEventListener("online", refreshControls);
  window.addEventListener("offline", refreshControls);

  function showGuide() {
    if (guide.open) return;
    if (typeof guide.showModal === "function") guide.showModal();
    else guide.setAttribute("open", "");
  }
  guide.querySelector("form").addEventListener("submit", event => {
    if (typeof guide.close === "function") return;
    event.preventDefault();
    guide.removeAttribute("open");
  });

  async function startInstall() {
    if (standaloneMode() || install.disabled) return;
    const event = window.krishiInstallPrompt;
    if (!event || typeof event.prompt !== "function") {
      showGuide();
      return;
    }
    delete window.krishiInstallPrompt;
    install.disabled = true;
    try {
      const result = await event.prompt() || await event.userChoice;
      if (!["accepted", "dismissed"].includes(result?.outcome)) showGuide();
    } catch {
      showGuide();
    } finally {
      install.disabled = false;
      refreshControls();
      if (!install.hidden && !guide.open) install.focus();
    }
  }
  install.addEventListener("click", startInstall);
  const fromFile = location.protocol === "file:";
  const installOrigin = !fromFile && window.isSecureContext;
  const localLink = document.getElementById("pwaLocalLink");
  if (localLink) localLink.hidden = !fromFile;
  document.getElementById("pwaSecureNote").hidden = installOrigin;
  new MutationObserver(localize).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  localize();
  refreshControls();

  if (!installOrigin || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (applyingUpdate) location.reload();
  });
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then(registration => {
    function showUpdate() {
      update.hidden = !(registration.waiting && navigator.serviceWorker.controller);
      guideUpdate.hidden = update.hidden;
    }
    showUpdate();
    registration.addEventListener("updatefound", () => {
      registration.installing?.addEventListener("statechange", showUpdate);
    });
    function applyUpdate() {
      if (!registration.waiting) {
        location.reload();
        return;
      }
      applyingUpdate = true;
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
    }
    apply.addEventListener("click", applyUpdate);
    guideUpdate.addEventListener("click", applyUpdate);
    window.addEventListener("focus", () => { void registration.update().catch(() => {}); });
  }).catch(error => console.warn("KrishiMitra offline setup could not start.", error));
})();
