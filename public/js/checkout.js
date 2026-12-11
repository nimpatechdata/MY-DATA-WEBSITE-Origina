const state = {
  catalog: null,
  network: "mtn",
  bundleId: null
};
const params = new URLSearchParams(window.location.search);
const requestedNetwork = params.get("network");
const requestedBundle = params.get("bundle");
// Category links from the homepage and drawer: "always-instant" (890MB pack) or "mashup".
const requestedCategory = params.get("category");

function bundleMatchesCategory(bundle) {
  if (requestedCategory === "always-instant") return Boolean(bundle.alwaysInstant);
  if (requestedCategory === "mashup") return bundle.category === "mashup" && !bundle.alwaysInstant;
  return true;
}

function visibleBundles(network) {
  return (state.catalog?.bundles[network] || []).filter(bundleMatchesCategory);
}

const networkBox = document.getElementById("network-choices");
const bundleBox = document.getElementById("bundle-choices");
const picker = document.getElementById("checkout-bundle-picker");
const dialog = document.getElementById("checkout-purchase-dialog");
const form = document.getElementById("checkout-buy-form");
const nameInput = document.getElementById("buyer-name");
const phoneInput = document.getElementById("phone");
const summary = document.getElementById("checkout-purchase-summary");
const errorEl = document.getElementById("error");
const payButton = document.getElementById("pay-btn");
const PAY_LABEL = "Continue to secure payment";

function setPayingState(isPaying) {
  payButton.disabled = isPaying;
  payButton.textContent = isPaying ? "Starting secure payment…" : PAY_LABEL;
}

function currentNetwork() {
  return state.catalog?.networks.find((item) => item.id === state.network);
}

