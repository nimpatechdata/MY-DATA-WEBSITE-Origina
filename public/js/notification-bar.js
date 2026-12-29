// Site-wide announcement bar. Content and audience come from /api/site-notifications (set in the admin dashboard).
(function () {
  const DISMISS_KEY = "nimpatech-dismissed-notices";
  const CUSTOMER_KEY = "nimpatech-customer-session";
  const AGENT_KEY = "nimpatech-agent-token";
  const LEVELS = new Set(["info", "success", "warning", "urgent"]);

  function dismissed() {
    try { return new Set(JSON.parse(sessionStorage.getItem(DISMISS_KEY) || "[]")); } catch (_) { return new Set(); }
  }

  function remember(ids) {
    try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...ids])); } catch (_) {}
  }

  // Audience is decided in the browser from the session the visitor already has.
  function visibleFor(item) {
    if (item.audience === "customers") {
      try { return Boolean(JSON.parse(localStorage.getItem(CUSTOMER_KEY) || "null")?.user); } catch (_) { return false; }
    }
    if (item.audience === "resellers") return Boolean(sessionStorage.getItem(AGENT_KEY));
    return true;
  }

  function render(items) {
    const hidden = dismissed();
    const visible = items.filter((item) => visibleFor(item) && !hidden.has(item.id));
    if (!visible.length || document.querySelector(".notice-bar-stack")) return;

    const stack = document.createElement("div");
    stack.className = "notice-bar-stack";
    stack.setAttribute("aria-live", "polite");
    visible.forEach((item) => {
      const bar = document.createElement("section");
      bar.className = `notice-bar notice-bar--${LEVELS.has(item.level) ? item.level : "info"}`;
      bar.setAttribute("role", item.level === "urgent" ? "alert" : "status");

      const text = document.createElement("div");
      text.className = "notice-bar__text";
      const title = document.createElement("strong");
      title.textContent = item.title;
      text.appendChild(title);
      if (item.message) {
        const message = document.createElement("span");
        message.textContent = ` ${item.message}`;
        text.appendChild(message);
      }

      const close = document.createElement("button");
      close.type = "button";
      close.className = "notice-bar__close";
      close.setAttribute("aria-label", `Dismiss: ${item.title}`);
      close.textContent = "×";
      close.addEventListener("click", () => {
        const ids = dismissed();
        ids.add(item.id);
        remember(ids);
        bar.remove();
        if (!stack.children.length) stack.remove();
      });

      bar.append(text, close);
      stack.appendChild(bar);
    });
    const banner = document.querySelector(".site-banner");
    document.body.insertBefore(stack, banner?.nextSibling || document.body.firstChild);
  }

  fetch("/api/site-notifications", { headers: { Accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : { notifications: [] }))
    .then((data) => render(Array.isArray(data.notifications) ? data.notifications : []))
    .catch(() => {});
})();
