// Top announcement / image marquee. Content comes from /api/site-banners (admin-managed).
(function () {
  const DISMISS_KEY = "nimpatech-dismissed-banners";

  function dismissedIds() {
    try { return new Set(JSON.parse(sessionStorage.getItem(DISMISS_KEY) || "[]")); } catch { return new Set(); }
  }

  function rememberDismissed(ids) {
    try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...ids])); } catch (_) {}
  }

  function buildItem(banner) {
    const content = document.createElement(banner.linkUrl ? "a" : "span");
    content.className = "site-banner__item";
    if (banner.linkUrl) {
      content.href = banner.linkUrl;
      if (/^https?:/i.test(banner.linkUrl)) { content.target = "_blank"; content.rel = "noopener noreferrer"; }
    }
    if (banner.imageUrl) {
      const image = document.createElement("img");
      image.src = banner.imageUrl;
      image.alt = banner.title || "";
      image.loading = "lazy";
      image.decoding = "async";
      image.className = "site-banner__image";
      content.appendChild(image);
    }
    if (banner.promoLabel) {
      const badge = document.createElement("strong");
      badge.className = "site-banner__promo";
      badge.textContent = banner.promoLabel;
      content.appendChild(badge);
    }
    const text = [banner.title, banner.caption].filter(Boolean).join(" · ");
    if (text) {
      const span = document.createElement("span");
      span.className = "site-banner__text";
      span.textContent = text;
      content.appendChild(span);
    }
    return content;
  }

  function render(banners, durationSec) {
    const dismissed = dismissedIds();
    const visible = banners.filter((banner) => !dismissed.has(banner.id));
    if (!visible.length || document.querySelector(".site-banner")) return;

    const bar = document.createElement("section");
    bar.className = "site-banner";
    bar.setAttribute("aria-label", "Announcements");

    const track = document.createElement("div");
    track.className = "site-banner__track";
    // Duplicate the set so the marquee loops seamlessly; the copy is hidden from assistive tech.
    const groups = [visible, visible].map((set, index) => {
      const group = document.createElement("div");
      group.className = "site-banner__group";
      if (index) group.setAttribute("aria-hidden", "true");
      set.forEach((banner) => group.appendChild(buildItem(banner)));
      return group;
    });
    track.append(...groups);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "site-banner__close";
    close.setAttribute("aria-label", "Hide announcements for this visit");
    close.textContent = "×";
    close.addEventListener("click", () => {
      visible.forEach((banner) => dismissed.add(banner.id));
      rememberDismissed(dismissed);
      bar.remove();
      document.documentElement.style.removeProperty("--site-banner-height");
      document.documentElement.style.removeProperty("--site-banner-speed");
    });

    bar.append(track, close);
    const heightPx = Math.min(900, Math.max(40, Number(visible[0]?.heightPx) || 64));
    const configuredDuration = Number(durationSec);
    const scrollDuration = Number.isFinite(configuredDuration) ? Math.min(180, Math.max(18, configuredDuration)) : 60;
    bar.style.setProperty("--site-banner-height", `${heightPx}px`);
    document.body.prepend(bar);
    document.documentElement.style.setProperty("--site-banner-speed", `${scrollDuration}s`);
  }

  Promise.all([
    fetch("/api/site-banners", { headers: { Accept: "application/json" } }).then((response) => (response.ok ? response.json() : { banners: [] })),
    fetch("/api/site-settings", { headers: { Accept: "application/json" } }).then((response) => (response.ok ? response.json() : {})).catch(() => ({}))
  ])
    .then(([data, settings]) => { if (Array.isArray(data.banners) && data.banners.length) render(data.banners, settings.bannerScrollDurationSec); })
    .catch(() => {});
})();