function renderNetworks() {
  networkBox.replaceChildren();
  state.catalog.networks.forEach((network) => {
    const isActive = state.network === network.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `home-network-tab network-${network.id}${isActive ? " is-active" : ""}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(isActive));
    button.textContent = network.name;
    button.addEventListener("click", () => {
      if (state.network === network.id) return;
      state.network = network.id;
      const availableBundles = visibleBundles(state.network);
      state.bundleId = availableBundles[0]?.id || null;
      renderNetworks();
      renderBundles();
      refreshPhoneError();
    });
    networkBox.appendChild(button);
  });
}

// Selecting a bundle only updates classes on the existing cards, so nothing is
// rebuilt under the pointer (rebuilding is what made the layout jump).
function markSelectedBundle() {
  bundleBox.querySelectorAll("[data-bundle-id]").forEach((card) => {
    const isSelected = card.dataset.bundleId === state.bundleId;
    card.classList.toggle("is-selected", isSelected);
    card.setAttribute("aria-pressed", String(isSelected));
  });
}

function openPurchaseDialog(network, bundle) {
  summary.textContent = `${network.name} · ${bundle.size} · GHS ${Number(bundle.priceGhs).toFixed(2)}${bundle.alwaysInstant ? " · Always Instant" : ""}`;
  errorEl.textContent = "";
  errorEl.dataset.phoneError = "";
  setPayingState(false);
  if (!dialog.open) dialog.showModal();
  nameInput.focus();
}

function renderBundles() {
  const network = currentNetwork();
  const bundles = visibleBundles(state.network);
  bundleBox.replaceChildren();
  bundleBox.dataset.network = state.network;
  picker.dataset.network = state.network;

  bundles.forEach((bundle) => {
    const card = document.createElement("button");
    card.type = "button";
    card.dataset.bundleId = bundle.id;
    card.className = `mtn-pick network-${state.network}`;
    card.setAttribute("aria-label", `Buy ${network.name} ${bundle.size} for GHS ${Number(bundle.priceGhs).toFixed(2)}`);
    card.addEventListener("click", () => {
      state.bundleId = bundle.id;
      markSelectedBundle();
      openPurchaseDialog(network, bundle);
    });

    const label = document.createElement("span");
    label.className = "mtn-pick__label";
    label.textContent = network.name;
    const size = document.createElement("strong");
    size.textContent = bundle.size;
    const price = document.createElement("span");
    price.className = "mtn-pick__price";
    price.textContent = `GHS ${Number(bundle.priceGhs).toFixed(2)}`;
    const eta = document.createElement("span");
    eta.className = "bundle-eta";
    eta.dataset.etaNetwork = state.network;
    eta.textContent = "~1-3 mins delivery";
    const cta = document.createElement("span");
    cta.className = "mtn-pick__cta";
    cta.textContent = "Buy this bundle";
    if (bundle.alwaysInstant) {
      const badge = document.createElement("span");
      badge.className = "always-instant";
      badge.textContent = bundle.badge || "Always Instant";
      card.append(label, size, badge, price, eta, cta);
    } else {
      card.append(label, size, price, eta, cta);
    }
    bundleBox.appendChild(card);
  });

  if (!bundles.length) {
    const emptyMessage = document.createElement("p");
    emptyMessage.className = "orders-message";
    emptyMessage.textContent = "No bundles are available for this network right now.";
    bundleBox.appendChild(emptyMessage);
  }

  markSelectedBundle();
  renderSpeedStrip();
}

function renderSpeedStrip() {
  const helpers = window.NimpatechDelivery;
  const strip = document.getElementById("checkout-speed-strip");
  if (!helpers || !strip) return;
  const networkAtRequest = state.network;
  helpers.loadSpeeds().then((speeds) => {
    // Ignore a late response if the customer has switched network in the meantime.
    if (networkAtRequest !== state.network) return;
    const speed = speeds[state.network];
    const label = speed?.label || "1–3 mins";
    strip.replaceChildren(helpers.createSpeedBadge(state.network, speed));
    bundleBox.querySelectorAll("[data-eta-network]").forEach((node) => {
      node.textContent = `~${label} delivery`;
    });
  });
}

function refreshPhoneError() {
  const helpers = window.NimpatechDelivery;
  if (!helpers) return "";
  const message = helpers.phoneNetworkError(phoneInput.value, currentNetwork());
  phoneInput.setAttribute("aria-invalid", String(Boolean(message)));
  if (message) {
    errorEl.textContent = message;
    errorEl.dataset.phoneError = "1";
  } else if (errorEl.dataset.phoneError) {
    errorEl.textContent = "";
    errorEl.dataset.phoneError = "";
  }
  return message;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function loadCatalog() {
  const response = await fetch("/api/catalog", { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Could not load bundles. Please refresh and try again.");
  state.catalog = await response.json();
  if (requestedNetwork && state.catalog.bundles[requestedNetwork]) state.network = requestedNetwork;
  if (requestedCategory) {
    // Jump to the first network that has bundles in the requested category.
    const match = state.catalog.networks.find((network) => visibleBundles(network.id).length);
    if (match && !visibleBundles(state.network).length) state.network = match.id;
  }
  const availableBundles = visibleBundles(state.network);
  state.bundleId = availableBundles.some((bundle) => bundle.id === requestedBundle)
    ? requestedBundle
    : availableBundles[0]?.id || null;
  renderNetworks();
  renderBundles();
}

phoneInput.addEventListener("input", () => {
  phoneInput.value = phoneInput.value.replace(/\D/g, "");
  refreshPhoneError();
});

document.getElementById("checkout-dialog-close").addEventListener("click", () => dialog.close());
document.getElementById("checkout-dialog-cancel").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
dialog.addEventListener("close", () => setPayingState(false));

// When the browser restores this page from the back/forward cache (for example
// after the customer presses Back from Paystack), clear the stuck "Starting…" state.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) setPayingState(false);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (payButton.disabled) return;
  if (!state.bundleId) {
    errorEl.textContent = "Choose a bundle to continue.";
    return;
  }
  errorEl.textContent = "";
  const phoneProblem = refreshPhoneError();
  if (phoneProblem) {
    phoneInput.focus();
    return;
  }
  if (!nameInput.value.trim()) {
    errorEl.textContent = "Enter your name to continue.";
    nameInput.focus();
    return;
  }
  setPayingState(true);

  try {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        network: state.network,
        bundleId: state.bundleId,
        buyerName: nameInput.value.trim(),
        phone: phoneInput.value.trim()
      })
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Checkout failed. Please try again.");
    if (!data.payment?.authorizationUrl) throw new Error("Secure payment is unavailable right now. Please try again.");
    window.location.assign(data.payment.authorizationUrl);
  } catch (error) {
    errorEl.textContent = error.message || "Checkout failed. Please try again.";
    setPayingState(false);
  }
});

loadCatalog().catch((error) => {
  bundleBox.replaceChildren();
  const message = document.createElement("p");
  message.className = "orders-message";
  message.textContent = error.message;
  bundleBox.appendChild(message);
});
