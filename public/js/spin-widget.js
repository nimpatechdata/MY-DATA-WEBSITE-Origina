// Spin & Win: signed-in customers with 5+ paid orders today can spin once per day.
// The server decides the prize; this script only animates the wheel to the returned segment.
(function () {
  const SESSION_KEY = "nimpatech-customer-session";

  function token() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null")?.accessToken || ""; } catch { return ""; }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let root = null;
  let wheel = null;
  let resultLine = null;
  let statusLine = null;
  let spinButton = null;
  let rotation = 0;
  let busy = false;

  function buildUi(segments) {
    root = el("div", "spin-modal");
    root.hidden = true;
    const card = el("div", "spin-modal__card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "spin-title");

    const close = el("button", "spin-modal__close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close Spin & Win");
    close.addEventListener("click", () => { root.hidden = true; });

    const title = el("h2", "spin-modal__title", "Spin & Win");
    title.id = "spin-title";
    statusLine = el("p", "spin-modal__status");

    const stage = el("div", "spin-wheel-stage");
    const pointer = el("div", "spin-wheel-pointer");
    pointer.setAttribute("aria-hidden", "true");
    wheel = el("div", "spin-wheel");
    wheel.style.background = "conic-gradient(#f4c400 0 90deg, #182840 90deg 180deg, #ffffff 180deg 270deg, #e60000 270deg 360deg)";
    segments.forEach((segment, index) => {
      const label = el("span", "spin-wheel__label", segment.label);
      label.style.transform = `rotate(${index * 90 + 45}deg) translateY(-34%)`;
      wheel.appendChild(label);
    });
    stage.append(pointer, wheel);

    spinButton = el("button", "spin-modal__button", "Spin now");
    spinButton.type = "button";
    spinButton.addEventListener("click", spin);
    resultLine = el("p", "spin-modal__result");
    resultLine.setAttribute("role", "status");

    card.append(close, title, statusLine, stage, spinButton, resultLine);
    root.appendChild(card);
    root.addEventListener("click", (event) => { if (event.target === root) root.hidden = true; });
    document.body.appendChild(root);
  }

  function renderStatus(status) {
    if (!status.enabled) {
      statusLine.textContent = "Spin & Win is taking a break. Check back soon.";
      spinButton.disabled = true;
      return;
    }
    if (status.spunToday) {
      statusLine.textContent = `You already spun today: ${status.todayPrize?.label || "played"}. Come back tomorrow.`;
      spinButton.disabled = true;
      return;
    }
    if (!status.unlocked) {
      const remaining = Math.max(0, status.minPaidOrders - status.paidOrdersToday);
      statusLine.textContent = `Complete ${remaining} more paid order${remaining === 1 ? "" : "s"} today to unlock your spin.`;
      spinButton.disabled = true;
      return;
    }
    statusLine.textContent = "You unlocked today's spin!";
    spinButton.disabled = false;
  }

  // Uses the shared session helper so an expired access token is refreshed before the spin request.
  function customerFetch(method) {
    if (window.NimpatechCustomerSession) return window.NimpatechCustomerSession.authFetch("/api/customers/spin", { method });
    return fetch("/api/customers/spin", { method, headers: { Authorization: `Bearer ${token()}` } });
  }

  async function loadStatus() {
    const response = await customerFetch("GET");
    if (!response) throw new Error("Sign in to play Spin & Win.");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not load Spin & Win.");
    if (!wheel) buildUi(data.wheel || []);
    renderStatus(data);
    return data;
  }

  async function spin() {
    if (busy) return;
    busy = true;
    spinButton.disabled = true;
    resultLine.textContent = "";
    try {
      const response = await customerFetch("POST");
      if (!response) throw new Error("Sign in to play Spin & Win.");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not spin right now.");
      // Land the chosen segment under the pointer, with a few full turns first.
      const target = data.segment * 90 + 45;
      rotation += 360 * 5 + ((360 - target) - (rotation % 360) + 360) % 360;
      wheel.style.transform = `rotate(${rotation}deg)`;
      await new Promise((resolve) => setTimeout(resolve, 4200));
      resultLine.textContent = data.prize.id === "none"
        ? "No bonus this time. Try again tomorrow!"
        : `You won ${data.prize.label}! Our team will credit your reward.`;
      statusLine.textContent = "Your spin for today is used.";
    } catch (error) {
      resultLine.textContent = error.message;
      spinButton.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function open() {
    try {
      await loadStatus();
      root.hidden = false;
    } catch (error) {
      window.alert(error.message);
    }
  }

  function mount() {
    if (!token()) return;
    const launcher = el("button", "spin-launcher", "Spin & Win");
    launcher.type = "button";
    launcher.setAttribute("aria-haspopup", "dialog");
    launcher.addEventListener("click", open);
    // The navigation drawer opens the same modal through this event.
    window.addEventListener("nimpatech:open-spin", open);
    document.body.appendChild(launcher);
    // Quietly check whether a spin is unlocked so the launcher can highlight it.
    loadStatus().then((status) => { if (status.unlocked) launcher.classList.add("is-unlocked"); }).catch(() => {});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
