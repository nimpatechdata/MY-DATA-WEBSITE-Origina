const supabase = require("../services/supabaseClient");
const orders = require("../store/orders");
const spinService = require("../services/spinService");
const { resolveCustomer } = require("../services/customerAuth");
const { normalizeGhanaNumber, isValidGhanaMobile } = require("../utils/phone");

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function safeHandler(handler, genericMessage) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) console.error("Customer account request failed:", error.message);
      res.status(statusCode).json({
        error: statusCode === 503 ? error.message : statusCode < 500 ? error.message : genericMessage
      });
    }
  };
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: String(user.user_metadata?.full_name || "Customer").trim() || "Customer"
  };
}

function getBearerToken(req) {
  const authorization = req.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

const signup = safeHandler(async (req, res) => {
  const name = String(req.body?.fullName || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (name.length < 2 || name.length > 90) throw httpError("Enter your name.", 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError("Enter a valid email address.", 400);
  if (password.length < 8) throw httpError("Your password must be at least 8 characters.", 400);

  const admin = supabase.getAdminClient();
  const { data: userData, error: userError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name, account_type: "customer" }
  });
  if (userError) throw httpError(userError.message, 400);

  const auth = supabase.getAuthClient();
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw httpError("Your account was created. Please sign in.", 201);
  res.status(201).json({
    accessToken: data.session.access_token,
    expiresAt: data.session.expires_at,
    user: publicUser(userData.user)
  });
}, "Could not create your customer account.");

const login = safeHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password) throw httpError("Enter your email and password.", 400);
  const auth = supabase.getAuthClient();
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw httpError("Email or password is incorrect.", 401);
  res.json({
    accessToken: data.session.access_token,
    expiresAt: data.session.expires_at,
    user: publicUser(data.user)
  });
}, "Could not sign you in.");

const me = safeHandler(async (req, res) => {
  const token = getBearerToken(req);
  if (!token) throw httpError("Sign in to continue.", 401);
  const admin = supabase.getAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw httpError("Your session has expired. Please sign in again.", 401);
  res.json({ user: publicUser(data.user) });
}, "Could not load your account.");

// Maps internal order statuses to the four badges customers see.
function statusBadge(status) {
  if (status === "delivered") return { key: "delivered", label: "Delivered" };
  if (status === "delivery_failed") return { key: "failed", label: "Failed" };
  if (["awaiting_payment", "payment_failed", "demo_pending"].includes(status)) return { key: "pending", label: "Pending" };
  return { key: "processing", label: "Processing" };
}

// Only orders this account placed (or that were placed with its email) are visible.
function ownedBy(order, customer) {
  if (order.accountUserId && order.accountUserId === customer.id) return true;
  return Boolean(customer.email) && String(order.accountEmail || order.email || "").toLowerCase() === customer.email;
}

function publicCustomerOrder(order) {
  const badge = statusBadge(order.status);
  return {
    id: order.id,
    reference: order.payment?.reference || order.id,
    status: order.status,
    badge,
    recipient: order.phone,
    network: order.networkName || order.network,
    package: order.size,
    validity: order.validity,
    amountGhs: order.priceGhs,
    alwaysInstant: Boolean(order.alwaysInstant),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    delivery: order.delivery ? {
      providerStatus: order.delivery.providerStatus || null,
      delivered: Boolean(order.delivery.delivered),
      failed: Boolean(order.delivery.failed),
      startedAt: order.delivery.startedAt || order.createdAt,
      deliveredAt: order.delivery.deliveredAt || null,
      message: order.delivery.message || null
    } : null
  };
}

const listOrders = safeHandler(async (req, res) => {
  const customer = await resolveCustomer(req);
  if (!customer) throw httpError("Your session has expired. Please sign in again.", 401);

  // Optional lookup inside the customer's own orders: a reference/ID or a phone number.
  const query = String(req.query?.q || "").trim();
  const queryPhone = normalizeGhanaNumber(query);
  const allOrders = await orders.listOrders();
  let customerOrders = allOrders.filter((order) => ownedBy(order, customer));
  if (query) {
    const needle = query.toLowerCase();
    customerOrders = customerOrders.filter((order) =>
      String(order.payment?.reference || "").toLowerCase().includes(needle) ||
      String(order.id).toLowerCase().includes(needle) ||
      (isValidGhanaMobile(queryPhone) && normalizeGhanaNumber(order.phone) === queryPhone)
    );
  }
  return res.json({ orders: customerOrders.slice(0, 100).map(publicCustomerOrder) });
}, "Could not load your orders.");

const spinStatus = safeHandler(async (req, res) => {
  const customer = await resolveCustomer(req);
  if (!customer) throw httpError("Sign in to play Spin & Win.", 401);
  return res.json(await spinService.getSpinStatus(customer));
}, "Could not load Spin & Win.");

const spin = safeHandler(async (req, res) => {
  const customer = await resolveCustomer(req);
  if (!customer) throw httpError("Sign in to play Spin & Win.", 401);
  return res.status(201).json(await spinService.spin(customer));
}, "Could not play Spin & Win.");

module.exports = { signup, login, me, listOrders, spinStatus, spin };
