// Shared customer session: keeps the customer signed in across refreshes and restarts.
// The access token expires after about an hour, so authFetch() refreshes it with the stored
// refresh token and retries once. The session is only cleared by Sign Out or when the refresh
// token itself is rejected.
(function () {
  const KEY = "nimpatech-customer-session";
  let refreshing = null;

  function getSession() {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
  }

  function saveSession(session) {
    localStorage.setItem(KEY, JSON.stringify(session));
  }

  function clearSession() {
    localStorage.removeItem(KEY);
  }

  // Only one refresh runs at a time, even when several requests fail together.
  function refreshSession() {
    if (refreshing) return refreshing;
    const session = getSession();
    if (!session?.refreshToken) return Promise.resolve(null);
    refreshing = fetch("/api/customers/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken })
    })
      .then(async (response) => {
        if (!response.ok) {
          // The refresh token was rejected, so the customer must sign in again.
          clearSession();
          return null;
        }
        const next = await response.json();
        saveSession(next);
        return next;
      })
      .catch(() => null)
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  async function authFetch(url, options = {}) {
    const attempt = (token) => fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), Accept: "application/json", Authorization: `Bearer ${token}` }
    });
    let session = getSession();
    if (!session?.accessToken) return null;
    let response = await attempt(session.accessToken);
    if (response.status === 401) {
      session = await refreshSession();
      if (!session) return response;
      response = await attempt(session.accessToken);
    }
    return response;
  }

  window.NimpatechCustomerSession = { getSession, saveSession, clearSession, refreshSession, authFetch };
})();
