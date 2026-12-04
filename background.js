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

function serializeCookie(c) {
  return {
    url: `https://${c.domain.replace(/^\./, "")}${c.path || "/"}`,
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite,
    expirationDate: c.expirationDate
  };
}

let captureTimer = null;
chrome.cookies.onChanged.addListener((changeInfo) => {
  if (changeInfo.removed || !changeInfo.cookie) return;
  const domain = (changeInfo.cookie.domain || "").toLowerCase();
  if (!domain.includes("idp.com")) return;
  if (!isSessionOrAuthCookie(changeInfo.cookie)) return;

  if (captureTimer) clearTimeout(captureTimer);
  captureTimer = setTimeout(() => {
    chrome.cookies.getAll({ domain: "idp.com" }, (cookies) => {
      const auth = (cookies || []).filter(isSessionOrAuthCookie);
      if (auth.length > 0) {
        chrome.storage.local.set({ savedIdpCookies: (cookies || []).map(serializeCookie) });
      }
    });
  }, 300);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "RESTORE_IDP_COOKIES") return false;

  chrome.storage.local.get({ savedIdpCookies: [] }, (data) => {
    const saved = data.savedIdpCookies || [];
    const authSaved = saved.filter(isSessionOrAuthCookie);
    if (authSaved.length === 0) {
      sendResponse({ restored: 0 });
      return;
    }

    let done = 0;
    let ok = 0;
    for (const c of saved) {
      chrome.cookies.set(c, (result) => {
        if (result) ok++;
        done++;
        if (done === saved.length) {
          sendResponse({ restored: ok });
        }
      });
    }
  });

  return true;
});
