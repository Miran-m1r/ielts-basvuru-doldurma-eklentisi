const DEFAULT_TARGET_URL = "https://prep.bilkent.edu.tr/ielts-kayit/";

const MONTHS = [
  { value: "01", label: "01 - Ocak" },
  { value: "02", label: "02 - Şubat" },
  { value: "03", label: "03 - Mart" },
  { value: "04", label: "04 - Nisan" },
  { value: "05", label: "05 - Mayıs" },
  { value: "06", label: "06 - Haziran" },
  { value: "07", label: "07 - Temmuz" },
  { value: "08", label: "08 - Ağustos" },
  { value: "09", label: "09 - Eylül" },
  { value: "10", label: "10 - Ekim" },
  { value: "11", label: "11 - Kasım" },
  { value: "12", label: "12 - Aralık" }
];

function populateDateDropdowns() {
  const daySelect = document.getElementById("birthDay");
  const monthSelect = document.getElementById("birthMonth");
  const yearSelect = document.getElementById("birthYear");

  const expDaySelect = document.getElementById("idExpiryDay");
  const expMonthSelect = document.getElementById("idExpiryMonth");
  const expYearSelect = document.getElementById("idExpiryYear");

  for (let d = 1; d <= 31; d++) {
    const val = String(d).padStart(2, "0");
    for (const sel of [daySelect, expDaySelect]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val;
      sel.appendChild(opt);
    }
  }

  for (const m of MONTHS) {
    for (const sel of [monthSelect, expMonthSelect]) {
      const opt = document.createElement("option");
      opt.value = m.value;
      opt.textContent = m.label;
      sel.appendChild(opt);
    }
  }

  const currentYear = new Date().getFullYear();
  for (let y = currentYear - 10; y >= 1950; y--) {
    const opt = document.createElement("option");
    opt.value = String(y);
    opt.textContent = String(y);
    yearSelect.appendChild(opt);
  }

  for (let y = currentYear; y <= currentYear + 20; y++) {
    const opt = document.createElement("option");
    opt.value = String(y);
    opt.textContent = String(y);
    expYearSelect.appendChild(opt);
  }
}

function loadSettings() {
  chrome.storage.local.get(
    {
      firstName: "",
      lastName: "",
      gender: "male",
      countryCode: "+90",
      phone: "",
      email: "",
      birthDay: "01",
      birthMonth: "01",
      birthYear: "2008",
      idType: "national_id",
      nationality: "Turkey",
      idNumber: "",
      studentId: "",
      idExpiryDay: "01",
      idExpiryMonth: "01",
      idExpiryYear: String(new Date().getFullYear() + 5),
      englishYears: "",
      preferredTime: "any",
      sessionStrategy: "skip_first",
      targetDate: "",
      scheduledStartTime: "",
      reloadIntervalMs: "600",
      authMode: "guest",
      savedIdpCookies: [],
      autoFillEnabled: true,
      sniperMode: false
    },
    (data) => {
      document.getElementById("firstName").value = data.firstName || "";
      document.getElementById("lastName").value = data.lastName || "";
      document.getElementById("gender").value = data.gender || "male";
      document.getElementById("countryCode").value = data.countryCode || "+90";
      document.getElementById("phone").value = data.phone || "";
      document.getElementById("email").value = data.email || "";
      document.getElementById("birthDay").value = data.birthDay || "01";
      document.getElementById("birthMonth").value = data.birthMonth || "01";
      document.getElementById("birthYear").value = data.birthYear || "2008";
      document.getElementById("idType").value = data.idType || "national_id";
      document.getElementById("nationality").value = data.nationality || "Turkey";
      document.getElementById("idNumber").value = data.idNumber || "";
      document.getElementById("studentId").value = data.studentId || "";
      document.getElementById("idExpiryDay").value = data.idExpiryDay || "01";
      document.getElementById("idExpiryMonth").value = data.idExpiryMonth || "01";
      document.getElementById("idExpiryYear").value =
        data.idExpiryYear || String(new Date().getFullYear() + 5);
      document.getElementById("englishYears").value = data.englishYears || "";
      document.getElementById("preferredTime").value = data.preferredTime || "any";
      document.getElementById("sessionStrategy").value = data.sessionStrategy || "skip_first";
      document.getElementById("targetDate").value = data.targetDate || "";
      document.getElementById("scheduledStartTime").value = data.scheduledStartTime || "";
      document.getElementById("reloadIntervalMs").value = data.reloadIntervalMs || "600";
      document.getElementById("authMode").value = data.authMode || "guest";
      document.getElementById("autoFillEnabled").checked =
        data.autoFillEnabled !== undefined ? Boolean(data.autoFillEnabled) : true;
      document.getElementById("sniperMode").checked = Boolean(data.sniperMode);
      toggleCookieRow(data.authMode || "guest", data.savedIdpCookies || []);
    }
  );
}

function toggleCookieRow(authMode, savedCookies) {
  const row = document.getElementById("cookieRow");
  const status = document.getElementById("cookieStatus");
  const show = authMode === "login";
  row.style.display = show ? "grid" : "none";
  status.style.display = show ? "block" : "none";
  if (show && Array.isArray(savedCookies) && savedCookies.length > 0) {
    status.textContent = `✓ Kayıtlı ${savedCookies.length} IDP çerezi hazır.`;
  }
}

