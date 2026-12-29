// Sub-agent dashboard. Builds every row with DOM methods, never innerHTML, so customer text cannot inject markup.
const accessToken = sessionStorage.getItem("nimpatech-agent-token");
const previewMode = new URLSearchParams(window.location.search).get("preview") === "1";
const moneyFormat = new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS", maximumFractionDigits: 2 });
const SVG_NS = "http://www.w3.org/2000/svg";
const ORDER_STATUS = {
  awaiting_payment: ["Awaiting payment", "wait"],
  payment_failed: ["Payment failed", "bad"],
  paid: ["Paid", "wait"],
  paid_awaiting_delivery: ["Awaiting delivery", "wait"],
  delivered: ["Delivered", "ok"],
  delivery_failed: ["Failed", "bad"],
  delivery_review: ["Needs support", "hold"]
};
const WITHDRAWAL_STATUS = { pending: ["Pending", "wait"], paid: ["Paid", "ok"], rejected: ["Rejected", "bad"] };
const LEDGER_LABEL = {
  sale_profit: "Sale profit",
  downline_commission: "Sub-reseller commission",
  recruit_fee: "Sign-up fee from a recruit",
  recruitment_commission: "Recruitment commission (50%)",
  wallet_topup: "Wallet top-up",
  withdrawal: "Withdrawal requested",
  withdrawal_refund: "Withdrawal returned",
  adjustment: "Adjustment"
};
const state = {
  data: null,
  group: "mtn",
  period: "7d",
  ordersLoaded: false,
  withdrawalsLoaded: false,
  networkLoaded: false,
  verifiedMomo: null
};
const $ = (id) => document.getElementById(id);

function money(value) {
  return moneyFormat.format(Number(value || 0));
}

// Small DOM builder: el("p", { class: "x" }, "text", childNode)
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function cell(label, content, className = "") {
  return el("td", { "data-label": label, class: className }, content);
}

function setMessage(id, text, tone = "error") {
  const node = $(id);
  node.textContent = text || "";
  node.classList.toggle("is-error", tone === "error" && Boolean(text));
  node.classList.toggle("is-success", tone === "success" && Boolean(text));
  node.classList.toggle("is-info", tone === "info" && Boolean(text));
}

