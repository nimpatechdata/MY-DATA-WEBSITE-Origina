const storePath = window.location.pathname.split("/").filter(Boolean);
const storeSlug = decodeURIComponent(storePath[1] || "");
const money = new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS", maximumFractionDigits: 2 });
const $ = (id) => document.getElementById(id);
const state = { store: null, groups: [], products: [], group: "mtn", selected: null };
const NETWORK_PREFIXES = {
  mtn: ["024", "025", "053", "054", "055", "059"],
  telecel: ["020", "050"],
  airteltigo: ["026", "027", "056", "057"]
};

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = String(text);
  return item;
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("233")) digits = `0${digits.slice(3)}`;
  return digits;
}

function groupNetwork(group) {
  if (["mashup", "instant"].includes(group)) return "mtn";
  return group;
}

function validatePhone(value, product) {
  const phone = normalizePhone(value);
  if (!/^0\d{9}$/.test(phone)) return "Enter a valid 10-digit Ghana mobile number.";
  const network = groupNetwork(product.group);
  const prefixes = NETWORK_PREFIXES[network];
  if (prefixes && !prefixes.includes(phone.slice(0, 3))) {
    const names = { mtn: "MTN", telecel: "Telecel", airteltigo: "AirtelTigo" };
    return `This number does not match a known ${names[network]} prefix.`;
  }
  return "";
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function setMessage(id, message, tone = "error") {
  const target = $(id);
  target.textContent = message || "";
  target.className = `rs-message${message ? ` is-${tone}` : ""}`;
}

function renderStatus() {
  const { store } = state;
  const badge = $("store-badge");
  badge.textContent = store.open ? "Store open" : "Store closed";
  badge.className = `rs-badge ${store.open ? "rs-badge--open" : "rs-badge--closed"}`;
  $("store-sub").textContent = store.open ? "Bundles delivered fast with secure checkout" : "This store is not taking new orders right now";
  $("store-closed").hidden = store.open;
  $("store-closed").textContent = store.open ? "" : (store.closedMessage || "This store is closed right now. Please check back soon.");
}

function lettermark(name) {
  return String(name || "S").trim().slice(0, 1).toUpperCase() || "S";
}

function setStoreIdentity() {
  const store = state.store;
  const mark = lettermark(store.name);
  const makeLogo = (alt) => {
    const image = document.createElement("img");
    image.src = store.logoUrl;
    image.alt = alt;
    image.addEventListener("error", () => image.replaceWith(document.createTextNode(mark)), { once: true });
    return image;
  };
  $("store-header-logo").replaceChildren(store.logoUrl ? makeLogo(`${store.name} logo`) : document.createTextNode(mark));
  $("store-logo").replaceChildren(store.logoUrl ? makeLogo(`${store.name} logo`) : document.createTextNode(mark));
  const safeMark = mark.replace(/[<&>]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#f2b800"/><text x="32" y="43" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="700" fill="#15213a">${safeMark}</text></svg>`;
  const icon = store.logoUrl || `data:image/svg+xml,${encodeURIComponent(svg)}`;
  $("store-favicon").href = icon;
  $("store-touch-icon").href = icon;
  $("store-header-name").textContent = store.name;
  $("store-header-brand").href = `/store/${encodeURIComponent(storeSlug)}`;
  document.title = `${store.name} | Data bundles`;
  document.querySelector('meta[name="description"]').content = store.customBio || `Buy data bundles from ${store.name}.`;
  $("store-bio").hidden = !store.customBio;
  $("store-bio").textContent = store.customBio || "";
  $("footer-store-name").textContent = store.name;
  $("footer-bio").hidden = !store.customBio;
  $("footer-bio").textContent = store.customBio || "";
  if (store.whatsapp) {
    const contact = $("footer-whatsapp");
    const digits = String(store.whatsapp).replace(/\D/g, "");
    contact.href = `https://wa.me/${digits}`;
    contact.textContent = `WhatsApp support · +${digits}`;
    contact.hidden = false;
  }
  const isTier1 = Number(store.tier) === 1;
  $("become-agent-header").hidden = !isTier1;
  $("become-agent-footer").hidden = !isTier1;
  $("agent-login-header").hidden = !isTier1;
  $("agent-login-footer").hidden = !isTier1;
  $("community-banner").hidden = !isTier1 || !store.whatsappGroupUrl;
  if (isTier1 && store.whatsappGroupUrl) $("community-banner").href = store.whatsappGroupUrl;
  $("signup-store-label").textContent = `Join ${store.name}`;
  $("signup-store-name").textContent = store.name;
  $("signup-store-logo").replaceChildren(store.logoUrl ? makeLogo(`${store.name} logo`) : document.createTextNode(mark));
  $("agent-login-store-label").textContent = `${store.name} reseller access`;
  $("login-store-name").textContent = store.name;
  $("login-store-logo").replaceChildren(store.logoUrl ? makeLogo(`${store.name} logo`) : document.createTextNode(mark));
  const loginReturnTo = `/store/${encodeURIComponent(storeSlug)}?agentLogin=1`;
  $("agent-login-forgot").href = `/forgot-password?returnTo=${encodeURIComponent(loginReturnTo)}`;
  const fee = Number(store.recruitFeeGhs || 0);
  $("signup-fee").textContent = fee === 0 ? "Registration is free. Your reseller storefront activates right away." : `One-time registration fee: ${money.format(fee)}.`;
}

function renderGroups() {
  const root = $("store-groups");
  root.replaceChildren();
  state.groups.forEach((group) => {
    const button = node("button", `rs-pill rs-network-pill--${group.id}`, group.label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(group.id === state.group));
    button.addEventListener("click", () => {
      state.group = group.id;
      renderGroups();
      renderProducts();
    });
    root.appendChild(button);
  });
}

function renderProducts() {
  const root = $("store-products");
  root.replaceChildren();
  const products = state.products.filter((product) => product.group === state.group);
  $("store-empty").hidden = products.length > 0;
  products.forEach((product) => {
    const card = node("article", `rs-product rs-product--${product.group}`);
    if (product.badge) card.appendChild(node("span", "rs-product__badge", product.badge));
    card.appendChild(node("strong", "rs-product__size", product.sizeLabel || product.size));
    if (product.validity) card.appendChild(node("span", "rs-product__meta", product.validity));
    card.appendChild(node("strong", "rs-product__price", money.format(Number(product.priceGhs))));
    const buy = node("button", "rs-btn rs-btn--primary rs-btn--block", state.store.open ? "Buy bundle" : "Store closed");
    buy.type = "button";
    buy.disabled = !state.store.open;
    buy.addEventListener("click", () => openCheckout(product));
    card.appendChild(buy);
    root.appendChild(card);
  });
}

function openCheckout(product) {
  state.selected = product;
  $("buy-product").textContent = `${product.networkName} · ${product.sizeLabel || product.size}`;
  $("buy-price").textContent = money.format(Number(product.priceGhs));
  $("buy-phone-help").textContent = product.group === "checkers" ? "Enter a valid Ghana mobile number for order updates." : `Use a Ghana number with a ${product.networkName} prefix.`;
  $("buy-phone-help").className = "rs-help";
  $("buy-form").reset();
  $("buy-message").textContent = "";
  $("buy-dialog").showModal();
}

function showTrackResult(orders) {
  const root = $("track-results");
  root.replaceChildren();
  orders.forEach((order) => {
    const item = node("article", "rs-track-item");
    const title = node("strong", "", `${order.networkName} · ${order.product}`);
    const statusLabels = {
      delivered: "Delivered",
      paid_awaiting_delivery: "Processing",
      paid: "Processing",
      delivery_review: "Processing",
      delivery_failed: "Failed",
      awaiting_payment: "Awaiting payment",
      payment_failed: "Payment failed"
    };
    const status = node("span", `rs-status rs-status--${order.status === "delivered" ? "ok" : order.status === "delivery_failed" || order.status === "payment_failed" ? "bad" : "wait"}`, statusLabels[order.status] || "Processing");
    const ref = node("small", "", `Order ${order.id}`);
    const detail = node("small", "", order.message || "Order status updated.");
    const date = node("small", "", new Date(order.createdAt).toLocaleString("en-GH", { dateStyle: "medium", timeStyle: "short" }));
    item.append(title, status, ref);
    if (order.customerName) item.appendChild(node("small", "", order.customerName));
    item.append(detail, date);
    root.appendChild(item);
  });
}

async function trackOrder(value) {
  const lookup = String(value || "").trim();
  if (!lookup) {
    setMessage("track-message", "Enter the phone number or order ID you used at checkout.");
    return;
  }
  setMessage("track-message", "Looking up your order…", "info");
  $("track-results").replaceChildren();
  try {
    const result = await api(`/api/stores/${encodeURIComponent(storeSlug)}/track`, {
      method: "POST",
      body: JSON.stringify({ lookup })
    });
    setMessage("track-message", "Order status updated.", "success");
    showTrackResult(result.orders || []);
  } catch (error) {
    setMessage("track-message", error.message);
  }
}

async function submitCheckout(event) {
  event.preventDefault();
  if (!state.selected || !state.store.open) return;
  const form = event.currentTarget;
  const phone = normalizePhone(form.elements.phone.value);
  const phoneError = validatePhone(phone, state.selected);
  if (phoneError) {
    $("buy-phone-help").textContent = phoneError;
    $("buy-phone-help").className = "rs-help rs-phone-error";
    return;
  }
  $("buy-phone-help").textContent = state.selected.group === "checkers" ? "Enter a valid Ghana mobile number for order updates." : `Use a Ghana number with a ${state.selected.networkName} prefix.`;
  $("buy-phone-help").className = "rs-help";
  const button = $("buy-submit");
  button.disabled = true;
  button.textContent = "Starting secure checkout…";
  setMessage("buy-message", "");
  try {
    const result = await api(`/api/stores/${encodeURIComponent(storeSlug)}/checkout`, {
      method: "POST",
      body: JSON.stringify({
        bundleId: state.selected.bundleId,
        customerName: form.elements.customerName.value.trim(),
        phone
      })
    });
    window.location.assign(result.authorizationUrl);
  } catch (error) {
    setMessage("buy-message", error.message);
    button.disabled = false;
    button.textContent = "Pay securely";
  }
}

async function confirmReturnedPayment() {
  const params = new URLSearchParams(window.location.search);
  const orderId = params.get("orderId");
  const reference = params.get("reference");
  if (!orderId || !reference) return;
  $("payment-result").hidden = false;
  try {
    const result = await api(`/api/stores/${encodeURIComponent(storeSlug)}/orders/confirm`, {
      method: "POST",
      body: JSON.stringify({ orderId, reference })
    });
    $("payment-title").textContent = result.order.status === "delivered" ? "Bundle delivered" : "Payment received";
    $("payment-message").textContent = result.order.message;
    $("payment-order").textContent = `Order ID: ${result.order.id}`;
  } catch (error) {
    $("payment-title").textContent = "Checking your payment";
    $("payment-message").textContent = error.message;
    $("payment-order").textContent = orderId ? `Order ID: ${orderId}` : "";
  }
  const clean = new URL(window.location.href);
  clean.searchParams.delete("orderId");
  clean.searchParams.delete("reference");
  clean.searchParams.delete("trxref");
  window.history.replaceState({}, "", `${clean.pathname}${clean.search}${clean.hash}`);
}

async function confirmReturnedMembership() {
  const params = new URLSearchParams(window.location.search);
  const reference = params.get("membershipReference");
  if (!reference) return;
  $("payment-result").hidden = false;
  $("payment-title").textContent = "Confirming your reseller registration...";
  $("payment-message").textContent = "Your payment is being verified.";
  try {
    const result = await api("/api/agents/membership/confirm", { method: "POST", body: JSON.stringify({ reference }) });
    $("payment-title").textContent = "Your store is ready";
    $("payment-message").textContent = `Your reseller storefront is active. Open ${result.storeName || "your store"} or continue to your dashboard.`;
    const token = sessionStorage.getItem("nimpatech-agent-token");
    if (token) window.setTimeout(() => window.location.assign("/agent-dashboard.html"), 900);
    else {
      const button = node("button", "rs-btn rs-btn--primary", "Sign in to your dashboard");
      button.type = "button";
      button.addEventListener("click", openAgentLogin);
      $("payment-order").replaceChildren(button);
    }
  } catch (error) {
    $("payment-title").textContent = "Payment still being confirmed";
    $("payment-message").textContent = error.message;
  }
  params.delete("membershipReference");
  params.delete("reference");
  params.delete("trxref");
  window.history.replaceState({}, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}${window.location.hash}`);
}

async function loginAgent(email, password) {
  const result = await api("/api/agents/login", { method: "POST", body: JSON.stringify({ email, password }) });
  sessionStorage.setItem("nimpatech-agent-token", result.accessToken);
  return result;
}

async function submitAgentLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $("agent-login-submit");
  button.disabled = true;
  $("agent-login-retry").hidden = true;
  setMessage("agent-login-message", "", "info");
  try {
    const result = await loginAgent(form.elements.email.value.trim(), form.elements.password.value);
    if (result.membershipPending) {
      setMessage("agent-login-message", "Your reseller registration still needs payment confirmation.", "info");
      $("agent-login-retry").hidden = false;
      return;
    }
    $("agent-login-dialog").close();
    window.location.assign("/agent-dashboard.html");
  } catch (error) {
    setMessage("agent-login-message", error.message);
  } finally {
    button.disabled = false;
  }
}

async function submitAgentSignup(event) {
  event.preventDefault();
  if (Number(state.store?.tier) !== 1) return;
  const form = event.currentTarget;
  const fields = Object.fromEntries(new FormData(form));
  const button = $("agent-signup-submit");
  button.disabled = true;
  button.textContent = "Creating your store...";
  setMessage("agent-signup-message", "", "info");
  try {
    const result = await api("/api/agents/enroll", {
      method: "POST",
      body: JSON.stringify({ ...fields, referrerSlug: state.store.slug })
    });
    sessionStorage.removeItem("nimpatech-agent-token");
    try { await loginAgent(fields.email, fields.password); } catch (_error) { /* Account registration and payment can continue; sign-in remains available after activation. */ }
    if (result.activated) {
      $("agent-signup-dialog").close();
      if (sessionStorage.getItem("nimpatech-agent-token")) window.location.assign("/agent-dashboard.html");
      else openAgentLogin();
      return;
    }
    window.location.assign(result.authorizationUrl);
  } catch (error) {
    setMessage("agent-signup-message", error.message);
    button.disabled = false;
    button.textContent = "Continue to payment";
  }
}

async function loadStore() {
  try {
    const result = await api(`/api/stores/${encodeURIComponent(storeSlug)}`);
    state.store = result.store;
    state.groups = result.groups || [];
    state.products = result.products || [];
    $("store-name").textContent = state.store.name;
    $("store-announce").hidden = !state.store.announcement;
    $("store-announce").textContent = state.store.announcement || "";
    setStoreIdentity();
    const params = new URLSearchParams(window.location.search);
    if (params.get("join") === "1" && Number(state.store.tier) === 1) {
      $("agent-signup-dialog").showModal();
    } else if (params.get("agentLogin") === "1" && Number(state.store.tier) === 1) {
      openAgentLogin();
    }
    if (state.store.whatsapp) {
      const fab = $("whatsapp-fab");
      fab.href = `https://wa.me/${String(state.store.whatsapp).replace(/\D/g, "")}`;
      fab.hidden = false;
    }
    renderStatus();
    renderGroups();
    renderProducts();
    await confirmReturnedPayment();
    await confirmReturnedMembership();
  } catch (error) {
    $("store-name").textContent = "Store unavailable";
    $("store-sub").textContent = error.message;
    $("store-badge").textContent = "Unavailable";
    $("store-badge").className = "rs-badge rs-badge--closed";
    $("store-products").replaceChildren();
    $("store-empty").hidden = false;
    $("store-empty").textContent = error.message;
  }
}