function isSessionOrAuthCookie(c) {
  const name = (c.name || "").toLowerCase();
  const isTracking =
    /^(_ga|_gid|_gat|_fbp|_gcl|_hj|amcv_|s_cc|s_sq|optanon|cookieconsent|__utm|aiovg_)/.test(
      name
    );
  if (isTracking) return false;

  return (
    Boolean(c.httpOnly) ||
    /(session|sess|auth|token|jwt|sid|sso|user|login|identity|cognito|idp|access|refresh|csrf|xsrf)/.test(
      name
    )
  );
}

function syncIdpCookies() {
  const status = document.getElementById("cookieStatus");
  if (!chrome.cookies) {
    status.style.color = "#f87171";
    status.textContent = "Çerez izni bulunamadı.";
    return;
  }

  chrome.cookies.getAll({ domain: "idp.com" }, (cookies) => {
    const authCookies = (cookies || []).filter(isSessionOrAuthCookie);

    if (authCookies.length > 0) {
      const serializable = (cookies || []).map((c) => ({
        url: `https://${c.domain.replace(/^\./, "")}${c.path || "/"}`,
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        expirationDate: c.expirationDate
      }));
      chrome.storage.local.set({ savedIdpCookies: serializable }, () => {
        status.style.color = "#4ade80";
        status.textContent = `✓ ${authCookies.length} oturum çerezi (toplam ${serializable.length}) kaydedildi!`;
      });
      return;
    }

    chrome.storage.local.get({ savedIdpCookies: [] }, (data) => {
      const saved = (data.savedIdpCookies || []).filter(isSessionOrAuthCookie);
      if (saved.length === 0) {
        status.style.color = "#fbbf24";
        status.textContent = "⚠ Oturum çerezi bulunamadı! Önce 'IDP'ye Git' ile giriş yapın.";
        return;
      }
      const allSaved = data.savedIdpCookies || [];
      let done = 0;
      for (const c of allSaved) {
        chrome.cookies.set(c, () => {
          done++;
          if (done === allSaved.length) {
            status.style.color = "#4ade80";
            status.textContent = `✓ ${saved.length} kayıtlı oturum çerezi tarayıcıya yüklendi!`;
          }
        });
      }
    });
  });
}

function saveSettings(event) {
  event.preventDefault();

  const rawInterval = Number(document.getElementById("reloadIntervalMs").value.trim());
  const reloadIntervalMs =
    Number.isFinite(rawInterval) && rawInterval >= 100 ? String(Math.round(rawInterval)) : "600";

  const settings = {
    firstName: document.getElementById("firstName").value.trim(),
    lastName: document.getElementById("lastName").value.trim(),
    gender: document.getElementById("gender").value,
    countryCode: document.getElementById("countryCode").value || "+90",
    phone: document.getElementById("phone").value.trim(),
    email: document.getElementById("email").value.trim(),
    birthDay: document.getElementById("birthDay").value,
    birthMonth: document.getElementById("birthMonth").value,
    birthYear: document.getElementById("birthYear").value,
    idType: document.getElementById("idType").value || "national_id",
    nationality: document.getElementById("nationality").value || "Turkey",
    idNumber: document.getElementById("idNumber").value.trim(),
    studentId: document.getElementById("studentId").value.trim(),
    idExpiryDay: document.getElementById("idExpiryDay").value,
    idExpiryMonth: document.getElementById("idExpiryMonth").value,
    idExpiryYear: document.getElementById("idExpiryYear").value,
    englishYears: document.getElementById("englishYears").value.trim(),
    preferredTime: document.getElementById("preferredTime").value || "any",
    sessionStrategy: document.getElementById("sessionStrategy").value || "skip_first",
    targetDate: document.getElementById("targetDate").value.trim(),
    scheduledStartTime: document.getElementById("scheduledStartTime").value.trim(),
    reloadIntervalMs,
    authMode: document.getElementById("authMode").value || "guest",
    autoFillEnabled: document.getElementById("autoFillEnabled").checked,
    sniperMode: document.getElementById("sniperMode").checked
  };

  chrome.storage.local.set(settings, () => {
    const status = document.getElementById("statusMsg");
    status.textContent = "✓ Ayarlar başarıyla kaydedildi!";
    setTimeout(() => {
      status.textContent = "";
    }, 2500);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  populateDateDropdowns();
  loadSettings();
  document.getElementById("autoFillEnabled").addEventListener("change", saveSettings);
  document.getElementById("sniperMode").addEventListener("change", saveSettings);
  document.getElementById("settingsForm").addEventListener("submit", saveSettings);
  document.getElementById("authMode").addEventListener("change", (e) => {
    chrome.storage.local.get({ savedIdpCookies: [] }, (data) => {
      toggleCookieRow(e.target.value, data.savedIdpCookies || []);
    });
  });
  document.getElementById("openIdpBtn").addEventListener("click", () => {
    chrome.tabs.create({ url: "https://ielts.idp.com/" });
  });
  document.getElementById("syncCookiesBtn").addEventListener("click", syncIdpCookies);
});