function flash(text, tone = "error") {
  setMessage("dash-message", text, tone);
  if (text && tone === "success") setTimeout(() => setMessage("dash-message", "", "success"), 4000);
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function loadPlatformSupportWidget() {
  if (document.getElementById("agent-platform-support-script")) return;
  const script = document.createElement("script");
  script.id = "agent-platform-support-script";
  script.src = "/js/support-widget.js";
  document.body.append(script);
}

function renderParentReseller(data) {
  const { profile, parentReseller } = data;
  const isTier2 = Number(profile.tier) === 2;
  document.body.dataset.agentTier = String(profile.tier || 1);
  const card = $("parent-reseller-card");
  card.hidden = !isTier2;
  $("mobile-parent-store-link").hidden = !isTier2 || !parentReseller?.storeUrl;
  $("mobile-parent-support-link").hidden = !isTier2 || !parentReseller?.storeWhatsapp;
  if (!isTier2) {
    $("dashboard-footer").textContent = "NImpatech data bundles · Reseller dashboard";
    loadPlatformSupportWidget();
    return;
  }

  const parentName = parentReseller?.storeName || "Your reseller";
  const ownerName = parentReseller?.fullName || "";
  const storeUrl = parentReseller?.storeUrl || "";
  const digits = String(parentReseller?.storeWhatsapp || "").replace(/\D/g, "");
  const mark = String(parentName).trim().match(/[A-Za-z0-9]/)?.[0].toUpperCase() || "R";
  $("parent-reseller-name").textContent = parentName;
  $("parent-reseller-owner").textContent = ownerName && ownerName !== parentName ? ownerName : "Your main reseller";
  $("parent-reseller-mark").textContent = mark;

  const storeLink = $("parent-store-link");
  storeLink.hidden = !storeUrl;
  storeLink.href = storeUrl || "#";
  $("mobile-parent-store-link").href = storeUrl || "#";
  $("mobile-parent-store-name").textContent = `${parentName} store`;
  const supportLink = $("parent-support-link");
  supportLink.hidden = !digits;
  supportLink.href = digits ? `https://wa.me/${digits}` : "#";
  $("parent-support-number").textContent = digits ? `+${digits}` : "";
  $("mobile-parent-support-link").href = digits ? `https://wa.me/${digits}` : "#";
  $("mobile-parent-support-label").textContent = digits ? `WhatsApp support · +${digits}` : "Parent reseller support";

  const brandLink = $("dashboard-brand-link");
  const brandName = $("dashboard-brand-name");
  const brandLogo = $("dashboard-brand-logo");
  brandName.textContent = parentName;
  brandLink.href = storeUrl || data.store.url || "#";
  brandLogo.alt = `${parentName} logo`;
  const safeMark = mark.replace(/[<&>]/g, "");
  brandLogo.src = parentReseller?.storeLogoUrl || `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#f2b800"/><text x="32" y="43" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="700" fill="#15213a">${safeMark}</text></svg>`)}`;
  brandLogo.onerror = () => {
    brandLogo.onerror = null;
    brandLogo.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#f2b800"/><text x="32" y="43" text-anchor="middle" font-family="Arial,sans-serif" font-size="34" font-weight="700" fill="#15213a">${safeMark}</text></svg>`)}`;
  };

  const headerStoreLink = $("header-store-link");
  headerStoreLink.hidden = !storeUrl || previewMode;
  headerStoreLink.href = storeUrl || "#";
  headerStoreLink.textContent = "Parent reseller store";
  headerStoreLink.title = `Open ${parentName}`;

  $("dashboard-footer").textContent = `${parentName} · Reseller dashboard`;
  document.title = `${profile.storeName || "Reseller"} dashboard`;
}

function setView(name) {
  document.querySelectorAll(".rs-tab[data-view]").forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.view === name));
  });
  const menuToggle = $("mobile-menu-toggle");
  menuToggle.setAttribute("aria-pressed", String(name === "storefront" || name === "network"));
  menuToggle.setAttribute("aria-expanded", "false");
  $("mobile-menu-panel").hidden = true;
  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== name;
  });
  if (name === "orders" && !state.ordersLoaded && !previewMode) loadOrders();
  if (name === "payouts" && !state.withdrawalsLoaded && !previewMode) loadWithdrawals();
  if (name === "network" && !state.networkLoaded && !previewMode) loadNetwork();
}

// ---- Hero and metrics --------------------------------------------------------
const STATUS_BADGES = {
  open: ["Store open", "rs-badge--open"],
  owner_closed: ["Store closed", "rs-badge--closed"],
  admin_closed: ["Store paused", "rs-badge--paused"],
  network_closed: ["Store paused", "rs-badge--paused"],
  upline_inactive: ["Paused by your reseller", "rs-badge--paused"],
  inactive: ["Membership pending", "rs-badge--closed"]
};

function renderHero(data) {
  const { profile, store } = data;
  const first = String(profile.fullName || "there").split(" ")[0];
  $("agent-greeting").textContent = `${greeting()}, ${first}`;
  $("hero-eyebrow").textContent = profile.tier === 1 ? "Main reseller" : "Sub-agent reseller";
  $("brand-role").textContent = profile.tier === 1 ? "Main reseller" : "Reseller";
  if (Number(profile.tier) === 1) {
    $("dashboard-brand-name").textContent = "NImpatech";
    $("dashboard-brand-logo").src = "/img/logo.svg";
    $("dashboard-brand-logo").alt = "NImpatech logo";
    $("dashboard-brand-link").href = "/";
  }
  $("hero-store-name").textContent = `${store.name || profile.fullName} · storefront`;

  const tierBadge = $("tier-badge");
  tierBadge.hidden = true;

  let [label, tone] = STATUS_BADGES[store.reason] || (store.open ? STATUS_BADGES.open : STATUS_BADGES.owner_closed);
  if (profile.membershipStatus === "suspended") [label, tone] = ["Account suspended", "rs-badge--closed"];
  const badge = $("store-status-badge");
  badge.className = `rs-badge ${tone}`;
  badge.textContent = label;

  const notice = $("store-notice");
  const noticeText = store.open ? "" : (store.message || profile.storeClosedMessage || "");
  notice.hidden = !noticeText;
  notice.textContent = noticeText ? `Customers see: "${noticeText}"` : "";

  const brandedStoreLink = $("store-link");
  brandedStoreLink.textContent = store.url && !String(store.url).startsWith("Preview") ? (store.name || "Your store") : "Preview store";
  brandedStoreLink.href = store.url && !previewMode ? store.url : "#";
  brandedStoreLink.setAttribute("aria-disabled", String(!store.url || previewMode));
  $("copy-store-link").disabled = previewMode || !store.url;
  if (!previewMode && store.url) $("header-store-link").href = store.url;
  $("header-store-link").hidden = previewMode || !store.url;
  $("header-store-link").target = "_blank";
}

function renderMetrics(data) {
  const { metrics } = data;
  $("m-wallet").textContent = money(data.profile.walletBalance);
  $("m-orders-today").textContent = String(metrics.todayOrders);
  const failedToday = Number(metrics.todayFailedOrders || 0);
  $("m-orders-sub").textContent = `${metrics.todaySuccessfulOrders || 0} successful · ${metrics.todayPendingOrders || 0} pending / processing${failedToday ? ` · ${failedToday} failed` : ""}`;
  $("m-profit").textContent = money(metrics.netProfit);
  $("m-profit-sub").textContent = metrics.pendingProfit > 0 ? `${money(metrics.pendingProfit)} waiting for delivery` : "Credited after delivery";
  const trendText = (value) => value === "new" ? "New today" : value === "flat" ? "No change vs yesterday" : `${Number(value) > 0 ? "↑" : "↓"} ${Math.abs(Number(value))}% vs yesterday`;
  $("orders-trend").textContent = trendText(metrics.ordersTrend);
  $("profit-trend").textContent = trendText(metrics.profitTrend);
  $("m-store-status").textContent = data.store.open ? "Open" : data.profile.storeOpen === false ? "Closed" : "Paused";
  $("m-store-sub").textContent = data.store.open ? "Accepting customer orders" : (data.store.message || "Not accepting new orders");
  $("wallet-available").textContent = money(metrics.withdrawable);
  $("wallet-pending").textContent = money(metrics.pendingPayouts);
  $("wallet-minimum").textContent = `Minimum withdrawal ${money(metrics.minimumWithdrawalGhs)}`;
}

function renderProductMix(items = []) {
  const root = $("product-mix");
  root.replaceChildren();
  const maximum = Math.max(1, ...items.map((item) => Number(item.orders || 0)));
  items.forEach((item) => {
    const count = Number(item.orders || 0);
    const row = el("div", { class: `rs-mix-row rs-mix-row--${item.id}` },
      el("div", { class: "rs-mix-row__top" }, el("strong", {}, item.label), el("span", {}, `${count} order${count === 1 ? "" : "s"}`)),
      el("div", { class: "rs-mix-row__track", role: "progressbar", "aria-label": `${item.label} delivered orders`, "aria-valuemin": "0", "aria-valuemax": String(maximum), "aria-valuenow": String(count) },
        el("span", { style: `width:${Math.max(0, Math.min(100, (count / maximum) * 100))}%` }))
    );
    root.appendChild(row);
  });
}

// ---- Chart -------------------------------------------------------------------
function niceCeiling(value) {
  if (value <= 0) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 2, 2.5, 5, 10];
  const normalised = value / magnitude;
  const step = steps.find((candidate) => candidate >= normalised) || 10;
  return step * magnitude;
}

function drawChart(points) {
  const svg = $("chart");
  svg.replaceChildren();
  const width = 720;
  const height = 260;
  const left = 52;
  const right = 12;
  const top = 14;
  const bottom = 30;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const peak = Math.max(0, ...points.map((point) => Math.max(point.sales, point.profit)));
  const max = niceCeiling(peak);
  const band = plotWidth / Math.max(points.length, 1);
  const yFor = (value) => top + plotHeight - (value / max) * plotHeight;
  const xCenter = (index) => left + band * index + band / 2;

  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (max / 4) * tick;
    const y = yFor(value);
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", left);
    line.setAttribute("x2", width - right);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("class", "grid");
    svg.appendChild(line);
    const label = document.createElementNS(SVG_NS, "text");
    label.setAttribute("x", left - 8);
    label.setAttribute("y", y + 4);
    label.setAttribute("text-anchor", "end");
    label.textContent = value >= 1000 ? `${Math.round(value / 100) / 10}k` : String(Math.round(value));
    svg.appendChild(label);
  }

  const labelEvery = points.length > 8 ? 2 : 1;
  points.forEach((point, index) => {
    const barWidth = Math.min(34, band * 0.56);
    const barHeight = (point.sales / max) * plotHeight;
    const bar = document.createElementNS(SVG_NS, "rect");
    bar.setAttribute("x", xCenter(index) - barWidth / 2);
    bar.setAttribute("y", top + plotHeight - barHeight);
    bar.setAttribute("width", barWidth);
    bar.setAttribute("height", Math.max(barHeight, 0));
    bar.setAttribute("rx", 4);
    bar.setAttribute("class", "bar");
    bar.dataset.index = String(index);
    svg.appendChild(bar);
    if (index % labelEvery === 0) {
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", xCenter(index));
      text.setAttribute("y", height - 8);
      text.setAttribute("text-anchor", "middle");
      text.textContent = point.label;
      svg.appendChild(text);
    }
  });

  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${xCenter(index)},${yFor(point.profit)}`).join(" ");
  const line = document.createElementNS(SVG_NS, "path");
  line.setAttribute("d", path);
  line.setAttribute("class", "line");
  svg.appendChild(line);
  points.forEach((point, index) => {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", xCenter(index));
    dot.setAttribute("cy", yFor(point.profit));
    dot.setAttribute("r", 3.5);
    dot.setAttribute("class", "dot");
    svg.appendChild(dot);
  });

  // Hover or tap shows the exact figures for a day or week.
  const tip = $("chart-tip");
  const show = (index) => {
    const point = points[index];
    if (!point) return;
    tip.replaceChildren(
      el("strong", {}, point.label),
      el("div", {}, `Sales ${money(point.sales)}`),
      el("div", {}, `Profit ${money(point.profit)}`),
      el("div", {}, `${point.orders} order${point.orders === 1 ? "" : "s"}`)
    );
    tip.hidden = false;
    tip.style.left = `${(xCenter(index) / width) * 100}%`;
    tip.style.top = "0px";
    svg.querySelectorAll(".bar").forEach((bar) => bar.classList.toggle("is-focus", Number(bar.dataset.index) === index));
  };
  const hide = () => {
    tip.hidden = true;
    svg.querySelectorAll(".bar").forEach((bar) => bar.classList.remove("is-focus"));
  };
  const indexFromEvent = (event) => {
    const box = svg.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    return Math.min(points.length - 1, Math.max(0, Math.floor((x - left) / band)));
  };
  svg.onpointermove = (event) => show(indexFromEvent(event));
  svg.onpointerdown = (event) => show(indexFromEvent(event));
  svg.onpointerleave = hide;
}

