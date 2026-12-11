const customerSessionKey = "nimpatech-customer-session";
const Session = window.NimpatechCustomerSession;
const signinPanel = document.getElementById("signin-panel");
const signupPanel = document.getElementById("signup-panel");
const signedInPanel = document.getElementById("signed-in-panel");
const signinTab = document.getElementById("signin-tab");
const signupTab = document.getElementById("signup-tab");

function getCustomerSession() {
  return Session.getSession();
}

function setMessage(id, message, success = false) {
  const element = document.getElementById(id);
  element.textContent = message;
  element.classList.toggle("is-success", success);
}

function showTab(tab) {
  const signin = tab === "signin";
  signinPanel.hidden = !signin;
  signupPanel.hidden = signin;
  signinTab.classList.toggle("is-active", signin);
  signupTab.classList.toggle("is-active", !signin);
  signinTab.setAttribute("aria-selected", String(signin));
  signupTab.setAttribute("aria-selected", String(!signin));
}

function showSignedIn(user) {
  document.querySelector(".account-tabs").hidden = true;
  signinPanel.hidden = true;
  signupPanel.hidden = true;
  signedInPanel.hidden = false;
  document.getElementById("signed-in-name").textContent = `Welcome, ${user.name}`;
  document.getElementById("signed-in-email").textContent = user.email;
  loadCustomerOrders();
}

let customerOrders = [];
function customerDeliveryTime(order) {
  const helpers = window.NimpatechDelivery;
  if (!helpers) return "—";
  const seconds = helpers.elapsedSeconds(order);
  if (seconds === null) return "—";
  return order.status === "delivered" ? helpers.deliveredInText(order) : `In progress · ${helpers.formatClock(seconds)}`;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}
let recentFilter = "all";
function renderCustomerOrders() {
  const target = document.getElementById("customer-orders-list");
  const visible = customerOrders.filter((order) => recentFilter === "all" || order.badge?.key === recentFilter);
  target.innerHTML = visible.length ? visible.map((order) => `<article class="customer-order"><div><strong>${escapeHtml(order.package || "Data bundle")} · <span class="network-${escapeHtml(order.network || "")}">${escapeHtml(order.network || "Network")}</span>${order.alwaysInstant ? ' <span class="always-instant">Always Instant</span>' : ""}</strong><small>Recipient ${escapeHtml(order.recipient || "")} · ${new Date(order.createdAt).toLocaleString()}</small></div><span class="order-badge order-badge--${escapeHtml(order.badge?.key || "processing")}">${escapeHtml(order.badge?.label || "Processing")}</span><strong class="customer-order-amount">GHS ${Number(order.amountGhs || 0).toFixed(2)}</strong><strong class="customer-order-time">${escapeHtml(customerDeliveryTime(order))}</strong><code title="Reference ID">${escapeHtml(order.reference)}</code></article>`).join("") : '<p class="account-message">No orders match this view.</p>';
}
let recentSearchTimer = null;
async function loadCustomerOrders() {
  if (!getCustomerSession()?.accessToken) return;
  const query = document.getElementById("recent-orders-search")?.value.trim() || "";
  const response = await Session.authFetch(`/api/customers/orders${query ? `?q=${encodeURIComponent(query)}` : ""}`);
  if (!response) return;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) { document.getElementById("customer-orders-message").textContent = result.error || "Could not load your orders."; return; }
  document.getElementById("customer-orders-message").textContent = "";
  customerOrders = result.orders || [];
  if (!customerOrders.length) document.getElementById("customer-orders-message").textContent = query ? "No orders from this account match that search." : "No orders are linked to this account yet. Orders you place while signed in appear here.";
  renderCustomerOrders();
}
document.getElementById("recent-orders-search").addEventListener("input", () => {
  clearTimeout(recentSearchTimer);
  recentSearchTimer = setTimeout(() => loadCustomerOrders().catch(() => {}), 300);
});
document.querySelectorAll("[data-order-filter]").forEach((button) => button.addEventListener("click", () => {
  recentFilter = button.dataset.orderFilter;
  document.querySelectorAll("[data-order-filter]").forEach((item) => item.classList.toggle("is-active", item === button));
  renderCustomerOrders();
}));

async function submitAccountForm(event, endpoint, messageId) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type=submit]");
  submit.disabled = true;
  setMessage(messageId, "Working...");
  try {
    const body = Object.fromEntries(new FormData(form));
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    // Email already registered: send them to Sign In with the email filled in.
    if (response.status === 409 && result.code === "email_exists") {
      setMessage(messageId, result.error);
      showTab("signin");
      document.getElementById("signin-email").value = result.email || body.email || "";
      document.getElementById("signin-password").focus();
      setMessage("signin-message", "This email already has an account. Enter your password to sign in.", true);
      return;
    }
    if (!response.ok) throw new Error(result.error || "Could not complete this request.");
    // Account created but not signed in yet: continue to Sign In with the email filled in.
    if (result.created) {
      showTab("signin");
      document.getElementById("signin-email").value = result.email || body.email || "";
      setMessage("signin-message", "Your account is ready. Enter your password to sign in.", true);
      return;
    }
    Session.saveSession(result);
    const destination = nextDestination();
    if (destination) { window.location.href = destination; return; }
    showSignedIn(result.user);
  } catch (error) {
    setMessage(messageId, error.message);
  } finally {
    submit.disabled = false;
  }
}

signinTab.addEventListener("click", () => showTab("signin"));
signupTab.addEventListener("click", () => showTab("signup"));
document.getElementById("signin-form").addEventListener("submit", (event) => submitAccountForm(event, "/api/customers/login", "signin-message"));
document.getElementById("signup-form").addEventListener("submit", (event) => submitAccountForm(event, "/api/customers/signup", "signup-message"));
document.getElementById("signout-button").addEventListener("click", () => { Session.clearSession(); window.location.reload(); });

function nextDestination() {
  const next = new URLSearchParams(window.location.search).get("next") || "";
  return next.startsWith("/") && !next.startsWith("//") ? next : null;
}

const existingSession = getCustomerSession();
if (existingSession?.user) showSignedIn(existingSession.user);
else if (window.location.hash === "#signup") showTab("signup");
setInterval(() => { if (!signedInPanel.hidden) { renderCustomerOrders(); loadCustomerOrders().catch(() => {}); } }, 15_000);
setInterval(() => { if (!signedInPanel.hidden && customerOrders.length) renderCustomerOrders(); }, 1_000);
