// Shared delivery-speed helpers for the storefront (no build step; loaded as a plain script).
(() => {
  const NETWORK_NAMES = { mtn: "MTN", telecel: "Telecel", airteltigo: "AirtelTigo" };
  let speedsPromise = null;

  function plural(count, singular, pluralForm) {
    return `${count} ${count === 1 ? singular : pluralForm}`;
  }

  // 45 -> "45 secs", 84 -> "1 min 24 secs", 120 -> "2 mins"
  function formatDeliveryDuration(seconds) {
    const total = Math.round(Number(seconds));
    if (!Number.isFinite(total) || total < 0) return "—";
    if (total < 60) return plural(total, "sec", "secs");
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    const minutesText = plural(minutes, "min", "mins");
    return remainder === 0 ? minutesText : `${minutesText} ${plural(remainder, "sec", "secs")}`;
  }

  // 0 -> "00:00", 1 -> "00:01", 3725 -> "1:02:05"
  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (value) => String(value).padStart(2, "0");
    return hours ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
  }

  function startedAtOf(order) {
    return new Date(order.delivery?.startedAt || order.createdAt || order.updatedAt).getTime();
  }

  // Elapsed seconds since the order started; stops at delivery time once delivered.
  function elapsedSeconds(order, now = Date.now()) {
    const started = startedAtOf(order);
    if (!Number.isFinite(started)) return null;
    const deliveredAt = order.delivery?.deliveredAt ? new Date(order.delivery.deliveredAt).getTime() : null;
    const end = order.status === "delivered" && Number.isFinite(deliveredAt) ? deliveredAt : now;
    return Math.max(0, (end - started) / 1000);
  }

  // Exact total time taken, e.g. "Delivered in 1 min 24 secs", or null if not delivered.
  function deliveredInText(order) {
    if (order.status !== "delivered") return null;
    const seconds = elapsedSeconds(order);
    return seconds === null ? null : `Delivered in ${formatDeliveryDuration(seconds)}`;
  }

  function loadSpeeds() {
    if (!speedsPromise) {
      speedsPromise = fetch("/api/delivery-speed", { headers: { Accept: "application/json" } })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error("speed unavailable"))))
        .then((payload) => payload.networks || {})
        .catch(() => {
          speedsPromise = null;
          return {};
        });
    }
    return speedsPromise;
  }

  // Badge text such as "Avg. Delivery: 1–2 mins"; falls back to the default range.
  function speedText(speed) {
    return `Avg. Delivery: ${speed?.label || "1–3 mins"}`;
  }

  function createSpeedBadge(networkId, speed) {
    const badge = document.createElement("span");
    badge.className = `speed-badge network-${networkId}`;
    badge.dataset.network = networkId;
    const dot = document.createElement("i");
    dot.className = "speed-badge__dot";
    dot.setAttribute("aria-hidden", "true");
    badge.append(dot, document.createTextNode(` ⚡ ${speedText(speed)}`));
    return badge;
  }

  // Hydrates every element with data-speed-network="<id>" with the live estimate.
  async function hydrateSpeedBadges(root = document) {
    const elements = root.querySelectorAll("[data-speed-network]");
    if (!elements.length) return;
    const speeds = await loadSpeeds();
    elements.forEach((element) => {
      const networkId = element.dataset.speedNetwork;
      const speed = speeds[networkId];
      element.textContent = `⚡ ${speedText(speed)}`;
      element.classList.add("speed-badge");
      element.dataset.source = speed?.source || "default";
    });
  }

  // Normalises a Ghana number to 0XXXXXXXXX (or returns the digits as typed).
  function normalizePhone(value) {
    let digits = String(value || "").replace(/\D/g, "");
    if (digits.startsWith("233") && digits.length === 12) digits = `0${digits.slice(3)}`;
    return digits;
  }

  // Returns an error message when the number cannot be used with the given network, else "".
  function phoneNetworkError(value, network) {
    const digits = normalizePhone(value);
    if (!digits) return "";
    if (digits.length < 10) return "Enter a 10-digit phone number.";
    if (!network) return "";
    const prefix = digits.slice(0, 3);
    if (!network.prefixes.includes(prefix)) {
      return `This number doesn't look like a ${network.name} line. Pick the matching network or check the number.`;
    }
    return "";
  }

  window.NimpatechDelivery = {
    NETWORK_NAMES,
    formatDeliveryDuration,
    formatClock,
    elapsedSeconds,
    deliveredInText,
    loadSpeeds,
    createSpeedBadge,
    hydrateSpeedBadges,
    normalizePhone,
    phoneNetworkError
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => hydrateSpeedBadges());
  } else {
    hydrateSpeedBadges();
  }
})();