async function loadChart(period = state.period) {
  state.period = period;
  document.querySelectorAll("[data-period]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.period === period));
  });
  if (previewMode) {
    setMessage("chart-message", "Sales charts appear once a live sub-agent account has sales.", "info");
    drawChart(Array.from({ length: period === "30d" ? 30 : 7 }, (_, index) => ({ label: String(index + 1), sales: 0, profit: 0, orders: 0 })));
    return;
  }
  try {
    const series = await apiRequest(`/api/agents/analytics?period=${period}`);
    setMessage("chart-message", "");
    drawChart(series.points);
  } catch (error) {
    setMessage("chart-message", error.message);
  }
}

// ---- Pricing -----------------------------------------------------------------
function renderGroupPills(container, groups, active, onPick) {
  container.replaceChildren();
  groups.forEach((group) => {
    const button = el("button", {
      class: "rs-pill",
      type: "button",
      role: "tab",
      "aria-selected": String(group.id === active),
      onclick: () => onPick(group.id)
    }, group.label);
    container.appendChild(button);
  });
}

function renderPricing() {
  const groups = state.data.groups;
  const items = state.data.catalog.filter((item) => item.group === state.group);
  renderGroupPills($("group-pills"), groups, state.group, (id) => {
    state.group = id;
    renderPricing();
  });
  const body = $("pricing-body");
  body.replaceChildren();
  $("pricing-empty").hidden = items.length > 0;
  items.forEach((item) => body.appendChild(pricingRow(item)));
}

