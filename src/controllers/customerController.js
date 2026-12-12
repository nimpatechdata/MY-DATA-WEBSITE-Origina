const supabase = require("../services/supabaseClient");
const orders = require("../store/orders");
const spinService = require("../services/spinService");
const resendService = require("../services/resendService");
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

function sessionPayload(session, user) {
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: session.expires_at,
    user: publicUser(user)
  };
}

function isEmailTaken(error) {
  return error?.code === "email_exists" || error?.status === 422 || /already (been )?registered|already exists/i.test(error?.message || "");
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
  if (userError) {
    // Existing account: the client sends the user to Sign In with the email filled in.
    if (isEmailTaken(userError)) {
      return res.status(409).json({ error: "This email is already registered. Redirecting you to Sign In...", code: "email_exists", email });
    }
    throw httpError(userError.message, 400);
  }

  const auth = supabase.getAuthClient();
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) {
    // The account exists, so do not show an error that suggests it failed: sign-in is the next step.
    return res.status(200).json({ created: true, email, error: "Your account was created. Please sign in." });
  }
  res.status(201).json(sessionPayload(data.session, userData.user));
}, "Could not create your customer account.");

const login = safeHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password) throw httpError("Enter your email and password.", 400);
  const auth = supabase.getAuthClient();
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw httpError("Email or password is incorrect.", 401);
  res.json(sessionPayload(data.session, data.user));
}, "Could not sign you in.");

// Exchanges the refresh token for a new access token so a signed-in customer stays signed in
// until they press Sign Out. Returns 401 only when the refresh token itself is no longer valid.
const refresh = safeHandler(async (req, res) => {
  const refreshToken = String(req.body?.refreshToken || "");
  if (!refreshToken) throw httpError("Sign in to continue.", 401);
  const { data, error } = await supabase.getAuthClient().auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data?.session) throw httpError("Your session has expired. Please sign in again.", 401);
  res.json(sessionPayload(data.session, data.user));
}, "Could not refresh your session.");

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

// Address used in reset links. On the live site, a localhost value is ignored so links never point at a developer's computer.
function publicSiteUrl(req) {
  const configured = String(process.env.PUBLIC_SITE_URL || "").replace(/\/$/, "");
  const onLiveSite = process.env.NODE_ENV === "production";
  if (configured && !(onLiveSite && /localhost|127\.0\.0\.1/.test(configured))) return configured;
  // Vercel serves HTTPS, but the app does not trust proxy headers, so use https on the live site.
  return `${onLiveSite ? "https" : req.protocol}://${req.get("host")}`;
}

// Creates a one-time recovery link with Supabase and emails it through Resend.
// Always answers the same way so it cannot reveal which emails have accounts.
const forgotPassword = safeHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (!resendService.isConfigured()) {
      throw httpError("Password reset email is not configured. Add RESEND_API_KEY and RESEND_FROM in Vercel.", 503);
    }
    const origin = publicSiteUrl(req);
    const { data, error } = await supabase.getAdminClient().auth.admin.generateLink({ type: "recovery", email });
    // Unknown emails also end up here. Log it, but answer the same way.
    if (error) {
      console.error("Password reset link not created:", error.status, error.message);
    } else if (data?.properties?.hashed_token) {
      // The link goes to our own reset page, which verifies the token itself. Supabase's redirect settings are not used.
      const link = `${origin}/reset-password?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=recovery`;
      try {
        await resendService.sendEmail({
          to: email,
          subject: "Reset your NImpatech password",
          text: `Reset your NImpatech password\n\nUse this link to choose a new password. It can only be used once:\n${link}\n\nIf you did not ask for this, ignore this email. Your password will not change.`,
          html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f2f4f7;font-family:Arial,sans-serif;color:#182840"><main style="max-width:560px;margin:auto;padding:28px;background:#fff;border:1px solid #e4e9ef;border-radius:10px"><h1 style="margin:0 0 12px;font-size:22px">Reset your password</h1><p style="color:#64748b">Use the button below to choose a new NImpatech password. The link can only be used once.</p><p><a href="${resendService.escapeHtml(link)}" style="display:inline-block;padding:12px 18px;background:#f4c400;color:#182840;text-decoration:none;border-radius:8px;font-weight:700">Choose a new password</a></p><p style="color:#64748b;font-size:12px">If you did not ask for this, ignore this email. Your password will not change.</p></main></body></html>`
        });
      } catch (sendError) {
        console.error("Password reset email failed:", sendError.statusCode, sendError.message);
        // Rate limits are the one failure the customer can act on, so say so.
        if (sendError.statusCode === 429) {
          throw httpError("Too many reset emails were requested. Wait a few minutes, then try again.", 429);
        }
      }
    }
  }
  res.json({ message: "If an account exists for that email, a reset link is on its way. Check your inbox and spam folder." });
}, "Could not send the reset email.");

// Called by the reset page with the token hash from the emailed link. Returns a short-lived access token for resetPassword.
const verifyRecovery = safeHandler(async (req, res) => {
  const tokenHash = String(req.body?.tokenHash || "");
  if (!tokenHash) throw httpError("This reset link is invalid or has expired. Request a new one.", 400);
  const { data, error } = await supabase.getAuthClient().auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
  if (error || !data?.session?.access_token) throw httpError("This reset link is invalid or has expired. Request a new one.", 400);
  res.json({ accessToken: data.session.access_token });
}, "Could not check your reset link.");

// Called from the reset page with the access token from the emailed link.
const resetPassword = safeHandler(async (req, res) => {
  const token = String(req.body?.accessToken || "");
  const password = String(req.body?.password || "");
  if (!token) throw httpError("This reset link is invalid or has expired. Request a new one.", 400);
  if (password.length < 8) throw httpError("Your password must be at least 8 characters.", 400);
  const admin = supabase.getAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw httpError("This reset link is invalid or has expired. Request a new one.", 400);
  const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, { password });
  if (updateError) throw httpError("Could not update your password. Try again.", 400);
  res.json({ message: "Your password has been updated. You can sign in now." });
}, "Could not reset your password.");

module.exports = { signup, login, refresh, me, listOrders, spinStatus, spin, forgotPassword, verifyRecovery, resetPassword };