$("buy-close").addEventListener("click", () => $("buy-dialog").close());
$("buy-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("buy-form").addEventListener("submit", submitCheckout);
$("become-agent-header").addEventListener("click", () => $("agent-signup-dialog").showModal());
$("become-agent-footer").addEventListener("click", () => $("agent-signup-dialog").showModal());
const openAgentLogin = () => {
  $("agent-login-form").reset();
  $("agent-login-retry").hidden = true;
  setMessage("agent-login-message", "", "info");
  $("agent-login-dialog").showModal();
};
$("agent-login-header").addEventListener("click", openAgentLogin);
$("agent-login-footer").addEventListener("click", openAgentLogin);
$("agent-login-close").addEventListener("click", () => $("agent-login-dialog").close());
$("agent-login-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("agent-login-form").addEventListener("submit", submitAgentLogin);
$("agent-login-retry").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await api("/api/agents/membership/retry", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionStorage.getItem("nimpatech-agent-token")}` },
      body: JSON.stringify({})
    });
    window.location.assign(result.authorizationUrl);
  } catch (error) {
    setMessage("agent-login-message", error.message);
    button.disabled = false;
  }
});
$("agent-signup-close").addEventListener("click", () => $("agent-signup-dialog").close());
$("agent-signup-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("agent-signup-form").addEventListener("submit", submitAgentSignup);
$("track-form").addEventListener("submit", (event) => {
  event.preventDefault();
  trackOrder(event.currentTarget.elements.lookup.value);
});
$("store-mode-toggle").addEventListener("click", () => window.NimpatechColorMode?.toggle());

loadStore();