function pricingRow(item) {
  const input = el("input", {
    type: "number",
    min: Number(item.baseCost).toFixed(2),
    step: "0.01",
    inputmode: "decimal",
    value: item.salePrice === null ? "" : Number(item.salePrice).toFixed(2),
    placeholder: "Set price",
    "aria-label": `${item.networkName} ${item.size} selling price`,
    disabled: previewMode || !item.available
  });
  const note = el("small", { class: "rs-help" }, item.belowCost ? "Below your cost. Raise it to sell." : "");
  const profit = el("strong", { class: "num" });
  const save = el("button", { class: "rs-btn rs-btn--small rs-btn--primary", type: "button", disabled: true }, "Save");
  const sell = el("button", { class: "rs-btn rs-btn--small", type: "button", disabled: previewMode || item.salePrice === null || !item.available }, "Sell now");
  const clear = el("button", { class: "rs-btn rs-btn--small rs-btn--danger", type: "button", disabled: previewMode || item.salePrice === null }, "Remove");
  const message = el("small", { class: "rs-help", role: "status" });

  const paint = () => {
    const raw = input.value.trim();
    const value = Number(raw);
    const valid = raw !== "" && Number.isFinite(value) && value >= Number(item.baseCost);
    const currentPrice = item.salePrice === null || item.salePrice === undefined ? null : Number(item.salePrice);
    const changed = raw === ""
      ? currentPrice !== null
      : currentPrice === null || !Number.isFinite(currentPrice) || Math.abs(value - currentPrice) > 0.001;
    if (!valid) {
      profit.textContent = raw === "" ? "—" : "Below cost";
      profit.className = raw === "" ? "num" : "num rs-loss";
    } else {
      const margin = value - Number(item.baseCost);
      profit.textContent = money(margin);
      profit.className = margin > 0 ? "num rs-profit" : "num rs-muted";
    }
    note.textContent = raw !== "" && !valid ? `Must be at least ${money(item.baseCost)}.` : (item.belowCost ? "Below your cost. Raise it to sell." : "");
    save.disabled = previewMode || !valid || !changed;
  };
  input.addEventListener("input", paint);
  paint();

  save.addEventListener("click", async () => {
    save.disabled = true;
    message.textContent = "";
    try {
      const result = await apiRequest("/api/agents/prices", {
        method: "PUT",
        body: JSON.stringify({ bundleId: item.bundleId, salePrice: Number(input.value) })
      });
      item.salePrice = result.salePrice;
      item.belowCost = false;
      item.profit = result.profit;
      sell.disabled = previewMode || !item.available;
      clear.disabled = previewMode;
      message.textContent = "Saved";
      message.className = "rs-help rs-profit";
      paint();
    } catch (error) {
      message.textContent = error.message;
      message.className = "rs-help rs-loss";
      save.disabled = false;
    }
  });
  clear.addEventListener("click", async () => {
    clear.disabled = true;
    try {
      await apiRequest("/api/agents/prices", { method: "PUT", body: JSON.stringify({ bundleId: item.bundleId, salePrice: null }) });
      item.salePrice = null;
      input.value = "";
      sell.disabled = true;
      clear.disabled = true;
      message.textContent = "Removed from your store";
      message.className = "rs-help";
      paint();
    } catch (error) {
      message.textContent = error.message;
      message.className = "rs-help rs-loss";
      clear.disabled = false;
    }
  });
  sell.addEventListener("click", () => openSaleDialog(item, Number(input.value) || item.salePrice));

  const productCell = cell("Product", [
    el("strong", {}, item.size),
    el("small", { class: "rs-help", style: "display:block" }, `${item.networkName} · ${item.validity}`),
    item.badge ? el("span", { class: "rs-product__badge" }, item.badge) : null,
    !item.available ? el("small", { class: "rs-loss", style: "display:block" }, "Currently unavailable") : null
  ]);
  const baseCell = cell("Base cost", [
    el("strong", {}, money(item.baseCost)),
    el("small", { class: "rs-help", style: "display:block" }, state.data.profile.tier === 2 ? "Your reseller's price" : "Admin base cost")
  ], "num");
  const priceCell = cell("Your selling price", [input, note], "rs-table__wide");
  const profitCell = cell("Profit per sale", profit, "num");
  const actionCell = cell("Actions", [save, sell, clear, message], "rs-table__actions");
  return el("tr", {}, productCell, baseCell, priceCell, profitCell, actionCell);
}

function openSaleDialog(item, price) {
  if (!item || previewMode) return;
  state.sale = item;
  const dialog = $("sale-dialog");
  const priceValue = Number(price || item.salePrice || 0);
  $("sale-title").textContent = `${item.networkName} · ${item.size}`;
  $("sale-price-text").textContent = money(priceValue);
  $("sale-profit-text").textContent = money(priceValue - Number(item.baseCost));
  $("sale-message").textContent = "";
  $("sale-form").reset();
  dialog.showModal();
}

// ---- Orders ------------------------------------------------------------------
function statusBadge(order) {
  let [label, tone] = ORDER_STATUS[order.status] || [String(order.status || "Pending").replaceAll("_", " "), "wait"];
  if (order.status === "delivery_review" && order.group === "checkers") label = "Manual delivery";
  return el("span", { class: `rs-status rs-status--${tone === "ok" ? "ok" : tone === "bad" ? "bad" : tone === "hold" ? "hold" : "wait"}` }, label);
}

function renderOrders(orders) {
  const body = $("orders-body");
  body.replaceChildren();
  $("orders-empty").hidden = orders.length > 0;
  orders.forEach((order) => {
    const when = new Date(order.createdAt).toLocaleString("en-GH", { dateStyle: "medium", timeStyle: "short" });
    const issue = order.issue ? el("small", { class: "rs-loss" }, order.issue) : null;
    body.appendChild(el("tr", {},
      cell("Order", [el("strong", { title: order.id }, order.id.slice(0, 8))]),
      cell("Customer", [el("strong", {}, order.phone), el("small", {}, order.customerName || "")]),
      cell("Product", [el("strong", {}, `${order.networkName} · ${order.sizeLabel}`), issue]),
      cell("Price", money(order.salePrice), "num"),
      cell("Profit", order.profit === null ? el("span", { class: "rs-muted" }, "Pending") : el("span", { class: "rs-profit" }, money(order.profit)), "num"),
      cell("Date", when),
      cell("Status", statusBadge(order))
    ));
  });
}

function orderQuery() {
  const params = new URLSearchParams();
  const q = $("orders-q").value.trim();
  const group = $("orders-group").value;
  const status = $("orders-status").value;
  if (q) params.set("q", q);
  if (group) params.set("group", group);
  if (status) params.set("status", status);
  return params.toString();
}

async function loadOrders() {
  try {
    const query = orderQuery();
    const result = await apiRequest(`/api/agents/orders${query ? `?${query}` : ""}`);
    state.ordersLoaded = true;
    renderOrders(result.orders);
  } catch (error) {
    flash(error.message);
  }
}

let orderSearchTimer = null;
function populateOrderGroups() {
  const select = $("orders-group");
  const current = select.value;
  select.replaceChildren(el("option", { value: "" }, "All products"));
  state.data.groups.forEach((group) => select.appendChild(el("option", { value: group.id }, group.label)));
  select.value = current;
}

// ---- Payouts -----------------------------------------------------------------
function renderLedger(entries) {
  const body = $("ledger-body");
  body.replaceChildren();
  $("ledger-empty").hidden = entries.length > 0;
  entries.forEach((entry) => {
    const amount = Number(entry.amount);
    body.appendChild(el("tr", {},
      cell("Date", new Date(entry.created_at).toLocaleString("en-GH", { dateStyle: "medium", timeStyle: "short" })),
      cell("Description", [el("strong", {}, LEDGER_LABEL[entry.entry_type] || entry.entry_type), entry.note && entry.entry_type !== "recruitment_commission" ? el("small", { class: "rs-help", style: "display:block" }, entry.note) : null]),
      cell("Amount", el("span", { class: amount >= 0 ? "rs-profit" : "rs-loss" }, `${amount >= 0 ? "+" : "−"}${money(Math.abs(amount))}`), "num")
    ));
  });
}

