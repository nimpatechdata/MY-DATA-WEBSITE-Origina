// Signed-in greeting and the sign-in gate for the "Track purchase" navigation links.
(function () {
  const SESSION_KEY = "nimpatech-customer-session";

  function session() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; }
  }

  function timeGreeting(date = new Date()) {
    const hour = date.getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }

  function firstName(name) {
    return String(name || "").trim().split(/\s+/)[0] || "there";
  }

  function renderGreeting(user) {
    const main = document.querySelector("main") || document.body;
    if (document.querySelector(".customer-greeting")) return;
    const banner = document.createElement("p");
    banner.className = "customer-greeting";
    banner.textContent = `${timeGreeting()}, ${firstName(user.name)}`;
    main.prepend(banner);
  }

  // Keeps the redirect on this site only.
  function safeNext(value) {
    return value && value.startsWith("/") && !value.startsWith("//") ? value : "/account.html";
  }

  function showGate(href) {
    let dialog = document.getElementById("track-gate");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "track-gate";
      dialog.className = "track-gate";
      const next = encodeURIComponent(safeNext(href));
      dialog.innerHTML = `
        <form method="dialog" class="track-gate__card">
          <h2>Sign in to view your orders</h2>
          <p>Your order history and Recent Orders are private. Sign in or create an account, and you'll go straight to your orders.</p>
          <div class="track-gate__actions">
            <a class="account-primary" href="/account.html?next=${next}">Sign in</a>
            <a class="account-secondary" href="/account.html?next=${next}#signup">Register</a>
          </div>
          <button class="track-gate__close" value="cancel" type="submit">Not now</button>
        </form>`;
      document.body.appendChild(dialog);
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else window.location.href = `/account.html?next=${encodeURIComponent(safeNext(href))}`;
  }

  function guardTrackLinks() {
    if (session()?.accessToken) return;
    document.addEventListener("click", (event) => {
      const link = event.target.closest('a[href^="/track.html"]');
      if (!link || link.closest(".order-tracker")) return;
      event.preventDefault();
      showGate("/account.html#recent-orders");
    });
  }

  // Main store closed: show a notice and stop new checkouts. Existing orders stay visible.
  function applyStoreStatus(status, closedMessage) {
    if (status.mainOpen) return;
    const main = document.querySelector("main") || document.body;
    const notice = document.createElement("section");
    notice.className = "store-closed-notice";
    notice.setAttribute("role", "status");
    const message = closedMessage || "New bundle purchases are paused. You can still sign in and track existing orders.";
    notice.innerHTML = "<strong>Store Temporarily Closed</strong><span></span>";
    notice.querySelector("span").textContent = `${message}${closedMessage ? " You can still sign in and track existing orders." : ""}`;
    main.prepend(notice);
    document.querySelectorAll('button[data-bundle-id], .mtn-pick, #pay-btn, button[type="submit"][form="checkout-buy-form"]').forEach((control) => {
      control.disabled = true;
      control.setAttribute("aria-disabled", "true");
    });
  }

  const user = session()?.user;
  if (user) renderGreeting(user);
  guardTrackLinks();
  Promise.all([
    fetch("/api/store-status", { headers: { Accept: "application/json" } }).then((response) => (response.ok ? response.json() : { mainOpen: true })),
    fetch("/api/site-settings").then((response) => (response.ok ? response.json() : {})).catch(() => ({}))
  ])
    .then(([status, settings]) => applyStoreStatus(status, settings.closedStoreMessage || ""))
    .catch(() => {});
})();
