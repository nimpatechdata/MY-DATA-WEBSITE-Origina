// Public sub-agent storefronts: /store/:slug. No sign-in needed. Every query is scoped to the store's owner.
const supabase = require("../services/supabaseClient");
const storeControl = require("../services/storeControl");
const agentCatalog = require("../services/agentCatalog");
const agentStore = require("../services/agentStore");
const agentOrders = require("../services/agentOrders");
const agentSession = require("../services/agentSession");
const { normalizeGhanaNumber, isValidGhanaMobile } = require("../utils/phone");
const agentController = require("./agentController");

const { httpError } = agentSession;
const { safeHandler, makeCallbackUrl, uplineIsActive, siteUrl } = agentController;
const SLUG_LOOKUP_COLUMNS = agentSession.PROFILE_COLUMNS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function loadStore(admin, slug) {
  const cleanSlug = String(slug || "").toLowerCase();
  if (!agentStore.isValidSlug(cleanSlug)) throw httpError("Store not found.", 404);
  const { data, error } = await admin.from("agent_profiles")
    .select(SLUG_LOOKUP_COLUMNS)
    .eq("store_slug", cleanSlug)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw httpError("Store not found.", 404);
  return data;
}

async function openStatus(admin, profile) {
  const [adminState, uplineActive] = await Promise.all([
    storeControl.getStoreState(),
    uplineIsActive(admin, profile)
  ]);
  return agentStore.storeStatus({ profile, adminState, uplineActive });
}

// What a customer sees for an order. No emails, no cost prices, no provider details.
function customerOrder(order) {
  const manual = order.product_group === "checkers";
  let message = "";
  if (order.status === "delivered") message = "Delivered. Thank you for buying from this store.";
  else if (order.status === "paid_awaiting_delivery") message = "Payment received. Your data is being delivered.";
  else if (order.status === "delivery_review") message = manual ? "Payment received. Your result checker is being sent." : "Payment received. Delivery is being checked.";
  else if (order.status === "delivery_failed") message = "Delivery could not be completed. Contact the store with your order ID.";
  else if (order.status === "awaiting_payment") message = "Waiting for payment confirmation.";
  return {
    id: order.id,
    customerName: order.customer_name || "",
    status: order.status,
    product: order.size_label || `${order.size_gb}GB`,
    networkName: manual ? "Result checker" : order.network === "airteltigo" ? "AirtelTigo" : order.network === "telecel" ? "Telecel" : "MTN",
    priceGhs: Number(order.sale_price),
    phone: order.phone,
    createdAt: order.created_at,
    deliveredAt: order.delivered_at || null,
    message
  };
}

const getStore = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const profile = await loadStore(admin, req.params.slug);
  const status = await openStatus(admin, profile);
  const catalog = await agentCatalog.getAgentCatalog();
  const { data: prices, error } = await admin.from("agent_bundle_prices")
    .select("bundle_id, sale_price")
    .eq("agent_id", profile.user_id);
  if (error) throw error;
  const priceMap = new Map((prices || []).map((row) => [row.bundle_id, Number(row.sale_price)]));
  // A Tier 2 store's base prices come from its Tier 1 reseller's saved customer prices.
  let tier1PriceMap = new Map();
  if (profile.tier === 2 && profile.referred_by) {
    const { data: tier1Prices, error: tier1PricesError } = await admin.from("agent_bundle_prices")
      .select("bundle_id, sale_price")
      .eq("agent_id", profile.referred_by);
    if (tier1PricesError) throw tier1PricesError;
    tier1PriceMap = new Map((tier1Prices || []).map((row) => [row.bundle_id, Number(row.sale_price)]));
  }

  // Only products the owner has priced appear. Items below cost are hidden until the price is fixed.
  const products = [];
  for (const item of catalog) {
    if (!item.available || !priceMap.has(item.bundleId)) continue;
    const sale = priceMap.get(item.bundleId);
    const baseCost = profile.tier === 2
      ? agentOrders.baseCostFromTier1Price(item.basePrice, tier1PriceMap.get(item.bundleId) ?? null)
      : Number(item.basePrice);
    if (sale < baseCost) continue;
    products.push({
      bundleId: item.bundleId,
      group: item.group,
      networkName: item.networkName,
      size: item.size,
      sizeLabel: item.sizeLabel,
      validity: item.validity,
      badge: item.badge,
      manualFulfilment: item.manualFulfilment,
      priceGhs: sale
    });
  }

  res.json({
    store: agentStore.publicStore(profile, status, siteUrl()),
    groups: agentCatalog.GROUPS.map(({ id, label }) => ({ id, label })),
    products
  });
}, "Could not load this store.");

const checkout = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const profile = await loadStore(admin, req.params.slug);
  const status = await openStatus(admin, profile);
  if (!status.open) throw httpError(status.message, 403);

  const slug = profile.store_slug;
  const result = await agentOrders.createSale({
    admin,
    seller: profile,
    bundleId: String(req.body?.bundleId || ""),
    phone: req.body?.phone,
    customerName: req.body?.customerName,
    callbackUrl: (id) => makeCallbackUrl(`/store/${slug}`, { orderId: id }),
    purpose: "agent_store_sale"
  });
  res.status(201).json({ orderId: result.orderId, authorizationUrl: result.authorizationUrl, priceGhs: result.salePrice });
}, "Could not start checkout for this store.");

const confirm = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const profile = await loadStore(admin, req.params.slug);
  const orderId = String(req.body?.orderId || "");
  const reference = String(req.body?.reference || "");
  if (!UUID_PATTERN.test(orderId)) throw httpError("Order not found.", 404);
  const { data: order, error } = await admin.from("agent_orders")
    .select("*")
    .eq("id", orderId)
    .eq("store_id", profile.user_id)
    .maybeSingle();
  if (error) throw error;
  if (!order) throw httpError("Order not found.", 404);

  const result = await agentOrders.fulfilAgentOrder({ admin, order, reference });
  res.json({ order: customerOrder(result.order) });
}, "Could not confirm this payment.");

const track = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const profile = await loadStore(admin, req.params.slug);
  const lookup = String(req.body?.lookup || "").trim();
  if (!lookup) throw httpError("Enter the phone number or order ID you used at checkout.", 400);

  let query = admin.from("agent_orders")
    .select("*")
    .eq("store_id", profile.user_id)
    .order("created_at", { ascending: false })
    .limit(20);
  const phone = normalizeGhanaNumber(lookup);
  if (isValidGhanaMobile(phone)) query = query.eq("phone", phone);
  else if (UUID_PATTERN.test(lookup)) query = query.eq("id", lookup.toLowerCase());
  else throw httpError("Enter a valid Ghana phone number or order ID.", 400);

  const { data, error } = await query;
  if (error) throw error;
  if (!data || data.length === 0) throw httpError("No orders found for that number or order ID in this store.", 404);
  res.json({ orders: data.map(customerOrder) });
}, "Order tracking is unavailable right now.");

module.exports = { getStore, checkout, confirm, track, customerOrder };