async function loadWithdrawals() {
  try {
    const result = await apiRequest("/api/agents/withdrawals");
    state.withdrawalsLoaded = true;
    const body = $("withdrawals-body");
    body.replaceChildren();
    $("withdrawals-empty").hidden = result.withdrawals.length > 0;
    result.withdrawals.forEach((row) => {
      const [label, tone] = WITHDRAWAL_STATUS[row.status] || [row.status, "wait"];
      body.appendChild(el("tr", {},
        cell("Requested", new Date(row.requestedAt).toLocaleDateString("en-GH", { dateStyle: "medium" })),
        cell("Account", [el("strong", {}, row.accountName), el("small", { class: "rs-help", style: "display:block" }, `${row.number} · ${networkLabel(row.network)}`)]),
        cell("Amount", money(row.amount), "num"),
        cell("Status", el("span", { class: `rs-status rs-status--${tone}` }, label)),
        cell("Reference", row.payoutReference || "—")
      ));
    });
  } catch (error) {
    flash(error.message);
  }
}

function networkLabel(network) {
  return { mtn: "MTN MoMo", telecel: "Telecel Cash", airteltigo: "AT Money" }[network] || network;
}

function openWithdrawDialog() {
  const balance = Number(state.data.metrics.withdrawable);
  const minimum = Number(state.data.metrics.minimumWithdrawalGhs);
  const form = $("withdraw-form");
  form.reset();
  state.verifiedMomo = null;
  $("withdraw-summary").hidden = false;
  $("verified-name").textContent = "Not verified yet";
  $("withdraw-balance").textContent = money(balance);
  form.elements.amount.min = minimum.toFixed(2);
  form.elements.amount.max = balance.toFixed(2);
  setMessage("withdraw-message", balance < minimum ? `You need at least ${money(minimum)} to request a withdrawal.` : "", "info");
  updateWithdrawSubmit();
  $("withdraw-dialog").showModal();
}

function updateWithdrawSubmit() {
  const form = $("withdraw-form");
  const amount = Number(form.elements.amount.value);
  const balance = Number(state.data.metrics.withdrawable);
  const minimum = Number(state.data.metrics.minimumWithdrawalGhs);
  const ok = Boolean(state.verifiedMomo) && amount >= minimum && amount <= balance;
  $("withdraw-submit").disabled = previewMode || !ok;
}

async function verifyMomo() {
  const form = $("withdraw-form");
  const number = form.elements.number.value.trim();
  const network = form.elements.network.value;
  state.verifiedMomo = null;
  updateWithdrawSubmit();
  setMessage("withdraw-message", "Checking the account name…", "info");
  try {
    const result = await apiRequest(`/api/agents/momo/verify?network=${encodeURIComponent(network)}&number=${encodeURIComponent(number)}`);
    if (!result.verified) {
      $("verified-name").textContent = "Not found";
      setMessage("withdraw-message", "We could not verify that account name. Check the number and network, then try again.");
      return;
    }
    state.verifiedMomo = { network, number, accountName: result.accountName };
    $("verified-name").textContent = result.accountName;
    setMessage("withdraw-message", "Account verified. Enter an amount to continue.", "success");
    updateWithdrawSubmit();
  } catch (error) {
    setMessage("withdraw-message", error.message);
  }
}

// ---- Storefront settings -----------------------------------------------------
function renderStorefront(data) {
  const { profile } = data;
  const form = $("store-form");
  form.elements.storeName.value = profile.storeName || profile.fullName || "";
  form.elements.whatsapp.value = profile.storeWhatsapp ? `0${String(profile.storeWhatsapp).slice(3)}` : "";
  form.elements.customBio.value = profile.customBio || "";
  form.elements.announcement.value = profile.storeAnnouncement || "";
  form.elements.whatsappGroupUrl.value = profile.whatsappGroupUrl || "";
  $("whatsapp-group-row").hidden = profile.tier !== 1;
  form.elements.whatsappGroupUrl.disabled = previewMode || profile.tier !== 1;
  $("closed-message-input").value = profile.storeClosedMessage || "";
  $("announcement-count").textContent = `${form.elements.announcement.value.length} / 240`;
  $("closed-count").textContent = `${$("closed-message-input").value.length} / 160`;
  $("store-open-toggle").checked = profile.storeOpen !== false;
  $("store-open-label").textContent = profile.storeOpen !== false ? "Your store is open" : "Your store is closed";
  if (profile.storeLogoUrl) {
    const preview = $("logo-preview");
    preview.replaceChildren(el("img", { src: profile.storeLogoUrl, alt: "" }));
  }
  if (previewMode) {
    form.querySelectorAll("input, textarea, button").forEach((control) => { control.disabled = true; });
    $("store-open-toggle").disabled = true;
    $("save-closed-message").disabled = true;
    $("logo-file").disabled = true;
  }
}

// ---- Tier 1 network ----------------------------------------------------------
async function loadNetwork() {
  state.networkLoaded = true;
  try {
    const downlines = await apiRequest("/api/agents/downlines");
    renderDownlines(downlines.downlines);
  } catch (error) {
    setMessage("downlines-message", error.message);
  }
}

function renderDownlines(rows) {
  const body = $("downlines-body");
  body.replaceChildren();
  $("downlines-empty").hidden = rows.length > 0;
  rows.forEach((row) => {
    const active = row.status === "active";
    const toggle = el("input", { type: "checkbox", checked: active, "aria-label": `${active ? "Suspend" : "Activate"} ${row.storeName}`, disabled: previewMode });
    const label = el("span", { class: active ? "rs-profit" : "rs-loss" }, active ? "Active" : "Suspended");
    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      try {
        const result = await apiRequest(`/api/agents/downlines/${encodeURIComponent(row.userId)}/status`, {
          method: "PUT",
          body: JSON.stringify({ active: toggle.checked })
        });
        const isActive = result.status === "active";
        label.textContent = isActive ? "Active" : "Suspended";
        label.className = isActive ? "rs-profit" : "rs-loss";
        setMessage("downlines-message", isActive ? `${row.storeName} is active again.` : `${row.storeName} is suspended. Their storefront is closed.`, "success");
      } catch (error) {
        toggle.checked = !toggle.checked;
        setMessage("downlines-message", error.message);
      } finally {
        toggle.disabled = previewMode;
      }
    });
    const storeUrl = row.storeSlug ? `/store/${encodeURIComponent(row.storeSlug)}` : null;
    body.appendChild(el("tr", {},
      cell("Store", [el("strong", {}, row.storeName), storeUrl ? el("a", { class: "rs-help", href: storeUrl, target: "_blank", rel: "noopener", style: "display:block" }, storeUrl) : null]),
      cell("Contact", [el("strong", {}, row.phone), el("small", { class: "rs-help", style: "display:block" }, row.email || "")]),
      cell("Total orders", String(row.totalOrders), "num"),
      cell("Profit for you", el("span", { class: "rs-profit" }, money(row.profitGenerated)), "num"),
      cell("Status", label),
      cell("Access", el("label", { class: "rs-switch" }, toggle, el("span", { class: "rs-switch__track", "aria-hidden": "true" })))
    ));
  });
}

