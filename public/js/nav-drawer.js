// Top-right ☰ menu drawer and the Sun / Moon mode toggle in the header.
// Signed-out visitors see Sign In / Register and the shop links. Signed-in customers see a profile card.
(function () {
  const CUSTOMER_KEY = "nimpatech-customer-session";
  const AGENT_KEY = "nimpatech-agent-token";
  const DEFAULT_WHATSAPP = "233533323096";

  const ICON_SUN = '<svg width="20" height="20" style="width:20px;height:20px;flex:0 0 20px;min-width:20px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const ICON_MOON = '<svg width="20" height="20" style="width:20px;height:20px;flex:0 0 20px;min-width:20px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function readJson(storage, key) {
    try { return JSON.parse(storage.getItem(key) || "null"); } catch (_) { return null; }
  }

  function session() { return readJson(localStorage, CUSTOMER_KEY); }
  function isReseller() { return Boolean(sessionStorage.getItem(AGENT_KEY)); }

  function timeGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function link(href, label, options = {}) {
    const anchor = el("a", `nav-drawer__link${options.className ? ` ${options.className}` : ""}`);
    anchor.href = href;
    anchor.appendChild(el("span", "", label));
    if (options.badge) anchor.appendChild(el("em", `nav-drawer__badge nav-drawer__badge--${options.badgeTone || "info"}`, options.badge));
    if (options.onClick) anchor.addEventListener("click", (event) => { event.preventDefault(); options.onClick(); });
    if (options.dataset) Object.entries(options.dataset).forEach(([key, value]) => { anchor.dataset[key] = value; });
    return anchor;
  }

  function section(title, children) {
    const wrap = el("section", "nav-drawer__section");
    if (title) wrap.appendChild(el("h3", "nav-drawer__heading", title));
    children.forEach((child) => wrap.appendChild(child));
    return wrap;
  }

  let drawer;
  let toggle;
  let overlay;
  let body;

  function close() {
    drawer.classList.remove("is-open");
    overlay.classList.remove("is-open");
    document.body.classList.remove("nav-drawer-open");
    toggle.setAttribute("aria-expanded", "false");
    toggle.focus();
  }

  function open() {
    renderBody();
    drawer.classList.add("is-open");
    overlay.classList.add("is-open");
    document.body.classList.add("nav-drawer-open");
    toggle.setAttribute("aria-expanded", "true");
    const first = drawer.querySelector("a, button");
    if (first) first.focus();
  }

  function signOut() {
    try {
      localStorage.removeItem(CUSTOMER_KEY);
      sessionStorage.removeItem(AGENT_KEY);
    } catch (_) {}
    window.location.assign("/");
  }

  async function whatsappLink() {
    try {
      const settings = await fetch("/api/site-settings").then((response) => (response.ok ? response.json() : null));
      const number = String(settings?.whatsappNumber || DEFAULT_WHATSAPP).replace(/\D/g, "");
      return `https://wa.me/${number || DEFAULT_WHATSAPP}`;
    } catch (_) {
      return `https://wa.me/${DEFAULT_WHATSAPP}`;
    }
  }

  function guestContent() {
    const auth = el("div", "nav-drawer__auth");
    auth.append(
      link("/account.html#signin", "Sign In", { className: "nav-drawer__cta nav-drawer__cta--primary" }),
      link("/account.html#signup", "Sign Up", { className: "nav-drawer__cta nav-drawer__cta--secondary" })
    );

    const shop = [
      link("/checkout.html", "Buy Data Bundles"),
      link("/checkout.html?category=always-instant", "890MB Always Instant", { badge: "Instant", badgeTone: "emerald" }),
      link("/checkout.html?category=mashup", "Mashup Bundles", { badge: "Mashup", badgeTone: "indigo" }),
      el("span", "nav-drawer__link nav-drawer__link--disabled", "Result Checkers"),
      link("/track.html", "Track Orders"),
      link("/agents.html", "Become a Reseller")
    ];
    shop[3].appendChild(el("em", "nav-drawer__badge nav-drawer__badge--muted", "Coming soon"));
    const support = link("#support-widget", "Support", { className: "nav-drawer__link--whatsapp", onClick: () => {
      close();
      document.querySelector("[data-open-support]:not(.nav-drawer__link)")?.click();
      if (!document.querySelector("[data-open-support]:not(.nav-drawer__link)")) window.dispatchEvent(new CustomEvent("nimpatech:open-support"));
    } });
    return [auth, section("Shop", shop), section("Help", [support])];
  }

  function profileCard(user, role) {
    const card = el("div", "nav-drawer__profile");
    card.append(
      el("p", "nav-drawer__greeting", `${timeGreeting()}`),
      el("strong", "nav-drawer__name", user.name || "Customer"),
      el("span", "nav-drawer__meta", user.email || ""),
      el("span", "nav-drawer__meta", user.phone || user.user_metadata?.phone || "No phone number on file"),
      el("span", `nav-drawer__role nav-drawer__role--${role.toLowerCase()}`, role)
    );
    return card;
  }

  function customerContent(user) {
    const role = isReseller() ? "Reseller" : "Customer";
    const account = [
      link("/account.html#profile", "My Profile"),
      link("/account.html#recent-orders", "Recent Orders"),
      link("#", "Spin & Win", { onClick: () => { close(); window.dispatchEvent(new CustomEvent("nimpatech:open-spin")); } })
    ];
    if (role === "Reseller") account.push(link("/agent-dashboard.html", "Reseller Dashboard"));
    account.push(link("#support-widget", "Support", {
      onClick: () => {
        close();
        // Open the support widget from the page's own footer link, not this drawer link.
        document.querySelector("[data-open-support]:not(.nav-drawer__link)")?.click();
      }
    }));
    const signOutButton = el("button", "nav-drawer__signout", "Sign Out");
    signOutButton.type = "button";
    signOutButton.addEventListener("click", signOut);
    return [
      profileCard(user, role),
      section("Shop", [link("/checkout.html#checkout-bundle-picker", "Buy Data Bundles")]),
      section("Your account", account),
      section("", [signOutButton])
    ];
  }

  function renderBody() {
    const current = session();
    body.replaceChildren(...(current?.user ? customerContent(current.user) : guestContent()));
  }

  function buildDrawer() {
    overlay = el("div", "nav-drawer-overlay");
    overlay.addEventListener("click", close);

    drawer = el("aside", "nav-drawer");
    drawer.id = "nav-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "Site menu");

    const head = el("div", "nav-drawer__head");
    head.appendChild(el("strong", "nav-drawer__title", "Menu"));
    const closeButton = el("button", "nav-drawer__close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close menu");
    closeButton.addEventListener("click", close);
    head.appendChild(closeButton);

    body = el("div", "nav-drawer__body");
    drawer.append(head, body);
    document.body.append(overlay, drawer);
  }

  function ensureToggle() {
    let button = document.getElementById("menu-toggle");
    if (!button) {
      let actions = document.querySelector(".header-actions");
      if (!actions) {
        // Pages with their own header get a small actions group appended to it.
        const host = document.querySelector(".dashboard-header__inner, .dashboard-header, header");
        if (!host) return null;
        actions = el("div", "header-actions");
        host.appendChild(actions);
      }
      button = el("button", "menu-toggle");
      button.id = "menu-toggle";
      button.type = "button";
      actions.appendChild(button);
    }
    button.textContent = "☰";
    button.setAttribute("aria-label", "Open menu");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "nav-drawer");
    button.setAttribute("aria-haspopup", "dialog");
    button.classList.add("menu-toggle--hamburger");
    return button;
  }

  function buildModeToggle() {
    const button = el("button", "mode-toggle");
    button.type = "button";
    const paint = () => {
      const dark = window.NimpatechColorMode?.get() === "dark";
      button.innerHTML = dark ? ICON_SUN : ICON_MOON;
      button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
      button.title = dark ? "Light mode" : "Dark mode";
    };
    button.addEventListener("click", () => window.NimpatechColorMode?.toggle());
    window.addEventListener("nimpatech:mode-change", paint);
    paint();
    return button;
  }

  function mount() {
    if (document.body.classList.contains("agent-dashboard-page")) {
      const actions = document.querySelector(".header-actions");
      if (actions && !actions.querySelector(".mode-toggle")) actions.appendChild(buildModeToggle());
      return;
    }
    toggle = ensureToggle();
    if (!toggle) return;
    const actions = toggle.parentElement;
    if (actions && !actions.querySelector(".mode-toggle")) actions.insertBefore(buildModeToggle(), toggle);
    buildDrawer();
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => (drawer.classList.contains("is-open") ? close() : open()));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && drawer.classList.contains("is-open")) close();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
