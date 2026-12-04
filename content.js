(() => {
  "use strict";

  const DEFAULT_SNIPER_RELOAD_MS = 600;
  const SNIPER_PRE_START_MS = 2000;

  function normLower(str) {
    return (str || "").toLowerCase().replace(/\u0307/g, "");
  }

  function getSniperReloadMs(settings) {
    const val = Number(settings && settings.reloadIntervalMs);
    return Number.isFinite(val) && val >= 100 ? Math.round(val) : DEFAULT_SNIPER_RELOAD_MS;
  }
  const BILKENT_FALLBACK_URL = "https://prep.bilkent.edu.tr/ielts-kayit/";
  const FILLED_BG = "#d4edda";
  const UNMATCHED_BORDER = "2px solid #dc3545";

  const clickedAgeElements = new WeakSet();
  const clickedNextButtons = new WeakSet();
  const autoFilledElements = new WeakSet();
  const unmatchedMarkedElements = new WeakSet();
  const userEditedElements = new WeakSet();
  const handledRadioGroups = new Set();
  const nextClickCounts = new Map();

  let sniperTimerId = null;
  let sniperWaitTimerId = null;
  let sniperStopped = false;
  let bilkentNavigated = false;
  let fillScheduled = false;
  let observerStarted = false;
  let lastUserInputAt = 0;
  let lastNextClickAt = 0;
  let internalActionDepth = 0;
  let guestSkipPendingUntil = 0;

  function runInternal(fn) {
    internalActionDepth++;
    try {
      return fn();
    } finally {
      internalActionDepth--;
    }
  }
  let comboboxQueue = Promise.resolve();
  let currentSettings = null;

  function getMsUntilSniperStart(scheduledStartTime) {
    if (!scheduledStartTime) return 0;
    const match = scheduledStartTime.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return 0;

    const now = new Date();
    const target = new Date(now);
    target.setHours(Number(match[1]), Number(match[2]), Number(match[3] || 0), 0);

    let diff = target.getTime() - SNIPER_PRE_START_MS - now.getTime();
    if (diff < -12 * 60 * 60 * 1000) {
      target.setDate(target.getDate() + 1);
      diff = target.getTime() - SNIPER_PRE_START_MS - now.getTime();
    }
    return diff > 0 ? diff : 0;
  }

  function showSniperWaitBadge(scheduledStartTime) {
    if (window !== window.top || !document.body) return;
    let badge = document.getElementById("ielts-sniper-wait-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "ielts-sniper-wait-badge";
      badge.style.cssText =
        "position:fixed;bottom:14px;right:14px;z-index:999999;background:#0f172a;color:#38bdf8;border:1px solid #38bdf8;border-radius:8px;padding:8px 12px;font:600 12px/1.4 -apple-system,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.25);";
      document.body.appendChild(badge);
    }
    badge.textContent = `⏳ Sniper bekliyor (${scheduledStartTime} / 2 sn önce başlayacak)`;
  }

  function removeSniperWaitBadge() {
    const badge = document.getElementById("ielts-sniper-wait-badge");
    if (badge) badge.remove();
  }

  function waitForScheduledSniper(settings) {
    const waitMs = getMsUntilSniperStart(settings.scheduledStartTime);
    if (waitMs <= 0) {
      removeSniperWaitBadge();
      return false;
    }

    showSniperWaitBadge(settings.scheduledStartTime);
    if (window === window.top && sniperWaitTimerId === null) {
      sniperWaitTimerId = setTimeout(() => {
        sniperWaitTimerId = null;
        removeSniperWaitBadge();
        if (currentSettings && currentSettings.autoFillEnabled && currentSettings.sniperMode) {
          window.location.reload();
        }
      }, waitMs);
    }
    return true;
  }

  function queryAllDeep(selector, root = document) {
    const results = [];
    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || typeof current.querySelectorAll !== "function") continue;
      results.push(...current.querySelectorAll(selector));
      const all = current.querySelectorAll("*");
      for (const node of all) {
        if (node.shadowRoot) stack.push(node.shadowRoot);
      }
    }
    return results;
  }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    if (el.tagName === "INPUT" && el.type === "hidden") return false;

    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }

    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isSearchOrNavInput(el) {
    if (el.tagName !== "INPUT") return false;
    const type = (el.type || "").toLowerCase();
    if (type === "search") return true;
    const name = (el.name || "").toLowerCase();
    const placeholder = (el.placeholder || "").toLowerCase();
    if (name === "s" || placeholder === "search" || placeholder === "ara") return true;
    if (el.closest('header, nav, [role="search"], .search-form')) return true;
    return false;
  }

  function isCustomDropdownElement(el) {
    const role = (el.getAttribute("role") || "").toLowerCase();
    const hasPopup = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    return (
      role === "combobox" ||
      hasPopup === "listbox" ||
      hasPopup === "true" ||
      el.classList.contains("select2-selection") ||
      el.classList.contains("react-select__control") ||
      el.classList.contains("ant-select-selector")
    );
  }

  function isFillableElement(el) {
    if (!isVisible(el) || isSearchOrNavInput(el)) return false;
    const tag = el.tagName;
    if (tag === "SELECT" || tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
      const ignored = ["hidden", "submit", "button", "reset", "image", "file", "password"];
      return !ignored.includes((el.type || "text").toLowerCase());
    }
    if (el.isContentEditable && (el.getAttribute("role") || "").toLowerCase() === "textbox") {
      return true;
    }
    if (isCustomDropdownElement(el)) return true;
    return false;
  }

  function isBilkentPage() {
    return (
      window.location.hostname.includes("prep.bilkent.edu.tr") ||
      window.location.pathname.includes("test-bilkent-sim.html")
    );
  }

  function isIdpPage() {
    const host = normLower(window.location.hostname);
    return (
      host.includes("idp.com") ||
      host.includes("ielts") ||
      window.location.pathname.includes("test-idp-sim.html")
    );
  }

  function isBookingContextPage() {
    if (isIdpPage()) return true;
    if (isBilkentPage()) return false;
    const urlAndTitle = normLower(`${window.location.href} ${document.title}`);
    if (/(ielts|booking|registration|exam|speaking|candidate|başvuru|basvuru|sınav|sinav|kayıt|kayit)/.test(urlAndTitle)) {
      return true;
    }
    const headingText = normLower(
      Array.from(document.querySelectorAll("h1, h2, h3")).slice(0, 5).map((h) => h.textContent).join(" ")
    );
    return /(ielts|speaking|session|candidate|registration|exam|sınav|sinav|oturum|başvuru|basvuru)/.test(headingText);
  }

  function isVerificationOrPaymentScreen() {
    const hasCaptchaFrame = queryAllDeep(
      'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"], .g-recaptcha, .h-captcha, .cf-turnstile'
    ).some(isVisible);
    if (hasCaptchaFrame) return true;

    const text = normLower(document.body ? document.body.innerText : "");
    const hasOtpOrCard =
      /(one-time password|verification code|enter otp|doğrulama kodu|dogrulama kodu|sms kodu|card number|cvv|cvc|kart numarası|kart numarasi|son kullanma)/.test(
        text
      );
    if (hasOtpOrCard) return true;

    return false;
  }

  function showManualPauseBadge(message) {
    if (window !== window.top || !document.body) return;
    let badge = document.getElementById("ielts-login-warn-badge");
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "ielts-login-warn-badge";
      badge.style.cssText =
        "position:fixed;bottom:14px;right:14px;z-index:999999;background:#7f1d1d;color:#fef2f2;border:1px solid #f87171;border-radius:8px;padding:10px 14px;font:600 12.5px/1.4 -apple-system,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.3);";
      document.body.appendChild(badge);
    }
    badge.textContent = message;
  }

  function isLoginScreen() {
    const hasPasswordInput = queryAllDeep('input[type="password"]').some(isVisible);
    if (hasPasswordInput) return true;

    const url = window.location.href.toLowerCase();
    const isAuthUrl = /(\/login|\/signin|\/sign-in|\/auth|oturum|giris)/.test(url);
    if (!isAuthUrl) return false;

    const text = normLower(document.body ? document.body.innerText : "");
    return /(sign in|log in|oturum aç|oturum ac|giriş yap|giris yap|password|şifre|sifre)/.test(text);
  }

  function showLoginWarningBadge() {
    if (window !== window.top || !document.body) return;
    let badge = document.getElementById("ielts-login-warn-badge");
    if (badge) return;
    badge = document.createElement("div");
    badge.id = "ielts-login-warn-badge";
    badge.style.cssText =
      "position:fixed;bottom:14px;right:14px;z-index:999999;background:#7f1d1d;color:#fef2f2;border:1px solid #f87171;border-radius:8px;padding:10px 14px;font:600 12.5px/1.4 -apple-system,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,0.3);";
    badge.textContent = "⚠️ Oturum açma ekranı algılandı — Sniper durduruldu. Giriş yapın, form açılınca otomatik dolacaktır.";
    document.body.appendChild(badge);
  }

  function removeLoginWarningBadge() {
    const badge = document.getElementById("ielts-login-warn-badge");
    if (badge) badge.remove();
  }

  function isIdpNoSessionPage() {
    const text = normLower(document.body ? document.body.innerText : "");
    return (
      text.includes("couldn't find any matching test sessions") ||
      text.includes("couldn’t find any matching test sessions") ||
      text.includes("no matching test sessions")
    );
  }

  const MONTH_TOKEN_MAP = [
    [/\b(ocak|january|jan)\b/g, "m01"],
    [/\b(şubat|subat|february|feb)\b/g, "m02"],
    [/\b(mart|march|mar)\b/g, "m03"],
    [/\b(nisan|april|apr)\b/g, "m04"],
    [/\b(mayıs|mayis|may)\b/g, "m05"],
    [/\b(haziran|june|jun)\b/g, "m06"],
    [/\b(temmuz|july|jul)\b/g, "m07"],
    [/\b(ağustos|agustos|august|aug)\b/g, "m08"],
    [/\b(eylül|eylul|september|sep|sept)\b/g, "m09"],
    [/\b(ekim|october|oct)\b/g, "m10"],
    [/\b(kasım|kasim|november|nov)\b/g, "m11"],
    [/\b(aralık|aralik|december|dec)\b/g, "m12"]
  ];

  function canonicalizeDateText(str) {
    let s = normLower(str)
      .replace(/(^|\s)(\d{1,2})(st|nd|rd|th)\b/g, "$1$2")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

    for (const [re, token] of MONTH_TOKEN_MAP) {
      s = s.replace(re, token);
    }

    // Also handle Turkish non-ASCII initials where \b didn't split before ş/a/e/k
    s = s
      .replace(/(?:^|\s)şubat(?=\s|$)/g, " m02")
      .replace(/(?:^|\s)ağustos(?=\s|$)/g, " m08")
      .replace(/(?:^|\s)eylül(?=\s|$)/g, " m09")
      .replace(/(?:^|\s)kasım(?=\s|$)/g, " m11")
      .replace(/(?:^|\s)aralık(?=\s|$)/g, " m12")
      .trim();

    // Normalize "m01 2" (January 2) -> "2 m01" so word order doesn't matter
    s = s.replace(/\b(m\d{2})\s+(\d{1,2})\b/g, "$2 $1");
    return s;
  }

  function extractTimeCandidates24(text) {
    const t = normLower(text);
    const ampmMatch = t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/);
    if (ampmMatch) {
      let h = Number(ampmMatch[1]);
      const m = ampmMatch[2] || "00";
      const period = ampmMatch[3];
      if (period === "pm" && h < 12) h += 12;
      if (period === "am" && h === 12) h = 0;
      return [`${String(h).padStart(2, "0")}:${m}`];
    }

    const hmMatch = t.match(/\b(\d{1,2})[:.](\d{2})\b/);
    if (hmMatch) {
      const h = Number(hmMatch[1]);
      const m = hmMatch[2];
      const padH = String(h).padStart(2, "0");
      const candidates = [`${padH}:${m}`];
      // For IELTS slots written without AM/PM (e.g. "1.00" or "5.00"), 1..6 also means 13..18
      if (h >= 1 && h <= 6) {
        candidates.push(`${String(h + 12).padStart(2, "0")}:${m}`);
      }
      return candidates;
    }
    return [];
  }

  function matchesTimeBucket(text, preferredTime) {
    if (!preferredTime || preferredTime === "any") return true;
    const candidates = extractTimeCandidates24(text);
    if (candidates.length === 0) return false;

    if (preferredTime === "morning" || preferredTime === "afternoon" || preferredTime === "evening") {
      return candidates.some((c) => {
        const mins = timeToMinutes(c);
        if (mins === null) return false;
        if (preferredTime === "morning") return mins < 12 * 60;
        if (preferredTime === "afternoon") return mins >= 12 * 60 && mins < 16 * 60;
        return mins >= 16 * 60;
      });
    }

    const target24 = extractTimeCandidates24(preferredTime)[0] || preferredTime;
    return candidates.includes(target24);
  }

  function getBilkentSessionLinks(preferredTime, targetDate) {
    const contentRoot =
      document.querySelector(".entry-content, main, article") || document.body;
    if (!contentRoot) return [];

    const dateFilters = (targetDate || "")
      .split(",")
      .map((s) => canonicalizeDateText(s))
      .filter(Boolean);

    const monthPattern =
      /(?:^|\s)(ocak|şubat|subat|mart|nisan|mayıs|mayis|haziran|temmuz|ağustos|agustos|eylül|eylul|ekim|kasım|kasim|aralık|aralik|january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)(?:\s|$)/i;

    let currentHeading = "";
    let currentHeadingCanon = "";
    const matchedLinks = [];

    const nodes = contentRoot.querySelectorAll("h1, h2, h3, h4, h5, p, div, li, strong, a");
    for (const node of nodes) {
      if (node.tagName === "A") {
        if (!isVisible(node) || !node.href) continue;
        if (node.closest("nav, aside, .sidebar, .breadcrumb, header, footer")) continue;

        const t = normLower(node.textContent);
        const hasSessionTime = extractTimeCandidates24(t).length > 0;
        const isRegLink =
          t.includes("kayıt için") ||
          t.includes("kayit icin") ||
          hasSessionTime;
        if (!isRegLink) continue;

        if (dateFilters.length > 0) {
          const dateOk = dateFilters.some(
            (f) => currentHeadingCanon.includes(f) || currentHeading.includes(f)
          );
          if (!dateOk) continue;
        }
        matchedLinks.push(node);
      } else if (!node.querySelector("a")) {
        const txt = normLower(node.textContent).replace(/\s+/g, " ").trim();
        if (txt.length > 0 && txt.length < 50 && monthPattern.test(txt)) {
          currentHeading = txt;
          currentHeadingCanon = canonicalizeDateText(txt);
        }
      }
    }

    if (preferredTime && preferredTime !== "any") {
      const timeFiltered = matchedLinks.filter((a) =>
        matchesTimeBucket(a.textContent, preferredTime)
      );
      if (timeFiltered.length > 0) return timeFiltered;
    }

    return matchedLinks;
  }

  function handleBilkentPage(settings) {
    if (!isBilkentPage()) return false;
    if (bilkentNavigated) return true;

    const links = getBilkentSessionLinks(settings.preferredTime, settings.targetDate);
    if (links.length === 0) {
      if (settings.sniperMode && !sniperStopped) {
        if (waitForScheduledSniper(settings)) return true;
        if (sniperTimerId === null) {
          sniperTimerId = setTimeout(() => {
            sniperTimerId = null;
            if (!sniperStopped && currentSettings && currentSettings.autoFillEnabled && currentSettings.sniperMode) {
              window.location.reload();
            }
          }, getSniperReloadMs(settings));
        }
      }
      return true;
    }

    if (!settings.sniperMode) return false;

    bilkentNavigated = true;
    const strategy = settings.sessionStrategy || "near_end";
    let defaultIdx = 0;
    if (settings.bilkentNextIndex === undefined && links.length >= 2) {
      if (strategy === "near_end") {
        defaultIdx = Math.min(links.length - 1, Math.ceil((links.length - 1) * 0.8));
      } else if (strategy === "last") {
        defaultIdx = links.length - 1;
      } else if (strategy === "skip_first") {
        defaultIdx = 1;
      }
    }
    const idx =
      Number(settings.bilkentNextIndex !== undefined ? settings.bilkentNextIndex : defaultIdx) %
      links.length;
    const targetLink = links[idx];

    const nextIdx =
      strategy === "near_end" || strategy === "last"
        ? (idx - 1 + links.length) % links.length
        : (idx + 1) % links.length;

    chrome.storage.local.set(
      {
        lastBilkentUrl: window.location.href,
        bilkentNextIndex: nextIdx
      },
      () => {
        window.location.href = targetLink.href;
      }
    );
    return true;
  }

  function handleIdpNoSession(settings) {
    if (!isIdpPage() || !isIdpNoSessionPage()) return false;

    if (settings.sniperMode && sniperTimerId === null) {
      sniperTimerId = setTimeout(() => {
        sniperTimerId = null;
        if (currentSettings && currentSettings.autoFillEnabled && currentSettings.sniperMode) {
          const backUrl = settings.lastBilkentUrl || BILKENT_FALLBACK_URL;
          window.location.href = backUrl;
        }
      }, getSniperReloadMs(settings));
    }
    return true;
  }

  function setNativeValue(el, value) {
    runInternal(() => {
      const proto =
        el.tagName === "SELECT"
          ? window.HTMLSelectElement.prototype
          : el.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;

      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor && typeof descriptor.set === "function") {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }

      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    });
  }

  function setNativeChecked(el, checked = true) {
    runInternal(() => {
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "checked");
      if (descriptor && typeof descriptor.set === "function") {
        descriptor.set.call(el, checked);
      } else {
        el.checked = checked;
      }

      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      if (el.checked !== checked) {
        if (descriptor && typeof descriptor.set === "function") {
          descriptor.set.call(el, checked);
        } else {
          el.checked = checked;
        }
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }

  function markFilled(el) {
    autoFilledElements.add(el);
    unmatchedMarkedElements.delete(el);
    runInternal(() => {
      if (el.style.backgroundColor !== "rgb(212, 237, 218)") {
        el.style.setProperty("background-color", FILLED_BG, "important");
      }
      if (el.style.border) {
        el.style.removeProperty("border");
      }
    });
  }

  function markUnmatched(el) {
    if (el.type === "radio" || el.type === "checkbox") return;
    if (unmatchedMarkedElements.has(el)) return;
    if ((el.value || "").trim() === "") {
      unmatchedMarkedElements.add(el);
      runInternal(() => {
        el.style.setProperty("border", UNMATCHED_BORDER, "important");
      });
    }
  }

  function getElementContext(el) {
    const parts = [];
    const attrs = [
      "name",
      "id",
      "placeholder",
      "aria-label",
      "title",
      "autocomplete",
      "data-label",
      "data-name",
      "data-placeholder"
    ];
    for (const attr of attrs) {
      const val = el.getAttribute(attr);
      if (val) parts.push(val);
    }

    const root = typeof el.getRootNode === "function" ? el.getRootNode() : document;
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      for (const refId of labelledBy.split(/\s+/)) {
        if (!refId) continue;
        const refEl =
          (root && typeof root.getElementById === "function" && root.getElementById(refId)) ||
          document.getElementById(refId);
        if (refEl) parts.push(refEl.textContent);
      }
    }

    if (el.id) {
      const explicitLabel =
        (root && typeof root.querySelector === "function" && root.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
        document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicitLabel) parts.push(explicitLabel.textContent);
    }

    const parentLabel = el.closest("label");
    if (parentLabel) parts.push(parentLabel.textContent);

    if (el.previousElementSibling && el.previousElementSibling.textContent.length < 120) {
      parts.push(el.previousElementSibling.textContent);
    }

    const container = el.closest(
      ".form-group, .field, .form-field, .input-group, .mat-form-field, .ant-form-item, [role='listitem'], fieldset, tr, li, div, p, td, th"
    );
    if (container && container.textContent.length < 450) {
      parts.push(container.textContent);
    }

    const parentFieldset = el.closest("fieldset, section, [class*='section']");
    if (parentFieldset) {
      const heading = parentFieldset.querySelector(":scope > legend, :scope > h1, :scope > h2, :scope > h3, :scope > h4");
      if (heading && heading.textContent.length < 120) {
        parts.push(heading.textContent);
      }
    }

    return normLower(parts.join(" ")).replace(/\s+/g, " ").trim();
  }

  function getRadioOptionText(el) {
    const parts = [];
    if (el.value) parts.push(el.value);
    const root = typeof el.getRootNode === "function" ? el.getRootNode() : document;
    if (el.id) {
      const explicitLabel =
        (root && typeof root.querySelector === "function" && root.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
        document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicitLabel) parts.push(explicitLabel.textContent);
    }
    const parentLabel = el.closest("label");
    if (parentLabel) parts.push(parentLabel.textContent);
    const aria = el.getAttribute("aria-label");
    if (aria) parts.push(aria);
    return normLower(parts.join(" ")).replace(/\s+/g, " ").trim();
  }

  function hasAgeGateText() {
    const bodyText = normLower(document.body ? document.body.innerText : "");
    return /\b(18|yaş|age|reşit|older)\b/.test(bodyText) ||
      bodyText.includes("yaş") ||
      bodyText.includes("reşit");
  }

  function tryPassAgeGate() {
    if (!hasAgeGateText()) return false;

    let acted = false;

    // 1. Checkboxes (<input type="checkbox"> or [role="checkbox"]) for +18 confirmation
    const checkboxes = queryAllDeep('input[type="checkbox"], [role="checkbox"]').filter(isVisible);
    for (const cb of checkboxes) {
      if (clickedAgeElements.has(cb) || userEditedElements.has(cb)) continue;
      const isChecked = cb.tagName === "INPUT" ? cb.checked : cb.getAttribute("aria-checked") === "true";
      if (isChecked) continue;

      const ctx = getElementContext(cb);
      const isAgeCheckbox = /\b(18|yaş|age|reşit|older)\b/.test(ctx) || ctx.includes("yaş") || ctx.includes("reşit");
      const isMarketing = /(kampanya|reklam|newsletter|marketing|tanıtım|duyuru|ticari)/.test(ctx);
      if (!isAgeCheckbox || isMarketing) continue;

      clickedAgeElements.add(cb);
      if (cb.tagName === "INPUT") {
        setNativeChecked(cb, true);
      } else {
        cb.click();
      }
      markFilled(cb);
      acted = true;
    }

    // 2. Radio buttons (<input type="radio"> or [role="radio"]) asking +18
    const radios = queryAllDeep('input[type="radio"], [role="radio"]').filter(isVisible);
    for (const r of radios) {
      if (clickedAgeElements.has(r) || userEditedElements.has(r)) continue;
      const ctx = getElementContext(r);
      const isAgeQuestion = /\b(18|yaş|age|reşit|older)\b/.test(ctx) || ctx.includes("yaş") || ctx.includes("reşit");
      if (!isAgeQuestion) continue;

      const optText = normLower(
        r.tagName === "INPUT"
          ? getRadioOptionText(r)
          : r.getAttribute("aria-label") || r.textContent || ""
      ).trim();

      if (/^(evet|yes|onaylıyorum|i am 18|i confirm|over 18|18\+|18 yaşından büyüğüm)/.test(optText) || optText.includes("18 yaşından büyüğüm") || optText.includes("18 or older") || optText.includes("over 18")) {
        clickedAgeElements.add(r);
        if (r.tagName === "INPUT") {
          if (!r.checked) setNativeChecked(r, true);
        } else {
          r.click();
        }
        markFilled(r);
        acted = true;
      }
    }

    // 3. <select> dropdowns asking +18
    const selects = queryAllDeep("select").filter(isVisible);
    for (const sel of selects) {
      if (clickedAgeElements.has(sel) || userEditedElements.has(sel)) continue;
      const ctx = getElementContext(sel);
      if (/(doğum|dogum|birth|dob)/.test(ctx)) continue;
      const isAgeSelect = /\b(18|yaş|age|reşit|older)\b/.test(ctx) || ctx.includes("yaş") || ctx.includes("reşit");
      if (!isAgeSelect) continue;

      const opt = Array.from(sel.options).find((o) => {
        const t = normLower(`${o.text} ${o.value}`).trim();
        return t === "evet" || t === "yes" || t.includes("18 yaşından büyüğüm") || t.includes("18 or older") || t.includes("onaylıyorum");
      });
      if (opt) {
        clickedAgeElements.add(sel);
        setNativeValue(sel, opt.value);
        markFilled(sel);
        acted = true;
      }
    }

    // 4. Modal / popup / inline buttons and links
    const candidates = queryAllDeep(
      'button, a, [role="button"], input[type="button"], input[type="submit"], label'
    );

    const confirmPatterns = [
      "18 yaşından büyüğüm",
      "i am 18 or older",
      "18 years or older",
      "18 years of age or older",
      "i am over 18",
      "over 18",
      "at least 18",
      "above 18",
      "i confirm",
      "yes, i am",
      "onaylıyorum",
      "evet",
      "yes"
    ];

    for (const el of candidates) {
      if (!isVisible(el) || clickedAgeElements.has(el)) continue;
      if (el.tagName === "LABEL" && (el.control || el.querySelector("input"))) continue;

      const text = normLower(el.textContent || el.value || el.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim();

      if (!text || text.length > 60) continue;

      const matched = confirmPatterns.some((p) => text === p || text.includes(p));
      if (!matched) continue;

      if (/gönder|submit|kayıt ol|register/.test(text)) continue;

      clickedAgeElements.add(el);
      runInternal(() => el.click());
      acted = true;
    }

    return acted;
  }

  function stopSniper() {
    sniperStopped = true;
    removeSniperWaitBadge();
    if (sniperTimerId !== null) {
      clearTimeout(sniperTimerId);
      sniperTimerId = null;
    }
    if (sniperWaitTimerId !== null) {
      clearTimeout(sniperWaitTimerId);
      sniperWaitTimerId = null;
    }
    if (window !== window.top) {
      try {
        window.top.postMessage({ type: "IELTS_SNIPER_FOUND" }, "*");
      } catch (_) {}
    }
  }

  function isSniperAllowedHost() {
    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();
    if (host.includes("prep.bilkent.edu.tr")) return true;
    if (host === "localhost" || host === "127.0.0.1") {
      return path.includes("test-ielts-form.html") || path.includes("test-bilkent-sim.html");
    }
    return false;
  }

  function handleSniper(settings) {
    if (!settings.sniperMode || sniperStopped) return;
    if (!isSniperAllowedHost()) return;
    if (isBilkentPage() || isIdpNoSessionPage()) return;

    const formElements = queryAllDeep("input, select, textarea").filter(isFillableElement);

    if (formElements.length > 0 || tryPassAgeGate()) {
      stopSniper();
      return;
    }

    if (waitForScheduledSniper(settings)) return;

    if (window === window.top && sniperTimerId === null) {
      sniperTimerId = setTimeout(() => {
        sniperTimerId = null;
        if (!sniperStopped && currentSettings && currentSettings.autoFillEnabled && currentSettings.sniperMode) {
          window.location.reload();
        }
      }, getSniperReloadMs(settings));
    }
  }

  function detectGenderValue(text) {
    const t = normLower(text).trim();
    if (/\bfemale\b/.test(t) || t.includes("kadın") || t.includes("kadin") || t === "k" || t === "f") {
      return "female";
    }
    if (/\bmale\b/.test(t) || t.includes("erkek") || t === "e" || t === "m") {
      return "male";
    }
    return null;
  }

  function matchGenderOption(text, targetGender) {
    return detectGenderValue(text) === targetGender;
  }

  function matchEnglishYearsOption(optionText, yearsNum) {
    const t = normLower(optionText).trim();
    if (!t || Number.isNaN(yearsNum)) return false;

    const rangeMatch = t.match(/(\d+)\s*(?:[-–]|to)\s*(\d+)/);
    if (rangeMatch) {
      const min = Number(rangeMatch[1]);
      const max = Number(rangeMatch[2]);
      return yearsNum >= min && yearsNum <= max;
    }

    const plusMatch = t.match(/(\d+)\s*(?:\+|years?\s+or\s+more|yıldan\s+fazla|ve\s+üzeri|or\s+more|more|over)|(?:more\s+than|over)\s*(\d+)/);
    if (plusMatch) {
      return yearsNum >= Number(plusMatch[1] || plusMatch[2]);
    }

    const lessMatch = t.match(/(?:less\s+than|under|<|az)\s*(\d+)|(\d+)\s*(?:yıldan\s+az|dan\s+az|den\s+az)/);
    if (lessMatch) {
      const limit = Number(lessMatch[1] || lessMatch[2]);
      return yearsNum < limit;
    }

    const exactMatch = t.match(/\b(\d+)\b/);
    if (exactMatch) {
      return yearsNum === Number(exactMatch[1]);
    }

    return false;
  }

  function matchCountryCodeText(text, countryCode) {
    const code = (countryCode || "+90").trim();
    const digits = code.replace(/\D/g, "");
    const t = normLower(text).trim();
    if (!t) return false;
    if (t.includes(code)) return true;
    if (digits && new RegExp(`(^|\\D)${digits}(\\D|$)`).test(t)) return true;
    if (code === "+90" && (t.includes("türkiye") || t.includes("turkiye") || t.includes("turkey"))) {
      return true;
    }
    return false;
  }

  function isCountryCodeSelect(el, ctx) {
    if (/(ülke\s*kodu|ulke\s*kodu|country\s*code|dial\s*code|dialling\s*code|dialing\s*code|phone\s*code|calling\s*code|intl\s*code|international\s*code|isd|alan\s*kodu|prefix)/.test(ctx)) {
      return true;
    }
    const opts = Array.from(el.options || []);
    return opts.some((o) => /\+90|\+44|\+49/.test(o.text) || /\+90|\+44|\+49/.test(o.value));
  }

  function isExpiryDateContext(ctx) {
    return /(expir|valid\s*until|valid\s*thru|son\s*geçerlilik|son\s*gecerlilik|geçerlilik\s*tarihi|gecerlilik\s*tarihi|bitiş\s*tarihi|bitis\s*tarihi)/.test(
      ctx
    );
  }

  function isNationalityContext(ctx) {
    return (
      /(\bnationality\b|\bnation\b|\bcitizenship\b|country\s*of\s*nationality|country\s*of\s*residence|country\s*of\s*birth|\bcountry\b|\buyruk\b|uyruğu|uyrugu|vatandaşlık|vatandaslik|\bülke\b|\bulke\b)/.test(
        ctx
      ) && !/(code|dial|phone|tel|prefix|isd|national\s*id|first\s*name|last\s*name|given\s*name|family\s*name|surname)/.test(ctx)
    );
  }

  function matchNationalityOption(text, nationality) {
    const t = normLower(text).trim();
    if (!t) return false;
    const target = normLower(nationality || "Turkey").trim();
    if (target === "turkey") {
      return (
        t === "tr" ||
        t === "tur" ||
        t.includes("turkey") ||
        t.includes("türkiye") ||
        t.includes("turkiye")
      );
    }
    if (target === "azerbaijan") {
      return t === "az" || t === "aze" || t.includes("azerbaijan") || t.includes("azerbaycan");
    }
    if (target === "cyprus") {
      return (
        t.includes("cyprus") ||
        t.includes("kıbrıs") ||
        t.includes("kibris") ||
        t.includes("kktc") ||
        t.includes("trnc")
      );
    }
    return t.includes(target);
  }

  function isIdTypeContext(ctx) {
    return /(document\s*type|id\s*type|identification\s*type|identity\s*type|identification\s*document|belge\s*türü|belge\s*turu|kimlik\s*türü|kimlik\s*turu|passport\s*or\s*national)/.test(
      ctx
    );
  }

  function matchIdTypeOption(text, idType) {
    const t = normLower(text).trim();
    if (!t) return false;
    if (idType === "passport") {
      return (t.includes("passport") || t.includes("pasaport")) && !t.includes("national");
    }
    return (
      t.includes("national id") ||
      t.includes("national identity") ||
      t.includes("identity card") ||
      t.includes("id card") ||
      t.includes("kimlik") ||
      t.includes("nüfus") ||
      t.includes("nufus")
    );
  }

  function fillSelectElement(el, ctx, settings) {
    const options = Array.from(el.options);
    if (options.length === 0) return false;

    if (isCountryCodeSelect(el, ctx)) {
      const code = settings.countryCode || "+90";
      const opt = options.find((o) => matchCountryCodeText(`${o.text} ${o.value}`, code));
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (isIdTypeContext(ctx) || options.some((o) => /national\s*id|identity\s*card/i.test(o.text))) {
      const opt = options.find((o) =>
        matchIdTypeOption(`${o.text} ${o.value}`, settings.idType || "national_id")
      );
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (isNationalityContext(ctx)) {
      const opt = options.find((o) =>
        matchNationalityOption(`${o.text} ${o.value}`, settings.nationality || "Turkey")
      );
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (/\b(cinsiyet|gender|sex)\b/.test(ctx)) {
      const opt = options.find((o) => matchGenderOption(`${o.text} ${o.value}`, settings.gender));
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    const isExpiry = isExpiryDateContext(ctx);
    const targetDay = isExpiry ? settings.idExpiryDay : settings.birthDay;
    const targetMonth = isExpiry ? settings.idExpiryMonth : settings.birthMonth;
    const targetYear = isExpiry ? settings.idExpiryYear : settings.birthYear;

    if (/\b(gün|gun|day)\b/.test(ctx) && targetDay) {
      const dayNum = String(Number(targetDay));
      const dayPad = targetDay.padStart(2, "0");
      const opt = options.find((o) => {
        const val = normLower(o.value).replace(/(st|nd|rd|th)\b/g, "").trim();
        const txt = normLower(o.text).replace(/(st|nd|rd|th)\b/g, "").trim();
        return val === dayPad || val === dayNum || txt === dayPad || txt === dayNum;
      });
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (/\b(ay|month)\b/.test(ctx) && targetMonth) {
      const monthNum = String(Number(targetMonth));
      const monthPad = targetMonth.padStart(2, "0");
      const monthNames = {
        "01": ["ocak", "january", "jan"],
        "02": ["şubat", "subat", "february", "feb"],
        "03": ["mart", "march", "mar"],
        "04": ["nisan", "april", "apr"],
        "05": ["mayıs", "mayis", "may"],
        "06": ["haziran", "june", "jun"],
        "07": ["temmuz", "july", "jul"],
        "08": ["ağustos", "agustos", "august", "aug"],
        "09": ["eylül", "eylul", "september", "sep"],
        "10": ["ekim", "october", "oct"],
        "11": ["kasım", "kasim", "november", "nov"],
        "12": ["aralık", "aralik", "december", "dec"]
      }[monthPad] || [];

      const opt = options.find((o) => {
        const val = normLower(o.value).trim();
        const txt = normLower(o.text).trim();
        return (
          val === monthPad ||
          val === monthNum ||
          txt === monthPad ||
          txt === monthNum ||
          monthNames.some((mn) => txt.includes(mn) || val.includes(mn))
        );
      });
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (/\b(yıl|yil|year)\b/.test(ctx) && !/(ingilizce|english|öğrenim|duration|süre)/.test(ctx) && targetYear) {
      const opt = options.find(
        (o) => o.value.trim() === targetYear || o.text.trim() === targetYear
      );
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (/(ingilizce|english|süre|sure|duration|years|yıl|yil)/.test(ctx) && settings.englishYears !== "") {
      const yearsNum = Number(settings.englishYears);
      const opt = options.find((o) => matchEnglishYearsOption(o.text, yearsNum));
      if (opt) {
        setNativeValue(el, opt.value);
        return true;
      }
    }

    if (
      isBookingContextPage() &&
      /(speaking|session|slot|time|saat|seans|oturum)/.test(ctx) &&
      !/(centre|center|merkez|city|şehir|sehir|country|ülke|ulke|nationality|uyruk|birth|doğum|dogum)/.test(ctx)
    ) {
      const validOpts = options.filter((o) => {
        if (o.disabled || !o.value) return false;
        const t = normLower(o.text).trim();
        return t && !/^(select|choose|seç|sec|seçiniz|seciniz|please|--)/.test(t) && !/(full|sold\s*out|unavailable|dolu)/.test(t);
      });
      if (validOpts.length > 0) {
        const chosen = pickBestTimeOption(validOpts, (o) => o.text, settings.preferredTime, settings.sessionStrategy);
        setNativeValue(el, chosen.value);
        return true;
      }
    }

    return false;
  }

  function timeToMinutes(hhmm) {
    const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function pickByStrategy(pool, sessionStrategy = "near_end") {
    if (!pool || pool.length === 0) return null;
    if (sessionStrategy === "near_end") {
      return pool[Math.min(pool.length - 1, Math.ceil((pool.length - 1) * 0.8))];
    }
    if (sessionStrategy === "last") return pool[pool.length - 1];
    if (sessionStrategy === "skip_first" && pool.length >= 2) return pool[1];
    return pool[0];
  }

  function pickBestTimeOption(items, getText, preferredTime, sessionStrategy = "near_end") {
    if (!items || items.length === 0) return null;

    const available = items.filter(
      (item) => !/(unavailable|sold\s*out|full|dolu|no\s*seats|0\s*seats|closed|kapalı|kapali)/.test(normLower(getText(item)))
    );
    const basePool = available.length > 0 ? available : items;

    if (!preferredTime || preferredTime === "any") {
      return pickByStrategy(basePool, sessionStrategy);
    }

    if (preferredTime === "morning" || preferredTime === "afternoon" || preferredTime === "evening") {
      const bucketed = basePool.filter((item) => matchesTimeBucket(getText(item), preferredTime));
      if (bucketed.length > 0) {
        return pickByStrategy(bucketed, sessionStrategy);
      }
      return pickByStrategy(basePool, sessionStrategy);
    }

    const target24 = extractTimeCandidates24(preferredTime)[0] || preferredTime;
    const exact = basePool.find((item) => extractTimeCandidates24(getText(item)).includes(target24));
    if (exact) return exact;

    const pool =
      (sessionStrategy === "skip_first" || sessionStrategy === "near_end") && basePool.length >= 2
        ? basePool.slice(1)
        : basePool;

    const targetMins = timeToMinutes(target24);
    if (targetMins === null) {
      return pickByStrategy(pool, sessionStrategy);
    }

    let bestItem = pool[0];
    let bestDiff = Infinity;
    for (const item of pool) {
      const candidates = extractTimeCandidates24(getText(item));
      for (const c of candidates) {
        const mins = timeToMinutes(c);
        if (mins === null) continue;
        const diff = Math.abs(mins - targetMins);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestItem = item;
        }
      }
    }
    return bestItem;
  }

  function matchCustomDropdownOption(optText, ctx, settings) {
    const t = normLower(optText).trim();
    if (!t) return false;

    if (/(ülke\s*kodu|ulke\s*kodu|country\s*code|dial\s*code|dialling\s*code|dialing\s*code|phone\s*code|calling\s*code|intl\s*code|international\s*code|isd|alan\s*kodu|prefix)/.test(ctx)) {
      return matchCountryCodeText(t, settings.countryCode || "+90");
    }
    if (isIdTypeContext(ctx)) {
      return matchIdTypeOption(t, settings.idType || "national_id");
    }
    if (isNationalityContext(ctx)) {
      return matchNationalityOption(t, settings.nationality || "Turkey");
    }
    if (/\b(cinsiyet|gender|sex)\b/.test(ctx)) {
      return matchGenderOption(t, settings.gender);
    }
    const isExpiry = isExpiryDateContext(ctx);
    const targetDay = isExpiry ? settings.idExpiryDay : settings.birthDay;
    const targetMonth = isExpiry ? settings.idExpiryMonth : settings.birthMonth;
    const targetYear = isExpiry ? settings.idExpiryYear : settings.birthYear;

    if (/\b(gün|gun|day)\b/.test(ctx) && targetDay) {
      const cleanT = t.replace(/(st|nd|rd|th)\b/g, "").trim();
      return cleanT === targetDay.padStart(2, "0") || cleanT === String(Number(targetDay));
    }
    if (/\b(ay|month)\b/.test(ctx) && targetMonth) {
      const monthPad = targetMonth.padStart(2, "0");
      const monthNum = String(Number(targetMonth));
      const monthNames = {
        "01": ["ocak", "january", "jan"],
        "02": ["şubat", "subat", "february", "feb"],
        "03": ["mart", "march", "mar"],
        "04": ["nisan", "april", "apr"],
        "05": ["mayıs", "mayis", "may"],
        "06": ["haziran", "june", "jun"],
        "07": ["temmuz", "july", "jul"],
        "08": ["ağustos", "agustos", "august", "aug"],
        "09": ["eylül", "eylul", "september", "sep"],
        "10": ["ekim", "october", "oct"],
        "11": ["kasım", "kasim", "november", "nov"],
        "12": ["aralık", "aralik", "december", "dec"]
      }[monthPad] || [];
      return t === monthPad || t === monthNum || monthNames.some((mn) => t.includes(mn));
    }
    if (/\b(yıl|yil|year)\b/.test(ctx) && !/(ingilizce|english|öğrenim|duration|süre)/.test(ctx) && targetYear) {
      return t === targetYear;
    }
    if (/(ingilizce|english|süre|sure|duration|years|yıl|yil)/.test(ctx) && settings.englishYears !== "") {
      return matchEnglishYearsOption(t, Number(settings.englishYears));
    }
    return false;
  }

  function fillCustomCombobox(el, ctx, settings) {
    const isKnownDropdown =
      /\b(cinsiyet|gender|sex|gün|gun|day|ay|month|yıl|yil|year)\b/.test(ctx) ||
      isIdTypeContext(ctx) ||
      isNationalityContext(ctx) ||
      /(ingilizce|english|süre|sure|duration|ülke\s*kodu|ulke\s*kodu|country\s*code|dial\s*code|dialling\s*code|dialing\s*code|phone\s*code|calling\s*code|intl\s*code|isd)/.test(ctx);
    if (!isKnownDropdown) return false;

    autoFilledElements.add(el);
    comboboxQueue = comboboxQueue.then(
      () =>
        new Promise((resolve) => {
          if (!isVisible(el)) {
            resolve();
            return;
          }
          runInternal(() => el.click());
          setTimeout(() => {
            const options = queryAllDeep(
              '[role="option"], [role="listbox"] li, .MuiMenuItem-root, .ant-select-item-option, .select2-results__option, .dropdown-item, [data-value]'
            ).filter(isVisible);

            const match = options.find((opt) =>
              matchCustomDropdownOption(opt.textContent || opt.getAttribute("aria-label") || "", ctx, settings)
            );
            if (match) {
              runInternal(() => match.click());
              markFilled(el);
            }
            setTimeout(resolve, 60);
          }, 80);
        })
    );
    return true;
  }

  function fillButtonChoiceGroups(settings) {
    const buttons = queryAllDeep('button, [role="button"]').filter(isVisible);
    for (const btn of buttons) {
      if (autoFilledElements.has(btn) || userEditedElements.has(btn)) continue;
      const txt = normLower(btn.textContent || btn.getAttribute("aria-label") || "").trim();
      if (!txt || txt.length > 25) continue;

      const container = btn.closest("div, fieldset, [role='group'], [role='listitem']");
      if (!container || container.textContent.length > 250) continue;
      const containerCtx = normLower(container.textContent);

      if (/(cinsiyet|gender|sex)/.test(containerCtx) && matchGenderOption(txt, settings.gender)) {
        const groupKey = `btn-gender-${containerCtx.slice(0, 40)}`;
        if (handledRadioGroups.has(groupKey)) continue;
        handledRadioGroups.add(groupKey);
        autoFilledElements.add(btn);
        runInternal(() => btn.click());
        markFilled(btn);
      }
    }
  }

  function fillAriaRadios(settings) {
    const ariaRadios = queryAllDeep('[role="radio"]').filter(isVisible);
    for (const el of ariaRadios) {
      if (autoFilledElements.has(el) || userEditedElements.has(el)) continue;

      const group = el.closest('[role="radiogroup"]');
      const groupParts = [];
      if (group) {
        if (group.getAttribute("aria-label")) groupParts.push(group.getAttribute("aria-label"));
        const gLbl = group.getAttribute("aria-labelledby");
        if (gLbl) {
          for (const id of gLbl.split(/\s+/)) {
            const ref = document.getElementById(id);
            if (ref) groupParts.push(ref.textContent);
          }
        }
        groupParts.push(group.textContent);
      } else {
        groupParts.push(getElementContext(el));
      }
      const groupCtx = normLower(groupParts.join(" "));
      const optionText = normLower(
        el.getAttribute("aria-label") ||
        el.getAttribute("data-value") ||
        el.textContent ||
        ""
      ).trim();

      const groupKey = group || groupCtx.slice(0, 60);
      if (handledRadioGroups.has(groupKey)) continue;

      if (/(cinsiyet|gender|sex)/.test(groupCtx) && matchGenderOption(optionText, settings.gender)) {
        handledRadioGroups.add(groupKey);
        autoFilledElements.add(el);
        runInternal(() => el.click());
        markFilled(el);
      } else if (
        (isIdTypeContext(groupCtx) || /national\s*id|identity\s*card|passport/.test(groupCtx)) &&
        matchIdTypeOption(optionText, settings.idType || "national_id")
      ) {
        handledRadioGroups.add(groupKey);
        autoFilledElements.add(el);
        runInternal(() => el.click());
        markFilled(el);
      } else if (
        /(ingilizce|english|süre|sure|duration|years|yıl|yil)/.test(groupCtx) &&
        settings.englishYears !== "" &&
        matchEnglishYearsOption(optionText, Number(settings.englishYears))
      ) {
        handledRadioGroups.add(groupKey);
        autoFilledElements.add(el);
        runInternal(() => el.click());
        markFilled(el);
      }
    }
  }

  function fillIdpSessionRadio(settings) {
    if (!isBookingContextPage()) return;
    const radios = queryAllDeep('input[type="radio"], [role="radio"]').filter(isVisible);
    const groups = new Map();

    for (const r of radios) {
      if (autoFilledElements.has(r) || userEditedElements.has(r)) continue;
      const ctx = getElementContext(r);
      if (/(cinsiyet|gender|sex|ingilizce|english|süre|sure|duration|18|yaş|age|reşit|older)/.test(ctx)) {
        continue;
      }

      const groupNode = r.closest('[role="radiogroup"], fieldset, [class*="session"], [class*="slot"], [class*="speaking"]');
      const groupKey = r.name || groupNode || "idp-default-radio";
      if (handledRadioGroups.has(groupKey)) continue;

      const optText = r.tagName === "INPUT" ? getRadioOptionText(r) : normLower(r.getAttribute("aria-label") || r.textContent || "");
      if (/(unavailable|sold\s*out|full|dolu)/.test(optText)) continue;

      const times = extractTimeCandidates24(optText);
      const isSessionGroup = times.length > 0 || /(speaking|session|slot|time|saat|seans|oturum|listening|reading|writing|module)/.test(ctx);
      if (!isSessionGroup) continue;

      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push({ el: r, text: optText });
    }

    for (const [groupKey, items] of groups.entries()) {
      if (items.length === 0) continue;
      if (items.some((i) => (i.el.tagName === "INPUT" ? i.el.checked : i.el.getAttribute("aria-checked") === "true"))) {
        handledRadioGroups.add(groupKey);
        continue;
      }

      const chosen = pickBestTimeOption(items, (i) => i.text, settings.preferredTime, settings.sessionStrategy);
      if (!chosen) continue;

      handledRadioGroups.add(groupKey);
      autoFilledElements.add(chosen.el);
      if (chosen.el.tagName === "INPUT") {
        setNativeChecked(chosen.el, true);
      } else {
        runInternal(() => chosen.el.click());
      }
      markFilled(chosen.el);
    }
  }

  function findTimeSlotGroupContainer(btn, allTimeButtonsSet) {
    const explicit = btn.closest('fieldset, [role="group"], [role="radiogroup"], [role="listbox"]');
    if (explicit) return explicit;

    let cur = btn.parentElement;
    while (cur && cur !== document.body) {
      let count = 0;
      for (const other of allTimeButtonsSet) {
        if (cur.contains(other)) count++;
        if (count >= 2) return cur;
      }
      cur = cur.parentElement;
    }
    return btn.parentElement || document.body;
  }

  function fillIdpTimeSlotButtons(settings) {
    if (!isBookingContextPage()) return;
    const buttons = queryAllDeep('button, [role="button"], [role="option"]').filter(isVisible);
    const allTimeButtons = [];

    for (const btn of buttons) {
      if (btn.closest("header, nav, footer")) continue;
      const text = normLower(btn.textContent || btn.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 45) continue;
      if (/(unavailable|sold\s*out|full|dolu|cancel|back|geri|pay|öde)/.test(text)) continue;

      const times = extractTimeCandidates24(text);
      if (times.length === 0) continue;
      allTimeButtons.push({ el: btn, text });
    }

    if (allTimeButtons.length === 0) return;
    const allTimeSet = new Set(allTimeButtons.map((c) => c.el));
    const slotGroups = new Map();

    for (const item of allTimeButtons) {
      const groupEl = findTimeSlotGroupContainer(item.el, allTimeSet);
      if (handledRadioGroups.has(groupEl)) continue;
      if (!slotGroups.has(groupEl)) slotGroups.set(groupEl, []);
      slotGroups.get(groupEl).push(item);
    }

    for (const [groupEl, items] of slotGroups.entries()) {
      if (items.length === 0) continue;
      const alreadyActive = items.some(
        (i) =>
          autoFilledElements.has(i.el) ||
          userEditedElements.has(i.el) ||
          i.el.getAttribute("aria-pressed") === "true" ||
          i.el.getAttribute("aria-selected") === "true" ||
          i.el.classList.contains("selected") ||
          i.el.classList.contains("active")
      );
      if (alreadyActive) {
        handledRadioGroups.add(groupEl);
        continue;
      }

      const chosen = pickBestTimeOption(items, (i) => i.text, settings.preferredTime, settings.sessionStrategy);
      if (!chosen) continue;

      handledRadioGroups.add(groupEl);
      for (const item of items) autoFilledElements.add(item.el);
      runInternal(() => chosen.el.click());
      markFilled(chosen.el);
    }
  }

  function fillAllFields(settings) {
    fillAriaRadios(settings);
    fillButtonChoiceGroups(settings);
    fillIdpSessionRadio(settings);
    fillIdpTimeSlotButtons(settings);

    const allElements = queryAllDeep(
      'input, select, textarea, [role="textbox"][contenteditable="true"], [role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="true"], .select2-selection, .react-select__control, .ant-select-selector'
    ).filter(isFillableElement);

    if (allElements.length === 0) return;

    const contexts = new Map();
    for (const el of allElements) {
      contexts.set(el, getElementContext(el));
    }

    const hasSeparateLastName = Array.from(contexts.values()).some((ctx) =>
      /(soyad|soyisim|last\s*name|lastname|surname|family\s*name)/.test(ctx)
    );
    const hasCountryCodeField = Array.from(contexts.entries()).some(
      ([node, ctx]) =>
        (node.tagName === "SELECT" && isCountryCodeSelect(node, ctx)) ||
        /(ülke\s*kodu|ulke\s*kodu|country\s*code|dial\s*code|dialling\s*code|dialing\s*code|phone\s*code|calling\s*code|intl\s*code|isd)/.test(ctx)
    );

    for (const el of allElements) {
      if (autoFilledElements.has(el) || userEditedElements.has(el)) continue;

      const ctx = contexts.get(el);
      const type = (el.type || "").toLowerCase();

      if (isCustomDropdownElement(el) && el.tagName !== "INPUT") {
        fillCustomCombobox(el, ctx, settings);
        continue;
      }

      if (type === "radio") {
        const groupKey = el.name || ctx;
        if (handledRadioGroups.has(groupKey)) continue;

        const optionText = getRadioOptionText(el);

        if (/(cinsiyet|gender|sex)/.test(ctx) && matchGenderOption(optionText, settings.gender)) {
          handledRadioGroups.add(groupKey);
          if (!el.checked) setNativeChecked(el, true);
          markFilled(el);
          continue;
        }
        if (
          (isIdTypeContext(ctx) || /national\s*id|identity\s*card/.test(ctx)) &&
          matchIdTypeOption(optionText, settings.idType || "national_id")
        ) {
          handledRadioGroups.add(groupKey);
          if (!el.checked) setNativeChecked(el, true);
          markFilled(el);
          continue;
        }
        if (/(ingilizce|english|süre|sure|duration|years|yıl|yil)/.test(ctx) && settings.englishYears !== "") {
          if (matchEnglishYearsOption(optionText, Number(settings.englishYears))) {
            handledRadioGroups.add(groupKey);
            if (!el.checked) setNativeChecked(el, true);
            markFilled(el);
          }
        }
        continue;
      }

      if (type === "checkbox") continue;

      if (el.tagName === "SELECT") {
        if (fillSelectElement(el, ctx, settings)) {
          markFilled(el);
        } else {
          markUnmatched(el);
        }
        continue;
      }

      let valueToSet = null;

      if (type === "email" || /(mail|eposta|e-posta)/.test(ctx)) {
        valueToSet = settings.email;
      } else if (type === "tel" || /\b(tel|telefon|telephone|phone|cep|gsm|mobile|cell|contact\s*number)\b/.test(ctx)) {
        let phoneVal = (settings.phone || "").replace(/\s+/g, "");
        const ph = normLower(el.placeholder || "");
        if ((el.maxLength === 10 || hasCountryCodeField) && phoneVal.startsWith("0") && phoneVal.length === 11) {
          phoneVal = phoneVal.slice(1);
        } else if (el.maxLength === 11 && phoneVal.length === 10 && phoneVal.startsWith("5")) {
          phoneVal = `0${phoneVal}`;
        } else if (!hasCountryCodeField && ph.includes("+") && !phoneVal.startsWith("+")) {
          const stripped = phoneVal.startsWith("0") ? phoneVal.slice(1) : phoneVal;
          phoneVal = `${settings.countryCode || "+90"}${stripped}`;
        }
        valueToSet = phoneVal;
      } else if (isExpiryDateContext(ctx)) {
        if (settings.idExpiryYear && settings.idExpiryMonth && settings.idExpiryDay) {
          const d = settings.idExpiryDay.padStart(2, "0");
          const m = settings.idExpiryMonth.padStart(2, "0");
          const ph = normLower(el.placeholder || "");
          if (type === "date" || ph.includes("yyyy-mm") || ph.includes("yyyy-aa")) {
            valueToSet = `${settings.idExpiryYear}-${m}-${d}`;
          } else if (ph.includes("yyyy/mm") || ph.includes("yyyy/aa")) {
            valueToSet = `${settings.idExpiryYear}/${m}/${d}`;
          } else if (ph.includes("mm/dd")) {
            valueToSet = `${m}/${d}/${settings.idExpiryYear}`;
          } else if (ph.includes("/")) {
            valueToSet = `${d}/${m}/${settings.idExpiryYear}`;
          } else {
            valueToSet = `${d}.${m}.${settings.idExpiryYear}`;
          }
        }
      } else if (type === "date" || /(doğum|dogum|birth|d\.?o\.?b)/.test(ctx)) {
        if (settings.birthYear && settings.birthMonth && settings.birthDay) {
          const d = settings.birthDay.padStart(2, "0");
          const m = settings.birthMonth.padStart(2, "0");
          const ph = normLower(el.placeholder || "");
          if (type === "date" || ph.includes("yyyy-mm") || ph.includes("yyyy-aa")) {
            valueToSet = `${settings.birthYear}-${m}-${d}`;
          } else if (ph.includes("yyyy/mm") || ph.includes("yyyy/aa")) {
            valueToSet = `${settings.birthYear}/${m}/${d}`;
          } else if (ph.includes("mm/dd")) {
            valueToSet = `${m}/${d}/${settings.birthYear}`;
          } else if (ph.includes("/")) {
            valueToSet = `${d}/${m}/${settings.birthYear}`;
          } else {
            valueToSet = `${d}.${m}.${settings.birthYear}`;
          }
        }
      } else if (isNationalityContext(ctx)) {
        valueToSet = settings.nationality || "Turkey";
      } else if (
        /(bilkent\s*id|bilkent\s*no|öğrenci\s*no|ogrenci\s*no|öğrenci\s*numarası|ogrenci\s*numarasi|student\s*id|student\s*no|student\s*number|okul\s*no)/.test(ctx) &&
        !/(t\.?c\.?|kimlik|pasaport|passport|national)/.test(ctx)
      ) {
        valueToSet = settings.studentId;
      } else if (
        !/(bilkent|öğrenci|ogrenci|student|okul)/.test(ctx) &&
        (el.maxLength === 11 ||
          /(t\.?c\.?|kimlik|identity|passport|pasaport|national\s*id|national\s*identity|document\s*number|document\s*no|citizenship|id\s*card|id\s*no)/.test(ctx) ||
          /\bid\b/.test(ctx)) &&
        !/(first\s*name|last\s*name|given\s*name|family\s*name|surname|full\s*name)/.test(ctx)
      ) {
        valueToSet = settings.idNumber;
      } else if (/(ingilizce|english|süre|sure|duration|years|yıl|yil|how\s*long)/.test(ctx)) {
        valueToSet = settings.englishYears;
      } else if (
        /(soyad|soyisim|last\s*names?|lastname|surname|family\s*names?)/.test(ctx) &&
        !/(first\s*names?|given\s*names?|forename)/.test(ctx)
      ) {
        valueToSet = settings.lastName;
      } else if (
        /(first\s*names?|firstname|given\s*names?|forename|\bad\b|\badınız\b|\badiniz\b|\bisim\b)/.test(ctx) &&
        !/(last\s*names?|surname|family\s*names?|soyad|soyisim|middle|other\s*names)/.test(ctx)
      ) {
        valueToSet = hasSeparateLastName
          ? settings.firstName
          : `${settings.firstName} ${settings.lastName}`.trim();
      } else if (
        /(ad\s*soyad|ad-soyad|isim\s*soyisim|full\s*name|fullname|name\s*surname|candidate\s*name|your\s*name)/.test(ctx)
      ) {
        valueToSet = `${settings.firstName} ${settings.lastName}`.trim();
      } else if (
        /\bname\b/.test(ctx) &&
        !/(middle\s*name|other\s*names|company\s*name|business\s*name|school\s*name|university\s*name|institution\s*name|emergency\s*(contact\s*)?name|parent\s*name|guardian\s*name|father\s*name|mother\s*name|card\s*holder\s*name|cardholder\s*name|bank\s*name|username|user\s*name|file\s*name|center\s*name|centre\s*name|venue\s*name|city\s*name)/.test(ctx)
      ) {
        valueToSet = hasSeparateLastName
          ? settings.firstName
          : `${settings.firstName} ${settings.lastName}`.trim();
      }

      if (valueToSet !== null && valueToSet !== "") {
        if (el.isContentEditable) {
          el.textContent = valueToSet;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("blur", { bubbles: true }));
        } else if (el.value !== valueToSet) {
          setNativeValue(el, valueToSet);
        }
        markFilled(el);
      } else {
        markUnmatched(el);
      }
    }
  }

  function tryClickNextButton() {
    const elapsed = Date.now() - lastUserInputAt;
    if (elapsed < 800) {
      setTimeout(scheduleCycle, 850 - elapsed);
      return;
    }
    const activeEl = document.activeElement;
    if (activeEl && isFillableElement(activeEl) && userEditedElements.has(activeEl)) {
      return;
    }

    const allFields = queryAllDeep("input, select, textarea").filter(isFillableElement);
    const hasEmptyRequired = allFields.some((el) => {
      if (!el.required && el.getAttribute("aria-required") !== "true") return false;
      if (el.type === "checkbox") return !el.checked;
      if (el.type === "radio") {
        if (!el.name) return !el.checked;
        return !allFields.some((r) => r.type === "radio" && r.name === el.name && r.checked);
      }
      return (el.value || "").trim() === "";
    });
    if (hasEmptyRequired) return;

    const anyFilledOnStep = allFields.some((el) => {
      if (el.type === "radio" || el.type === "checkbox") return el.checked;
      return (el.value || "").trim() !== "";
    });
    if (allFields.length > 0 && !anyFilledOnStep) return;

    const buttons = queryAllDeep(
      'button, input[type="button"], input[type="submit"], a[role="button"], [role="button"], a'
    ).filter(isVisible);

    const nextPatterns = [
      "next",
      "next step",
      "continue",
      "save and continue",
      "save & continue",
      "proceed",
      "ileri",
      "devam",
      "devam et",
      "sonraki",
      "sonraki adım"
    ];

    const preFormPatterns = [
      ...nextPatterns,
      "book",
      "book test",
      "book now",
      "book this test",
      "book session",
      "proceed to booking",
      "continue booking",
      "register now",
      "select",
      "select test",
      "select session",
      "select time",
      "choose",
      "choose session",
      "get started",
      "start",
      "apply",
      "seç",
      "sec",
      "başla",
      "basla",
      "başvur",
      "basvur"
    ];

    const isPreFormPage = allFields.length === 0 && isBookingContextPage() && !isIdpNoSessionPage();
    const activePatterns = isPreFormPage ? preFormPatterns : nextPatterns;

    const forbiddenPatterns = isPreFormPage
      ? /(pay|payment|checkout|login|log in|sign in|giriş|giris|oturum|cancel|back|geri|iptal|change|değiştir|degistir|clear|reset)/i
      : /(submit|finish|complete|confirm|book|pay|payment|checkout|register|send|done|gönder|gonder|bitir|tamamla|onayla|kayıt ol|kayit ol|kaydet|öde|ödeme|rezerve|satın al)/i;

    const matchingButtons = [];
    for (const btn of buttons) {
      if (clickedNextButtons.has(btn) || btn.disabled) continue;
      if (btn.tagName === "A" && !btn.getAttribute("role") && !isPreFormPage) continue;
      if (isPreFormPage && btn.closest("header, nav, footer")) continue;

      const text = normLower(btn.textContent || btn.value || btn.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim();

      if (!text || text.length > 40) continue;
      if (forbiddenPatterns.test(text) && !/^save\s*(and|&)\s*continue/.test(text)) continue;
      if (text === "save") continue;

      const isMatch = activePatterns.some((p) => text === p || text.startsWith(`${p} `));
      if (!isMatch) continue;
      matchingButtons.push(btn);
    }

    if (matchingButtons.length === 0) return;

    const now = Date.now();
    if (now - lastNextClickAt < 350) {
      setTimeout(scheduleCycle, 400);
      return;
    }

    let chosenBtn = matchingButtons[0];
    if (isPreFormPage && matchingButtons.length > 1) {
      const slotSelectBtns = matchingButtons.filter((b) => {
        const t = normLower(b.textContent || b.value || "").trim();
        return /^(select|choose|book|seç|sec)/.test(t);
      });
      const pool = slotSelectBtns.length > 0 ? slotSelectBtns : matchingButtons;
      const strategy = (currentSettings && currentSettings.sessionStrategy) || "near_end";
      chosenBtn = pickBestTimeOption(
        pool,
        (btn) => {
          const card = btn.closest("tr, li, article, section, [class*='session'], [class*='slot'], [class*='card'], div");
          return card && card.textContent.length < 500 ? card.textContent : "";
        },
        currentSettings && currentSettings.preferredTime,
        strategy
      ) || pool[0];
    }

    const headingText = normLower(
      (document.querySelector("h1, h2, h3")?.textContent || "").slice(0, 60)
    );
    const btnTextKey = normLower(chosenBtn.textContent || chosenBtn.value || "").trim();
    const clickKey = `${window.location.pathname}::${headingText}::${btnTextKey}`;
    const prevClicks = nextClickCounts.get(clickKey) || 0;
    if (prevClicks >= 2) return;

    const clickDelayMs = isPreFormPage ? 40 : 80;
    clickedNextButtons.add(chosenBtn);
    nextClickCounts.set(clickKey, prevClicks + 1);
    lastNextClickAt = now;
    setTimeout(() => {
      if (isVisible(chosenBtn) && !chosenBtn.disabled) {
        runInternal(() => chosenBtn.click());
        setTimeout(scheduleCycle, 60);
      }
    }, clickDelayMs);
  }

  function tryGuestSkipOnLogin() {
    const candidates = queryAllDeep(
      'button, a, [role="button"], input[type="button"], input[type="submit"]'
    ).filter(isVisible);

    const guestPatterns = [
      "continue as guest",
      "book as guest",
      "checkout as guest",
      "continue without",
      "skip",
      "guest",
      "misafir olarak devam et",
      "misafir",
      "üye olmadan devam et",
      "uye olmadan devam et",
      "oturum açmadan devam et",
      "oturum acmadan devam et",
      "giriş yapmadan devam et"
    ];

    for (const el of candidates) {
      if (clickedNextButtons.has(el) || el.disabled) continue;
      const text = normLower(el.textContent || el.value || el.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!text || text.length > 50) continue;
      if (guestPatterns.some((p) => text === p || text.includes(p))) {
        clickedNextButtons.add(el);
        guestSkipPendingUntil = Date.now() + 1500;
        runInternal(() => el.click());
        return true;
      }
    }
    return false;
  }

  let cookieRestoreAttempted = false;

  function tryCookieLoginRestore() {
    if (cookieRestoreAttempted) return false;
    cookieRestoreAttempted = true;

    let alreadyRetriedUrl = false;
    try {
      alreadyRetriedUrl = sessionStorage.getItem("ielts_cookie_retried") === window.location.href;
    } catch (_) {}
    if (alreadyRetriedUrl) return false;

    if (!chrome.runtime || typeof chrome.runtime.sendMessage !== "function") return false;
    chrome.runtime.sendMessage({ type: "RESTORE_IDP_COOKIES" }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.restored) {
        showManualPauseBadge("⚠️ Oturum çerezi bulunamadı — lütfen giriş yapın, form açılınca devam edecektir.");
        return;
      }
      try {
        sessionStorage.setItem("ielts_cookie_retried", window.location.href);
      } catch (_) {}
      window.location.reload();
    });
    return true;
  }

  function runCycle() {
    if (!currentSettings || !currentSettings.autoFillEnabled) return;
    try {
      if (isLoginScreen()) {
        if ((currentSettings.authMode || "guest") === "guest") {
          if (tryGuestSkipOnLogin()) return;
          if (Date.now() < guestSkipPendingUntil) return;
        } else if (tryCookieLoginRestore()) {
          stopSniper();
          showManualPauseBadge("🔄 Kayıtlı IDP çerezleri yükleniyor...");
          return;
        }
        stopSniper();
        showLoginWarningBadge();
        return;
      }

      if (isVerificationOrPaymentScreen()) {
        stopSniper();
        fillAllFields(currentSettings);
        showManualPauseBadge("⏸ Doğrulama / ödeme ekranı — sizin tamamlamanız bekleniyor.");
        return;
      }

      removeLoginWarningBadge();
      if (handleIdpNoSession(currentSettings)) return;
      if (handleBilkentPage(currentSettings)) return;
      tryPassAgeGate();
      handleSniper(currentSettings);
      fillAllFields(currentSettings);
      tryClickNextButton();
    } catch (err) {
      console.warn("[IELTS Auto-Filler]", err);
    }
  }

  function scheduleCycle() {
    if (fillScheduled) return;
    fillScheduled = true;
    requestAnimationFrame(() => {
      fillScheduled = false;
      runCycle();
    });
  }

  function startObserver() {
    if (observerStarted) return;
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", () => {
        startObserver();
        runCycle();
      }, { once: true });
      return;
    }
    observerStarted = true;

    const observer = new MutationObserver((mutations) => {
      if (internalActionDepth > 0) return;
      const hasRelevant = mutations.some((m) => {
        const t = m.target;
        if (t && t.id && (t.id === "ielts-sniper-wait-badge" || t.id === "ielts-login-warn-badge")) {
          return false;
        }
        if (m.type === "attributes" && m.attributeName === "style") {
          if (t && (autoFilledElements.has(t) || unmatchedMarkedElements.has(t))) {
            return false;
          }
        }
        return true;
      });
      if (hasRelevant) {
        scheduleCycle();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "disabled", "class", "style", "aria-hidden"]
    });
  }

  document.addEventListener(
    "input",
    (e) => {
      if (internalActionDepth > 0) return;
      if (e.isTrusted && e.target) {
        lastUserInputAt = Date.now();
        userEditedElements.add(e.target);
      }
    },
    true
  );

  document.addEventListener(
    "change",
    (e) => {
      if (internalActionDepth > 0) return;
      if (e.isTrusted && e.target) {
        lastUserInputAt = Date.now();
        userEditedElements.add(e.target);
        if (e.target.type === "radio" && e.target.name) {
          handledRadioGroups.add(e.target.name);
        }
      }
    },
    true
  );

  if (window === window.top) {
    window.addEventListener("message", (event) => {
      if (event.data && event.data.type === "IELTS_SNIPER_FOUND") {
        stopSniper();
      }
    });
  }

  window.addEventListener("hashchange", scheduleCycle);
  window.addEventListener("popstate", scheduleCycle);
  document.addEventListener(
    "click",
    (e) => {
      if (e.isTrusted) {
        setTimeout(scheduleCycle, 60);
      }
    },
    true
  );

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    const internalKeys = new Set(["lastBilkentUrl", "bilkentNextIndex", "savedIdpCookies"]);
    const hasUserSettingChange = Object.keys(changes).some((k) => !internalKeys.has(k));
    if (!hasUserSettingChange) return;

    chrome.storage.local.get(null, (settings) => {
      currentSettings = settings;
      if (currentSettings && currentSettings.autoFillEnabled) {
        sniperStopped = false;
        startObserver();
        runCycle();
      } else {
        stopSniper();
      }
    });
  });

  chrome.storage.local.get(null, (settings) => {
    if (!settings || !settings.autoFillEnabled) return;
    currentSettings = settings;
    startObserver();
    runCycle();
  });
})();