function renderWholesale() {
  const groups = state.wholesaleGroups || [];
  renderGroupPills($("wholesale-pills"), groups, state.wholesaleGroup, (id) => {
    state.wholesaleGroup = id;
    renderWholesale();
  });
  const body = $("wholesale-body");
  body.replaceChildren();
  state.wholesale.filter((item) => item.group === state.wholesaleGroup).forEach((item) => body.appendChild(wholesaleRow(item)));
}

function wholesaleRow(item) {
  const input = el("input", {
    type: "number",
    min: Number(item.adminCost).toFixed(2),
    step: "0.01",
    value: item.wholesalePrice === null ? "" : Number(item.wholesalePrice).toFixed(2),
    placeholder: Number(item.adminCost).toFixed(2),
    "aria-label": `${item.networkName} ${item.size} wholesale price`,
    disabled: previewMode
  });
  const margin = el("strong", { class: "num" });
  const save = el("button", { class: "rs-btn rs-btn--small rs-btn--primary", type: "button", disabled: true }, "Save");
  const clear = el("button", { class: "rs-btn rs-btn--small", type: "button", disabled: previewMode || item.wholesalePrice === null }, "Use admin cost");
  const message = el("small", { class: "rs-help", role: "status" });
  const paint = () => {
    const value = Number(input.value);
    const valid = input.value !== "" && Number.isFinite(value) && value >= Number(item.adminCost);
    margin.textContent = valid ? money(value - Number(item.adminCost)) : "—";
    margin.className = valid && value > Number(item.adminCost) ? "num rs-profit" : "num";
    save.disabled = previewMode || !valid || (item.wholesalePrice !== null && Math.abs(value - item.wholesalePrice) < 0.001) || (item.wholesalePrice === null && value === Number(item.adminCost));
    if (!valid && input.value !== "") message.textContent = `Must be at least ${money(item.adminCost)}.`;
    else if (valid) message.textContent = "";
  };
  input.addEventListener("input", paint);
  paint();
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      const result = await apiRequest("/api/agents/wholesale", {
        method: "PUT",
        body: JSON.stringify({ bundleId: item.bundleId, wholesalePrice: Number(input.value) })
      });
      item.wholesalePrice = result.wholesalePrice;
      item.effectiveWholesale = result.effectiveWholesale;
      clear.disabled = previewMode;
      message.textContent = "Saved";
      message.className = "rs-help rs-profit";
      paint();
    } catch (error) {
      message.textContent = error.message;
      message.className = "rs-help rs-loss";
      save.disabled = false;
    }
  });
  clear.addEventListener("click", async () => {
    clear.disabled = true;
    try {
      await apiRequest("/api/agents/wholesale", { method: "PUT", body: JSON.stringify({ bundleId: item.bundleId, wholesalePrice: null }) });
      item.wholesalePrice = null;
      item.effectiveWholesale = Number(item.adminCost);
      input.value = "";
      message.textContent = "Back to admin cost";
      message.className = "rs-help";
      paint();
    } catch (error) {
      message.textContent = error.message;
      message.className = "rs-help rs-loss";
      clear.disabled = false;
    }
  });
  return el("tr", {},
    cell("Product", [el("strong", {}, item.size), el("small", { class: "rs-help", style: "display:block" }, item.networkName)]),
    cell("Admin cost", money(item.adminCost), "num"),
    cell("Wholesale price", input, "rs-table__wide"),
    cell("Your margin per sale", margin, "num"),
    cell("Actions", [save, clear, message], "rs-table__actions")
  );
}

// ---- Loading and wiring ------------------------------------------------------
function renderAll(data) {
  state.data = data;
  const isTier1 = data.profile.tier === 1;
  $("pricing-base-heading").textContent = isTier1 ? "Admin base cost" : "Reseller base price";
  $("pricing-cost-note").textContent = isTier1
    ? "Your price is also the base price for your sub-resellers. Your margin is credited after delivery."
    : "Your reseller's saved price is your base. Any amount you add above it is your profit after delivery.";
  renderHero(data);
  renderParentReseller(data);
  renderMetrics(data);
  renderProductMix(data.productMix || []);
  if (!state.group || !data.groups.some((group) => group.id === state.group)) state.group = data.groups[0]?.id || "mtn";
  renderPricing();
  populateOrderGroups();
  renderLedger(data.walletEntries || []);
  renderStorefront(data);
  renderOrders(data.orders || []);
  state.ordersLoaded = true;

  $("tab-network").hidden = !isTier1;
  $("mobile-network-link").hidden = !isTier1;
  $("recruit-link").textContent = data.network.recruitUrl || "Recruitment is available to main resellers.";
  $("copy-recruit-link").disabled = previewMode || !data.network.recruitUrl;
  if (isTier1) {
    $("recruit-fee-form").elements.recruitFeeGhs.value = Number(data.profile.recruitFeeGhs || 0).toFixed(2);
    $("manual-downline-note").textContent = Number(data.profile.recruitFeeGhs || 0) > 0
      ? "Manual setup is available for free recruitment. Share your registration link to collect the configured sign-up fee."
      : "Set up an account and branded storefront for a new sub-agent.";
  }
  if (previewMode) {
    document.querySelectorAll("[data-view-panel] input, [data-view-panel] button, [data-view-panel] select, [data-view-panel] textarea").forEach((control) => {
      if (!control.classList.contains("rs-tab")) control.disabled = true;
    });
    $("open-withdraw").disabled = true;
    $("tab-network").hidden = false;
  }
}

