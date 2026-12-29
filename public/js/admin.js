const trackingScript = document.createElement("script"); trackingScript.src = "/js/tracking-dashboard.js"; document.head.appendChild(trackingScript);
const contentScript = document.createElement("script"); contentScript.src = "/js/admin-content.js"; document.head.appendChild(contentScript);
const loginPanel = document.getElementById("login-panel");
const dashboard = document.getElementById("dashboard");
const loginError = document.getElementById("login-error");
const dashboardError = document.getElementById("dashboard-error");
const logout = document.getElementById("logout");
const statusLabels = { awaiting_payment: "Attempted · unpaid", payment_failed: "Payment failed", processing: "Processing", paid_awaiting_delivery: "Awaiting delivery", delivered: "Delivered", delivery_failed: "Delivery failed", delivery_review: "Needs review", demo_pending: "Demo" };
statusLabels.paid = "Paid · queued";

function ensureRecruitmentPanel() {
  if (document.getElementById("recruitment-earnings-panel")) return;
  const panel = document.createElement("section");
  panel.className = "panel admin-table-panel";
  panel.id = "recruitment-earnings-panel";
  panel.innerHTML = '<div class="admin-table-tools"><div><h2>Tier 2 recruitment earnings</h2><p class="lead">The platform share of paid Tier 2 sign-ups. Showing the latest 500 entries.</p></div><button class="btn btn-ghost" type="button" id="refresh-recruitment-earnings">Refresh</button></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Tier 1 reseller</th><th>Tier 2 recruit</th><th>Platform share</th></tr></thead><tbody id="recruitment-earnings-body"></tbody></table></div><p class="error" id="recruitment-earnings-error"></p>';
  const pricePanel = document.querySelector(".price-panel");
  dashboard.insertBefore(panel, pricePanel?.nextSibling || null);
  document.getElementById("refresh-recruitment-earnings").addEventListener("click", () => loadRecruitmentEarnings());
}
async function loadRecruitmentEarnings() {
  ensureRecruitmentPanel();
  const errorNode = document.getElementById("recruitment-earnings-error");
  errorNode.textContent = "Loading...";
  const response = await fetch("/api/admin/recruitment-earnings");
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not load recruitment earnings.");
  document.getElementById("recruitment-earnings-body").innerHTML = (data.earnings || []).map((row) => `<tr><td>${formatDate(row.createdAt)}</td><td>${escapeHtml(row.reseller)}</td><td>${escapeHtml(row.recruit)}</td><td>GHS ${Number(row.amount || 0).toFixed(2)}</td></tr>`).join("") || '<tr><td colspan="4">No recruitment payments recorded yet.</td></tr>';
  errorNode.textContent = "";
}
function showDashboard() { loginPanel.hidden = true; dashboard.hidden = false; logout.hidden = false; if (!document.getElementById("agent-preview-link")) { const link = document.createElement("a"); link.id = "agent-preview-link"; link.className = "btn btn-ghost"; link.href = "/agents/dashboard?preview=1"; link.textContent = "Preview sub-agent store"; document.querySelector(".admin-overview").append(link); } if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); loadOrders(); loadPrices(); loadRecruitmentEarnings().catch((error) => { const node = document.getElementById("recruitment-earnings-error"); if (node) node.textContent = error.message; }); loadSiteSettings().catch((error) => { document.getElementById("settings-error").textContent = error.message; }); }
document.getElementById("login-form").addEventListener("submit", async (event) => { event.preventDefault(); loginError.textContent = ""; const response = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: document.getElementById("admin-email").value, password: document.getElementById("admin-password").value }) }); const data = await response.json(); if (!response.ok) { loginError.textContent = data.error || "Login failed."; return; } showDashboard(); });
document.getElementById("refresh").addEventListener("click", () => loadOrders().catch((error) => { dashboardError.textContent = error.message; }));
logout.addEventListener("click", async () => { await fetch("/api/admin/logout", { method: "POST" }); window.location.reload(); });

