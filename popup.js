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

  for (let d = 1; d <= 31; d++) {
    const val = String(d).padStart(2, "0");
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    daySelect.appendChild(opt);
  }

  for (const m of MONTHS) {
    const opt = document.createElement("option");
    opt.value = m.value;
    opt.textContent = m.label;
    monthSelect.appendChild(opt);
  }

  const currentYear = new Date().getFullYear();
  for (let y = currentYear - 10; y >= 1950; y--) {
    const opt = document.createElement("option");
    opt.value = String(y);
    opt.textContent = String(y);
    yearSelect.appendChild(opt);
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
      idNumber: "",
      studentId: "",
      englishYears: "",
      preferredTime: "any",
      targetDate: "",
      scheduledStartTime: "",
      reloadIntervalMs: "600",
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
      document.getElementById("idNumber").value = data.idNumber || "";
      document.getElementById("studentId").value = data.studentId || "";
      document.getElementById("englishYears").value = data.englishYears || "";
      document.getElementById("preferredTime").value = data.preferredTime || "any";
      document.getElementById("targetDate").value = data.targetDate || "";
      document.getElementById("scheduledStartTime").value = data.scheduledStartTime || "";
      document.getElementById("reloadIntervalMs").value = data.reloadIntervalMs || "600";
      document.getElementById("autoFillEnabled").checked =
        data.autoFillEnabled !== undefined ? Boolean(data.autoFillEnabled) : true;
      document.getElementById("sniperMode").checked = Boolean(data.sniperMode);
    }
  );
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
    idNumber: document.getElementById("idNumber").value.trim(),
    studentId: document.getElementById("studentId").value.trim(),
    englishYears: document.getElementById("englishYears").value.trim(),
    preferredTime: document.getElementById("preferredTime").value || "any",
    targetDate: document.getElementById("targetDate").value.trim(),
    scheduledStartTime: document.getElementById("scheduledStartTime").value.trim(),
    reloadIntervalMs,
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
  document.getElementById("settingsForm").addEventListener("submit", saveSettings);
});