async function loadDashboard() {
  if (previewMode) {
    try {
      const response = await fetch("/api/admin/agent-preview");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Admin sign-in is required to preview the sub-agent store.");
      const banner = el("aside", { class: "rs-note rs-note--warn", role: "status" }, "Admin preview · sample data only. Nothing you change here is saved.");
      document.getElementById("dashboard-main").prepend(banner);
      $("agent-signout").textContent = "Back to admin";
      renderAll(data);
      loadChart("daily");
    } catch (error) {
      window.location.replace(`/admin?previewError=${encodeURIComponent(error.message)}`);
    }
    return;
  }
  if (!accessToken) {
    window.location.replace("/agents.html#login");
    return;
  }
  try {
    const data = await apiRequest("/api/agents/dashboard");
    renderAll(data);
    loadChart(state.period);
    const topupReference = new URLSearchParams(window.location.search).get("topup");
    if (topupReference) {
      try {
        const funded = await apiRequest("/api/agents/wallet/topups/confirm", {
          method: "POST",
          body: JSON.stringify({ reference: topupReference })
        });
        flash(`${money(funded.amount)} added to your wallet.`, "success");
        const refreshed = await apiRequest("/api/agents/dashboard");
        renderAll(refreshed);
        setView("payouts");
      } catch (error) {
        flash(error.message, "info");
      } finally {
        const url = new URL(window.location.href);
        url.searchParams.delete("topup");
        url.searchParams.delete("reference");
        url.searchParams.delete("trxref");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      }
    }
  } catch (error) {
    flash(error.message);
    if (error.status === 401 || error.status === 403) {
      sessionStorage.removeItem("nimpatech-agent-token");
      window.location.replace("/agents.html#login");
    }
  }
}

document.querySelectorAll(".rs-tab[data-view]").forEach((tab) => tab.addEventListener("click", () => setView(tab.dataset.view)));
$("mobile-menu-toggle").addEventListener("click", () => {
  const panel = $("mobile-menu-panel");
  const open = panel.hidden;
  panel.hidden = !open;
  $("mobile-menu-toggle").setAttribute("aria-expanded", String(open));
});
document.querySelectorAll("[data-menu-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.menuView)));
$("mobile-signout").addEventListener("click", () => $("agent-signout").click());
$("open-tier1-prices").addEventListener("click", () => setView("pricing"));
document.querySelectorAll("[data-period]").forEach((button) => button.addEventListener("click", () => loadChart(button.dataset.period)));
const sidebarToggle = $("sidebar-toggle");
function setSidebarCollapsed(collapsed) {
  $("dashboard-main").querySelector(".rs-workspace").classList.toggle("is-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "Expand navigation" : "Collapse navigation");
  sidebarToggle.firstChild.textContent = collapsed ? "Expand menu " : "Collapse menu ";
  try { localStorage.setItem("nimpatech-dashboard-sidebar", collapsed ? "collapsed" : "open"); } catch {}
}
try { setSidebarCollapsed(localStorage.getItem("nimpatech-dashboard-sidebar") === "collapsed"); } catch {}
sidebarToggle.addEventListener("click", () => {
  const collapsed = !$("dashboard-main").querySelector(".rs-workspace").classList.contains("is-collapsed");
  setSidebarCollapsed(collapsed);
});

$("copy-store-link").addEventListener("click", async () => {
  const link = state.data?.store?.url || "";
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    flash("Store link copied. Share it on WhatsApp.", "success");
  } catch {
    flash("Select the link above and copy it.", "info");
  }
});
$("copy-recruit-link").addEventListener("click", async () => {
  const link = $("recruit-link").textContent;
  try {
    await navigator.clipboard.writeText(link);
    setMessage("recruit-message", "Recruitment link copied.", "success");
  } catch {
    setMessage("recruit-message", "Select the link above and copy it.", "info");
  }
});

$("orders-refresh").addEventListener("click", () => loadOrders());
["orders-group", "orders-status"].forEach((id) => $(id).addEventListener("change", () => loadOrders()));
$("orders-q").addEventListener("input", () => {
  clearTimeout(orderSearchTimer);
  orderSearchTimer = setTimeout(() => loadOrders(), 350);
});

$("open-withdraw").addEventListener("click", () => openWithdrawDialog());
$("open-downline").addEventListener("click", () => {
  setMessage("downline-message", "");
  $("downline-dialog").showModal();
});
$("downline-close").addEventListener("click", () => $("downline-dialog").close());
$("downline-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("open-fund-wallet").addEventListener("click", () => {
  setMessage("fund-message", "");
  $("fund-dialog").showModal();
});
$("fund-close").addEventListener("click", () => $("fund-dialog").close());
$("fund-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("fund-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $("fund-submit");
  const amount = Number(form.elements.amount.value);
  if (!Number.isFinite(amount) || amount < 10 || amount > 5000) {
    setMessage("fund-message", "Enter an amount from GHS 10 to GHS 5,000.");
    return;
  }
  submit.disabled = true;
  submit.textContent = "Opening secure checkout…";
  setMessage("fund-message", "");
  try {
    const result = await apiRequest("/api/agents/wallet/topups", {
      method: "POST",
      body: JSON.stringify({ amount })
    });
    window.location.assign(result.authorizationUrl);
  } catch (error) {
    setMessage("fund-message", error.message);
    submit.disabled = false;
    submit.textContent = "Continue to Paystack";
  }
});
$("withdraw-close").addEventListener("click", () => $("withdraw-dialog").close());
$("withdraw-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("withdraw-form").addEventListener("input", (event) => {
  if (["amount"].includes(event.target.name)) updateWithdrawSubmit();
  if (["network", "number"].includes(event.target.name)) {
    state.verifiedMomo = null;
    $("verified-name").textContent = "Not verified yet";
    updateWithdrawSubmit();
  }
});
$("verify-momo").addEventListener("click", () => verifyMomo());
$("withdraw-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.verifiedMomo) return;
  const form = event.currentTarget;
  const submit = $("withdraw-submit");
  submit.disabled = true;
  setMessage("withdraw-message", "");
  try {
    const result = await apiRequest("/api/agents/withdrawals", {
      method: "POST",
      body: JSON.stringify({
        amount: Number(form.elements.amount.value),
        network: state.verifiedMomo.network,
        number: state.verifiedMomo.number
      })
    });
    $("withdraw-dialog").close();
    flash(`Withdrawal of ${money(result.amount)} sent for review to ${result.accountName}.`, "success");
    state.withdrawalsLoaded = false;
    const refreshed = await apiRequest("/api/agents/dashboard");
    renderAll(refreshed);
    setView("payouts");
  } catch (error) {
    setMessage("withdraw-message", error.message);
    submit.disabled = false;
  }
});