async function loadPrices() { const response = await fetch("/api/admin/prices"); const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not load prices."); document.getElementById("price-grid").innerHTML = data.prices.map((item) => `<form class="price-editor" data-bundle="${item.id}"><strong>${item.network.toUpperCase()} · ${item.size}</strong><label class="check"><input type="checkbox" name="available" ${item.available === false ? "" : "checked"}> Available on storefront</label><label>Customer price<input name="customerPriceGhs" type="number" min="0.01" step="0.01" value="${Number(item.customerPriceGhs ?? item.priceGhs).toFixed(2)}"></label><label>Reseller minimum<input name="resellerMinPriceGhs" type="number" min="0.01" step="0.01" value="${Number(item.resellerMinPriceGhs ?? item.priceGhs).toFixed(2)}"></label><button class="btn btn-ghost" type="submit">Save</button><small class="price-message"></small></form>`).join(""); document.querySelectorAll(".price-editor").forEach((form) => form.addEventListener("submit", async (event) => { event.preventDefault(); const message = form.querySelector(".price-message"); const response = await fetch("/api/admin/prices", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bundleId: form.dataset.bundle, customerPriceGhs: form.elements.customerPriceGhs.value, resellerMinPriceGhs: form.elements.resellerMinPriceGhs.value }) }); const result = await response.json(); if (response.ok) { const availability = await fetch(`/api/admin/bundles/${encodeURIComponent(form.dataset.bundle)}/availability`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ available: form.elements.available.checked }) }); if (!availability.ok) { message.textContent = "Price saved, availability failed"; return; } } message.textContent = response.ok ? "Saved" : result.error || "Failed"; })); }
document.getElementById("refresh-prices").addEventListener("click", () => loadPrices().catch((error) => { document.getElementById("price-error").textContent = error.message; }));
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character])); }
function formatDate(value) { return value ? new Date(value).toLocaleString("en-GH") : "—"; }
// Unpaid or already-delivered orders cannot be overridden; the server enforces the same rules.
function resendFailedButton(order) {
  if (!order.paymentPaid || order.status !== "delivery_failed") return "";
  if (order.source === "reseller") return `<button class="btn btn-ghost resend-order-btn" type="button" data-resend-agent-order-id="${escapeHtml(order.id)}">Resend to provider</button>`;
  return `<button class="btn btn-ghost resend-order-btn" type="button" data-resend-order-id="${escapeHtml(order.id)}">Resend to provider</button>`;
}

function confirmAgentPaymentButton(order) {
  if (order.source !== "reseller" || order.paymentPaid || !["awaiting_payment", "payment_failed"].includes(order.status)) return "";
  return `<button class="btn btn-ghost confirm-agent-payment-btn" type="button" data-confirm-agent-payment-id="${escapeHtml(order.id)}">Confirm paid + deliver</button>`;
}