$("sale-close").addEventListener("click", () => $("sale-dialog").close());
$("sale-dialog").addEventListener("click", (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$("sale-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $("sale-submit");
  submit.disabled = true;
  submit.textContent = "Creating secure checkout…";
  setMessage("sale-message", "");
  try {
    const result = await apiRequest("/api/agents/orders", {
      method: "POST",
      body: JSON.stringify({
        bundleId: state.sale.bundleId,
        customerName: form.elements.customerName.value.trim(),
        phone: form.elements.phone.value
      })
    });
    window.location.assign(result.authorizationUrl);
  } catch (error) {
    setMessage("sale-message", error.message);
    submit.disabled = false;
    submit.textContent = "Continue to secure payment";
  }
});

const storeForm = $("store-form");
storeForm.addEventListener("input", (event) => {
  if (event.target.name === "announcement") $("announcement-count").textContent = `${event.target.value.length} / 240`;
});
$("closed-message-input").addEventListener("input", (event) => {
  $("closed-count").textContent = `${event.target.value.length} / 160`;
});
storeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  submit.disabled = true;
  setMessage("store-message", "");
  try {
    const settings = {
      storeName: form.elements.storeName.value,
      whatsapp: form.elements.whatsapp.value,
      customBio: form.elements.customBio.value,
      announcement: form.elements.announcement.value
    };
    if (state.data?.profile?.tier === 1) settings.whatsappGroupUrl = form.elements.whatsappGroupUrl.value;
    await apiRequest("/api/agents/store", {
      method: "PUT",
      body: JSON.stringify(settings)
    });
    setMessage("store-message", "Store details saved.", "success");
    const refreshed = await apiRequest("/api/agents/dashboard");
    renderAll(refreshed);
  } catch (error) {
    setMessage("store-message", error.message);
  } finally {
    submit.disabled = previewMode;
  }
});

$("store-open-toggle").addEventListener("change", async (event) => {
  const toggle = event.currentTarget;
  toggle.disabled = true;
  try {
    const result = await apiRequest("/api/agents/store", { method: "PUT", body: JSON.stringify({ storeOpen: toggle.checked }) });
    $("store-open-label").textContent = result.storeOpen ? "Your store is open" : "Your store is closed";
    flash(result.storeOpen ? "Your store is open for customers." : "Your store is closed. Customers see your closed message.", "success");
    const refreshed = await apiRequest("/api/agents/dashboard");
    renderAll(refreshed);
  } catch (error) {
    toggle.checked = !toggle.checked;
    flash(error.message);
  } finally {
    toggle.disabled = previewMode;
  }
});
$("save-closed-message").addEventListener("click", async () => {
  const button = $("save-closed-message");
  button.disabled = true;
  try {
    await apiRequest("/api/agents/store", { method: "PUT", body: JSON.stringify({ closedMessage: $("closed-message-input").value }) });
    setMessage("closed-message-status", "Closed message saved.", "success");
  } catch (error) {
    setMessage("closed-message-status", error.message);
  } finally {
    button.disabled = previewMode;
  }
});

let logoDataUrl = null;
async function compressLogo(file) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.86;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > 2.6 * 1024 * 1024 && quality > 0.4) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}
$("logo-file").addEventListener("change", async (event) => {
  const file = event.currentTarget.files[0];
  $("upload-logo").disabled = !file;
  if (!file) return;
  setMessage("logo-message", "Preparing your logo…", "info");
  try {
    logoDataUrl = await compressLogo(file);
    $("logo-preview").replaceChildren(el("img", { src: logoDataUrl, alt: "" }));
    $("upload-logo").disabled = false;
    setMessage("logo-message", "Logo ready. Upload it to publish.", "info");
  } catch {
    logoDataUrl = null;
    setMessage("logo-message", "That file could not be read. Try a JPEG or PNG photo.");
  }
});
$("upload-logo").addEventListener("click", async () => {
  if (!logoDataUrl) return;
  const button = $("upload-logo");
  button.disabled = true;
  try {
    await apiRequest("/api/agents/store/logo", { method: "POST", body: JSON.stringify({ dataUrl: logoDataUrl }) });
    setMessage("logo-message", "Logo published on your storefront.", "success");
    logoDataUrl = null;
    $("logo-file").value = "";
  } catch (error) {
    setMessage("logo-message", error.message);
    button.disabled = false;
  }
});

$("recruit-fee-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const fee = Number(form.elements.recruitFeeGhs.value);
    if (!Number.isFinite(fee) || fee < 0 || fee > 50) throw new Error("Choose a fee between GHS 0 and GHS 50.");
    const result = await apiRequest("/api/agents/store", { method: "PUT", body: JSON.stringify({ recruitFeeGhs: fee }) });
    form.elements.recruitFeeGhs.value = Number(result.recruitFeeGhs).toFixed(2);
    setMessage("recruit-message", Number(result.recruitFeeGhs) === 0 ? "Free activation is on. New recruits join instantly." : `Sign-up fee set to ${money(result.recruitFeeGhs)}.`, "success");
  } catch (error) {
    setMessage("recruit-message", error.message);
  }
});

$("downline-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button[type='submit']");
  submit.disabled = true;
  setMessage("downline-message", "");
  try {
    const payload = Object.fromEntries(new FormData(form));
    const result = await apiRequest("/api/agents/downlines", { method: "POST", body: JSON.stringify(payload) });
    flash(`${result.email} can now sign in. Store link: ${result.storeUrl}`, "success");
    form.reset();
    $("downline-dialog").close();
    state.networkLoaded = false;
    await loadNetwork();
  } catch (error) {
    setMessage("downline-message", error.message);
  } finally {
    submit.disabled = false;
  }
});

$("agent-signout").addEventListener("click", () => {
  if (previewMode) {
    window.location.assign("/admin");
    return;
  }
  sessionStorage.removeItem("nimpatech-agent-token");
  window.location.assign("/agents.html");
});

loadDashboard();