function markDeliveredButton(order) {
  if (order.source === "reseller") {
    if (order.productGroup !== "checkers" || order.status !== "delivery_review") return "";
    return `<button class="btn btn-ghost mark-agent-delivered-btn" type="button" data-mark-agent-delivered-id="${escapeHtml(order.id)}">Mark checker delivered</button>`;
  }
  const blocked = ["delivered", "awaiting_payment", "payment_failed", "demo_pending"].includes(order.status);
  const reason = order.status === "delivered" ? "Already delivered" : blocked ? "Only paid orders can be marked delivered" : "Mark as delivered without sending data to the provider";
  return `<button class="btn btn-ghost mark-delivered-btn" type="button" data-order-id="${escapeHtml(order.id)}" ${blocked ? "disabled" : ""} title="${escapeHtml(reason)}">Mark as delivered</button>${order.manualOverrides ? `<small>Overridden ${Number(order.manualOverrides)}×</small>` : ""}`;
}
function etaText(order) {
  if (order.deliveredAt) return `Delivered ${formatDate(order.deliveredAt)}`;
  if (order.estimatedDeliveryAt) {
    const remaining = Math.max(0, Math.ceil((new Date(order.estimatedDeliveryAt).getTime() - Date.now()) / 60000));
    return remaining ? `Estimated in ${remaining} min` : "Expected shortly";
  }
  return order.estimatedMinutes ? `Estimated in about ${order.estimatedMinutes} min` : "Estimate unavailable";
}
function notifyDelivered(order) {
  const message = `Order ${order.orderReference} was delivered${order.deliveredAt ? ` at ${formatDate(order.deliveredAt)}` : ""}.`;
  dashboardError.textContent = message;
  if ("Notification" in window && Notification.permission === "granted") new Notification("Data bundle delivered", { body: message });
}
let previousDelivered = new Set();
let firstOrderLoad = true;
async function loadOrders() {
  dashboardError.textContent = "Loading...";
  const response = await fetch("/api/admin/activity");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load orders.");
  document.getElementById("admin-stats").innerHTML = Object.entries(data.summary).map(([key, value]) => `<article><span>${escapeHtml(statusLabels[key] || key)}</span><strong>${value}</strong></article>`).join("");
  document.getElementById("orders-body").innerHTML = data.orders.map((order) => `<tr><td>${formatDate(order.createdAt)}</td><td><strong>${escapeHtml(order.customerName || "Name not recorded")}</strong><small>${escapeHtml(order.phone)}</small></td><td>${escapeHtml(order.network)} · ${escapeHtml(order.size)}</td><td>GHS ${Number(order.priceGhs || 0).toFixed(2)}</td><td>${order.paymentPaid ? "Paid" : "Not paid"}</td><td><span class="status-pill ${escapeHtml(order.status)}">${escapeHtml(statusLabels[order.status] || order.status)}</span><small>${escapeHtml(order.deliveryStatus || "—")}</small>${order.deliveryMessage ? `<small>${escapeHtml(order.deliveryMessage)}</small>` : ""}<small>${escapeHtml(etaText(order))}</small></td><td><code>${escapeHtml(order.orderReference)}</code>${order.providerOrderReference ? `<small>Datamart: ${escapeHtml(order.providerOrderReference)}</small>` : ""}${order.providerTransactionReference ? `<small>Transaction: ${escapeHtml(order.providerTransactionReference)}</small>` : ""}</td><td>${resendFailedButton(order)}${markDeliveredButton(order)}</td></tr>`).join("");
  const ordersBody = document.getElementById("orders-body");
  const headingRow = ordersBody.closest("table").querySelector("thead tr");
  if (!headingRow.querySelector("[data-reseller-heading]")) {
    const heading = document.createElement("th");
    heading.dataset.resellerHeading = "true";
    heading.textContent = "Seller / store";
    headingRow.insertBefore(heading, headingRow.children[2]);
  }
  [...ordersBody.rows].forEach((row, index) => {
    const order = data.orders[index];
    const sellerCell = document.createElement("td");
    const seller = document.createElement("strong");
    seller.textContent = order.sellerStore || "Main storefront";
    const role = document.createElement("small");
    role.textContent = order.source === "reseller"
      ? `${order.sellerRole || "Reseller"}${order.sellerName ? ` · ${order.sellerName}` : ""}${order.uplineStore ? ` · under ${order.uplineStore}` : ""}`
      : "Website";
    sellerCell.append(seller, role);
    row.insertBefore(sellerCell, row.children[2]);
    const actions = row.lastElementChild;
    if (order.source === "reseller" && !order.paymentPaid && ["awaiting_payment", "payment_failed"].includes(order.status)) {
      actions.insertAdjacentHTML("beforeend", confirmAgentPaymentButton(order));
    }
  });

  const deliveredNow = new Set(data.orders.filter((order) => order.delivered).map((order) => order.id));
  if (!firstOrderLoad) data.orders.filter((order) => order.delivered && !previousDelivered.has(order.id)).forEach(notifyDelivered);
  previousDelivered = deliveredNow;
  firstOrderLoad = false;
  if (!dashboardError.textContent.startsWith("Order ")) dashboardError.textContent = "";

  document.querySelectorAll("[data-resend-order-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!window.confirm("Resend this paid failed order to the provider?")) return;
      button.disabled = true;
      button.textContent = "Resending…";
      try {
        const response = await fetch(`/api/admin/orders/${encodeURIComponent(button.dataset.resendOrderId)}/resend`, { method: "POST", headers: { "Content-Type": "application/json" } });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not resend order.");
        dashboardError.textContent = `Order resent successfully. Current status: ${statusLabels[result.order.status] || result.order.status}.`;
        await loadOrders();
      } catch (error) {
        dashboardError.textContent = error.message;
        button.disabled = false;
        button.textContent = "Resend to provider";
      }
    });
  });
  document.querySelectorAll("[data-resend-agent-order-id]").forEach((button) => button.addEventListener("click", async () => {
    if (!window.confirm("Resend this paid reseller delivery to Datamart?")) return;
    button.disabled = true;
    try {
      const response = await fetch(`/api/admin/agent-orders/${encodeURIComponent(button.dataset.resendAgentOrderId)}/resend`, { method: "POST", headers: { "Content-Type": "application/json" } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not resend reseller order.");
      dashboardError.textContent = result.deliveryError || `Reseller order status: ${statusLabels[result.order.status] || result.order.status}.`;
      await loadOrders();
    } catch (error) {
      dashboardError.textContent = error.message;
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-confirm-agent-payment-id]").forEach((button) => button.addEventListener("click", async () => {
    if (!window.confirm("Confirm that you checked Paystack and this reseller's payment succeeded. The system will send the bundle to the delivery provider.")) return;
    const note = window.prompt("Enter how you verified the successful Paystack payment.", "Verified successful payment in Paystack dashboard");
    if (!note) return;
    button.disabled = true;
    try {
      const response = await fetch(`/api/admin/agent-orders/${encodeURIComponent(button.dataset.confirmAgentPaymentId)}/confirm-paid`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not confirm reseller payment.");
      dashboardError.textContent = result.deliveryError || `Payment confirmed. Delivery status: ${statusLabels[result.order.status] || result.order.status}.`;
      await loadOrders();
    } catch (error) {
      dashboardError.textContent = error.message;
      button.disabled = false;
    }
  }));
  document.querySelectorAll("[data-mark-agent-delivered-id]").forEach((button) => button.addEventListener("click", async () => {
    if (!window.confirm("Confirm this paid result checker was sent to the customer?")) return;
    button.disabled = true;
    try {
      const response = await fetch(`/api/admin/agent-orders/${encodeURIComponent(button.dataset.markAgentDeliveredId)}/mark-delivered`, { method: "POST", headers: { "Content-Type": "application/json" } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not mark checker delivered.");
      dashboardError.textContent = "Result checker marked delivered.";
      await loadOrders();
    } catch (error) {
      dashboardError.textContent = error.message;
      button.disabled = false;
    }
  }));
}
document.getElementById("password-form").addEventListener("submit", async (event) => { event.preventDefault(); const message = document.getElementById("password-error"); const newPassword = document.getElementById("new-password").value; if (newPassword !== document.getElementById("confirm-password").value) { message.textContent = "New passwords do not match."; return; } const response = await fetch("/api/admin/password", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword: document.getElementById("current-password").value, newPassword }) }); const result = await response.json(); message.textContent = response.ok ? "Password updated successfully." : result.error || "Could not update password."; if (response.ok) event.target.reset(); });
setInterval(() => { if (!dashboard.hidden) loadOrders().catch((error) => { dashboardError.textContent = error.message; }); }, 30000);

// Apply the same MTN/Telecel/AirtelTigo identity to dynamically loaded admin rows.
const colorizeAdminNetworks = () => document.querySelectorAll("#orders-body td, .price-editor strong").forEach((element) => {
  const value = element.textContent.trim().toLowerCase();
  const network = value.includes("airteltigo") ? "airteltigo" : value.includes("telecel") ? "telecel" : value.startsWith("mtn") ? "mtn" : "";
  if (network) element.classList.add(`network-${network}`);
});
new MutationObserver(colorizeAdminNetworks).observe(document.body, { childList: true, subtree: true });
colorizeAdminNetworks();
const forgotPanel = document.getElementById("forgot-panel");
const resetPanel = document.getElementById("reset-panel");
const resetToken = new URLSearchParams(window.location.search).get("reset");
function showAuthPanel(panel) { loginPanel.hidden = panel !== loginPanel; forgotPanel.hidden = panel !== forgotPanel; resetPanel.hidden = panel !== resetPanel; }
document.getElementById("show-forgot").addEventListener("click", () => { document.getElementById("forgot-email").value = document.getElementById("admin-email").value; showAuthPanel(forgotPanel); });
document.getElementById("show-login").addEventListener("click", () => showAuthPanel(loginPanel));
document.getElementById("forgot-form").addEventListener("submit", async (event) => { event.preventDefault(); const message = document.getElementById("forgot-error"); message.textContent = "Sending..."; const response = await fetch("/api/admin/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: document.getElementById("forgot-email").value }) }); const result = await response.json(); message.textContent = response.ok ? result.message : result.error || "Could not send reset link."; });
document.getElementById("reset-form").addEventListener("submit", async (event) => { event.preventDefault(); const message = document.getElementById("reset-error"); const newPassword = document.getElementById("reset-password").value; if (newPassword !== document.getElementById("reset-confirm-password").value) { message.textContent = "Passwords do not match."; return; } const response = await fetch("/api/admin/reset-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: resetToken, newPassword }) }); const result = await response.json(); if (!response.ok) { message.textContent = result.error || "Could not reset password."; return; } showAuthPanel(loginPanel); showDashboard(); });
if (resetToken) showAuthPanel(resetPanel);

let activeOrderFilter = "all";
function applyOrderFilter() {
  document.querySelectorAll("#orders-body tr").forEach((row) => {
    const status = row.querySelector(".status-pill")?.className || "";
    const isDelivered = status.includes("delivered");
    const isFailed = status.includes("failed");
    const isPending = status.includes("processing") || status.includes("paid_awaiting_delivery") || status.includes("delivery_review");
    row.hidden = activeOrderFilter === "delivered" ? !isDelivered : activeOrderFilter === "failed" ? !isFailed : activeOrderFilter === "pending" ? !isPending : false;
  });
}
const orderFilterPanel = document.createElement("div");
orderFilterPanel.className = "panel status-filter-panel";
orderFilterPanel.innerHTML = '<div class="admin-table-tools"><h2>Order views</h2><span class="lead">Filter attempts by delivery status.</span></div><div class="admin-filter-buttons"><button class="btn btn-ghost active" data-order-filter="all" type="button">All attempts</button><button class="btn btn-ghost" data-order-filter="delivered" type="button">Delivered</button><button class="btn btn-ghost" data-order-filter="pending" type="button">Pending delivery</button><button class="btn btn-ghost" data-order-filter="failed" type="button">Failed</button></div>';
dashboard.insertBefore(orderFilterPanel, dashboard.querySelector(".admin-table-panel"));
orderFilterPanel.querySelectorAll("[data-order-filter]").forEach((button) => button.addEventListener("click", () => { activeOrderFilter = button.dataset.orderFilter; orderFilterPanel.querySelectorAll("[data-order-filter]").forEach((item) => item.classList.toggle("active", item === button)); applyOrderFilter(); }));
new MutationObserver(applyOrderFilter).observe(document.getElementById("orders-body"), { childList: true });

const resellerAccessPanel = document.createElement("div");
resellerAccessPanel.className = "panel reseller-access-panel";
resellerAccessPanel.innerHTML = '<h2>Register or activate reseller</h2><p class="lead">Enter a new person or an already registered customer. Existing accounts keep their sign-in email and are upgraded to active reseller status.</p><form id="admin-reseller-form"><label>Reseller email<input name="email" type="email" maxlength="160" required autocomplete="email"></label><label>Reseller name<input name="fullName" maxlength="120" required autocomplete="name"></label><label>Ghana phone number<input name="phone" inputmode="tel" required autocomplete="tel"></label><label>Reseller portal password<input name="password" type="password" minlength="8" required autocomplete="new-password"></label><p class="error" id="admin-reseller-error" role="status"></p><button class="primary" type="submit">Register / activate reseller</button><a id="admin-reseller-login" class="btn btn-ghost" href="/agents.html" hidden>Open reseller login</a></form>';
dashboard.appendChild(resellerAccessPanel);
document.getElementById("admin-reseller-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const message = document.getElementById("admin-reseller-error");
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  message.textContent = "Enabling reseller access...";
  const response = await fetch("/api/admin/reseller-access", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.fromEntries(new FormData(form)))
  });
  const result = await response.json();
  button.disabled = false;
  if (!response.ok) {
    message.textContent = result.error || "Could not enable reseller access.";
    return;
  }
  message.textContent = `Reseller access enabled for ${result.email}. Use the password above to sign in.`;
  document.getElementById("admin-reseller-login").hidden = false;
  form.elements.password.value = "";
});

const mashupPanel = document.createElement("div");
mashupPanel.className = "panel mashup-admin-panel";
mashupPanel.innerHTML = `<div class="admin-table-tools"><h2>Mashup packages</h2><button class="btn btn-ghost" type="button" id="refresh-mashups">Refresh</button></div><p class="lead">Add exact Mashup sizes and edit their customer/reseller prices in the bundle price panel.</p><form id="mashup-form" class="spin-config-form"><label>Package size<input name="size" maxlength="20" placeholder="e.g. 1.5GB" required></label><label>Customer price (GH₵)<input name="priceGhs" type="number" min="0.01" step="0.01" required></label><p class="error" id="mashup-message" role="status"></p><button class="primary" type="submit">Add Mashup package</button></form><div id="mashup-list"></div>`;
dashboard.appendChild(mashupPanel);

async function loadMashups() {
  const response = await fetch("/api/admin/mashups");
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not load Mashup packages.");
  document.getElementById("mashup-list").innerHTML = (data.mashups || []).map((item) => `<article class="banner-admin-row"><div><strong>${escapeHtml(item.size)}</strong><small>Customer price: GHS ${Number(item.priceGhs).toFixed(2)}</small></div><button class="btn btn-ghost" type="button" data-delete-mashup="${escapeHtml(item.id)}">Delete</button></article>`).join("") || "<p>No custom Mashup packages yet. Seeded Mashups are already in the price panel.</p>";
  document.querySelectorAll("[data-delete-mashup]").forEach((button) => button.addEventListener("click", async () => {
    const message = document.getElementById("mashup-message");
    const response = await fetch(`/api/admin/mashups/${encodeURIComponent(button.dataset.deleteMashup)}`, { method: "DELETE" });
    const result = await response.json().catch(() => ({}));
    message.textContent = response.ok ? "Mashup deleted." : result.error || "Could not delete Mashup.";
    if (response.ok) { await loadMashups(); await loadPrices(); }
  }));
}

document.getElementById("mashup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const message = document.getElementById("mashup-message");
  const values = Object.fromEntries(new FormData(form));
  const response = await fetch("/api/admin/mashups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
  const result = await response.json().catch(() => ({}));
  message.textContent = response.ok ? "Mashup package added." : result.error || "Could not add Mashup.";
  if (response.ok) { form.reset(); await loadMashups(); await loadPrices(); }
});
document.getElementById("refresh-mashups").addEventListener("click", () => loadMashups().catch((error) => { document.getElementById("mashup-message").textContent = error.message; }));
loadMashups().catch((error) => { document.getElementById("mashup-message").textContent = error.message; });

const settingsPanel = document.createElement("div");
settingsPanel.className = "panel site-settings-panel";
settingsPanel.innerHTML = '<h2>Site interface settings</h2><p class="lead">Update the public brand, support contact, announcement speed, and global theme.</p><form id="site-settings-form"><label>Site name<input name="siteName" maxlength="80" required></label><label>Tagline<input name="siteTagline" maxlength="160"></label><label>Homepage description<textarea name="siteDescription" maxlength="300" rows="3"></textarea></label><label>Support phone<input name="supportPhone" inputmode="tel" maxlength="15" required></label><label>WhatsApp number<input name="whatsappNumber" inputmode="tel" maxlength="15" required></label><label>Number under MTN verification (optional)<input name="verificationNumber" inputmode="tel" maxlength="15" placeholder="0241234567"></label><label>Announcement scroll duration (seconds; higher is slower)<input name="bannerScrollDurationSec" type="number" min="18" max="180" step="1" required></label><label>Global theme<select name="theme"><option value="yellow">Yellow + dark blue</option><option value="darkblue">Dark blue</option><option value="white">White</option><option value="black">Black</option></select></label><p class="error" id="settings-error"></p><button class="primary" type="submit">Save interface settings</button></form>';
dashboard.appendChild(settingsPanel);
async function loadSiteSettings() { const response = await fetch("/api/admin/settings"); const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not load site settings."); const form = document.getElementById("site-settings-form"); Object.entries(data).forEach(([key, value]) => { if (form.elements[key]) form.elements[key].value = value; }); }
loadSiteSettings().catch((error) => { document.getElementById("settings-error").textContent = error.message; });
document.getElementById("site-settings-form").addEventListener("submit", async (event) => { event.preventDefault(); const form = event.target; const response = await fetch("/api/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) }); const data = await response.json(); document.getElementById("settings-error").textContent = response.ok ? "Interface settings saved." : data.error || "Could not save settings."; });
fetch("/api/admin/session").then((response) => { if (response.ok && !resetToken) showDashboard(); }).catch(() => {});
