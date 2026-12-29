const crypto = require("crypto");
const orders = require("../store/orders");
const catalogService = require("../services/catalogService");
const supabase = require("../services/supabaseClient");
const receiptService = require("../services/receiptService");
const agentCatalog = require("../services/agentCatalog");
const { normalizeGhanaNumber, isValidGhanaMobile } = require("../utils/phone");

const COOKIE_NAME = "nimpatech_admin";
const SETTINGS_TABLE = "storefront_admin_settings";

function environmentPassword() {
  return String(process.env.ADMIN_PASSWORD || process.env.ADMIN_DASHBOARD_TOKEN || "");
}

function allowedEmails() {
  return String(process.env.ADMIN_EMAILS || "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
}

function sign(value, key) {
  return crypto.createHmac("sha256", key).update(value).digest("hex");
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash) return password === environmentPassword();
  const [, salt, expectedHex] = String(storedHash).split("$");
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function readSettings() {
  try {
    const { data, error } = await supabase.getAdminClient()
      .from(SETTINGS_TABLE)
      .select("id, admin_email, password_hash, reset_token_hash, reset_expires_at, site_settings")
      .eq("id", "singleton")
      .maybeSingle();
    if (error) {
      if (["42P01", "PGRST205"].includes(error.code) || error.statusCode === 503) return null;
      throw error;
    }
    return data || null;
  } catch (error) {
    if (["42P01", "PGRST205"].includes(error.code) || error.statusCode === 503) return null;
    throw error;
  }
}

async function adminConfig() {
  const settings = await readSettings();
  const password = environmentPassword();
  const passwordHash = settings?.password_hash || null;
  return {
    settings,
    password,
    passwordHash,
    credentialVersion: passwordHash || password,
    emails: [...new Set([...allowedEmails(), settings?.admin_email].filter(Boolean).map((email) => String(email).toLowerCase()))],
    signingKey: String(process.env.ADMIN_COOKIE_SECRET || password || passwordHash || "nimpatech-admin-cookie")
  };
}

function makeCookie(config, email) {
  const value = Buffer.from(JSON.stringify({ email, version: config.credentialVersion }), "utf8").toString("base64url");
  return `${value}.${sign(value, config.signingKey)}`;
}

function parseCookies(header) {
  return Object.fromEntries(String(header || "").split(";").map((part) => part.trim().split("=")).filter(([key, value]) => key && value));
}

async function getAuthenticatedAdmin(req) {
  const config = await adminConfig();
  if (!config.credentialVersion) return null;
  const cookie = parseCookies(req.get("cookie"))[COOKIE_NAME] || "";
  const [value, signature] = cookie.split(".");
  if (!value || !signature) return null;
  const expected = sign(value, config.signingKey);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(value, "base64url").toString("utf8")); } catch { return null; }
  if (payload.version !== config.credentialVersion || !config.emails.includes(String(payload.email || "").toLowerCase())) return null;
  return { ...config, email: String(payload.email).toLowerCase() };
}

async function requireAdmin(req, res, next) {
  try {
    const admin = await getAuthenticatedAdmin(req);
    if (!admin) return res.status(401).json({ error: "Admin login required." });
    req.admin = admin;
    return next();
  } catch (error) {
    console.error("Admin authentication failed:", error.message);
    return res.status(503).json({ error: "Admin authentication is temporarily unavailable." });
  }
}

async function login(req, res) {
  const config = await adminConfig();
  if (!config.credentialVersion) return res.status(503).json({ error: "Admin dashboard is not configured." });
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || req.body?.token || "");
  if (!config.emails.includes(email) || !verifyPassword(password, config.passwordHash)) return res.status(401).json({ error: "Invalid admin email or password." });
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${makeCookie(config, email)}; HttpOnly; SameSite=Lax; ${process.env.NODE_ENV === "production" ? "Secure; " : ""}Path=/; Max-Age=28800`);
  return res.json({ authenticated: true });
}

async function changePassword(req, res) {
  const config = req.admin || await adminConfig();
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!verifyPassword(currentPassword, config.passwordHash)) return res.status(401).json({ error: "Current password is incorrect." });
  if (newPassword.length < 8) return res.status(400).json({ error: "New password must be at least 8 characters." });
  const adminEmail = String(req.admin?.email || config.settings?.admin_email || allowedEmails()[0] || "").toLowerCase();
  if (!adminEmail) return res.status(400).json({ error: "Admin email is not configured." });
  const { error } = await supabase.getAdminClient()
    .from(SETTINGS_TABLE)
    .upsert({ id: "singleton", admin_email: adminEmail, password_hash: hashPassword(newPassword), updated_at: new Date().toISOString() });
  if (error) return res.status(503).json({ error: "Password storage is not ready. Run the admin settings migration first." });
  const nextConfig = await adminConfig();
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=${makeCookie(nextConfig, adminEmail)}; HttpOnly; SameSite=Lax; ${process.env.NODE_ENV === "production" ? "Secure; " : ""}Path=/; Max-Age=28800`);
  return res.json({ updated: true });
}

async function forgotPassword(req, res) {
  const generic = { message: "If that admin email is registered, a password reset link has been sent." };
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!email) return res.json(generic);

  try {
    const config = await adminConfig();
    if (!config.emails.includes(email)) return res.json(generic);
    if (!receiptService.isConfigured()) return res.status(503).json({ error: "Password reset email is not configured. Add the SMTP settings in Vercel first." });

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const currentHash = config.passwordHash || hashPassword(config.password);
    const { error } = await supabase.getAdminClient().from(SETTINGS_TABLE).upsert({
      id: "singleton",
      admin_email: email,
      password_hash: currentHash,
      reset_token_hash: tokenHash,
      reset_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      updated_at: new Date().toISOString()
    });
    if (error) throw error;

    const configuredBaseUrl = String(process.env.PUBLIC_APP_URL || process.env.PUBLIC_SITE_URL || process.env.ADMIN_APP_URL || "").replace(/\/$/, "");
    const onLiveSite = process.env.NODE_ENV === "production";
    const baseUrl = configuredBaseUrl && !(onLiveSite && /localhost|127\.0\.0\.1/.test(configuredBaseUrl))
      ? configuredBaseUrl
      : (onLiveSite ? "https://nimpatechdata.com" : `${req.protocol}://${req.get("host")}`);
    await receiptService.sendAdminPasswordReset(email, `${baseUrl}/admin?reset=${rawToken}`);
    return res.json(generic);
  } catch (error) {
    console.error("Admin password reset request failed:", error.message);
    return res.status(503).json({ error: "Could not send the reset email. Check the admin settings and SMTP configuration." });
  }
}

async function resetPassword(req, res) {
  const rawToken = String(req.body?.token || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!rawToken || newPassword.length < 8) return res.status(400).json({ error: "Use a valid reset link and a password of at least 8 characters." });
  try {
    const settings = await readSettings();
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    if (!settings?.reset_token_hash || settings.reset_token_hash !== tokenHash || !settings.reset_expires_at || new Date(settings.reset_expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: "This reset link is invalid or expired. Request a new one." });
    }
    const passwordHash = hashPassword(newPassword);
    const { error } = await supabase.getAdminClient().from(SETTINGS_TABLE).update({
      password_hash: passwordHash,
      reset_token_hash: null,
      reset_expires_at: null,
      updated_at: new Date().toISOString()
    }).eq("id", "singleton");
    if (error) throw error;
    const nextConfig = await adminConfig();
    const email = String(settings.admin_email).toLowerCase();
    res.setHeader("Set-Cookie", `${COOKIE_NAME}=${makeCookie(nextConfig, email)}; HttpOnly; SameSite=Lax; ${process.env.NODE_ENV === "production" ? "Secure; " : ""}Path=/; Max-Age=28800`);
    return res.json({ updated: true });
  } catch (error) {
    console.error("Admin password reset failed:", error.message);
    return res.status(503).json({ error: "Could not reset the password. Try again later." });
  }
}

async function prices(_req, res) {
  try { return res.json({ prices: await catalogService.listPrices() }); }
  catch (error) { console.error("Admin price listing failed:", error.message); return res.status(503).json({ error: "Could not load prices." }); }
}

async function updatePrice(req, res) {
  try {
    const customerPrice = req.body?.customerPriceGhs ?? req.body?.priceGhs;
    const resellerMinPrice = req.body?.resellerMinPriceGhs ?? customerPrice;
    return res.json({ price: await catalogService.updatePrice(req.body?.bundleId, customerPrice, resellerMinPrice) });
  }
  catch (error) { return res.status(400).json({ error: error.message || "Could not update price." }); }
}

function logout(_req, res) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  return res.json({ authenticated: false });
}

async function list(req, res) {
  try {
    const admin = supabase.getAdminClient();
    async function listAllResellerOrders() {
      const pageSize = 1000;
      const rows = [];
      for (let start = 0; ; start += pageSize) {
        const { data, error } = await admin.from("agent_orders")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(start, start + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
      }
    }
    const [allOrders, resellerOrders] = await Promise.all([
      orders.listAllOrders(),
      listAllResellerOrders()
    ]);

    const profileIds = [...new Set(resellerOrders.flatMap((order) => [order.agent_id, order.tier1_agent_id]).filter(Boolean))];
    const profileChunks = [];
    for (let start = 0; start < profileIds.length; start += 500) {
      profileChunks.push(profileIds.slice(start, start + 500));
    }
    const profileResults = await Promise.all(profileChunks.map((ids) =>
      admin.from("agent_profiles").select("user_id, full_name, store_name, tier").in("user_id", ids)
    ));
    const profiles = new Map();
    for (const profileResult of profileResults) {
      if (profileResult.error) throw profileResult.error;
      for (const profile of profileResult.data || []) profiles.set(profile.user_id, profile);
    }

    const websiteOrders = allOrders.map((order) => ({
      id: order.id,
      createdAt: order.createdAt,
      network: order.networkName || order.network,
      size: order.size,
      phone: order.phone,
      customerName: order.buyerName || order.customerName || null,
      email: order.email,
      priceGhs: order.priceGhs,
      status: order.status,
      paymentPaid: Boolean(order.payment?.paid),
      orderReference: order.payment?.reference || order.id,
      deliveryStatus: order.delivery?.providerStatus || null,
      deliveryMessage: order.delivery?.message || null,
      delivered: Boolean(order.delivery?.delivered),
      failed: Boolean(order.delivery?.failed),
      providerOrderReference: order.delivery?.providerOrderReference || null,
      providerTransactionReference: order.delivery?.providerTransactionReference || null,
      deliveredAt: order.delivery?.deliveredAt || null,
      manualOverrides: order.delivery?.manualOverrides?.length || 0,
      alwaysInstant: Boolean(order.alwaysInstant),
      estimatedMinutes: order.delivery?.estimatedMinutes ?? Number(process.env.DATAMART_DELIVERY_ESTIMATE_MINUTES || 5),
      estimatedDeliveryAt: order.delivery?.estimatedDeliveryAt || null,
      source: "website",
      sellerStore: "Main storefront",
      sellerRole: "Website"
    }));

    const resellerRows = resellerOrders.map((order) => {
      const seller = profiles.get(order.agent_id);
      const upline = profiles.get(order.tier1_agent_id);
      const statusPaid = ["paid", "paid_awaiting_delivery", "delivered", "delivery_failed", "delivery_review"].includes(order.status);
      return {
        id: order.id,
        createdAt: order.created_at,
        network: order.product_group === "checkers" ? "Result checker" : order.network,
        size: order.size_label || `${Number(order.size_gb || 0)}GB`,
        phone: order.phone,
        customerName: order.customer_name || null,
        email: order.customer_email || null,
        priceGhs: Number(order.sale_price || 0),
        status: order.status,
        paymentPaid: Boolean(order.paid_at) || statusPaid,
        orderReference: order.paystack_reference || order.id,
        deliveryStatus: order.provider_status || null,
        deliveryMessage: order.failure_message || null,
        delivered: order.status === "delivered",
        failed: ["payment_failed", "delivery_failed"].includes(order.status),
        providerOrderReference: order.justice_reference || null,
        providerTransactionReference: order.paystack_reference || null,
        deliveredAt: order.delivered_at || null,
        manualOverrides: 0,
        alwaysInstant: false,
        estimatedMinutes: Number(process.env.DATAMART_DELIVERY_ESTIMATE_MINUTES || 5),
        estimatedDeliveryAt: null,
        source: "reseller",
        productGroup: order.product_group,
        sellerStore: seller?.store_name || "Reseller store",
        sellerName: seller?.full_name || "",
        sellerRole: Number(seller?.tier) === 2 ? "Sub-agent reseller" : "Reseller",
        uplineStore: Number(seller?.tier) === 2 ? (upline?.store_name || "") : ""
      };
    });

    const output = [...websiteOrders, ...resellerRows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const summary = output.reduce((result, order) => {
      result.total += 1;
      result[order.status] = (result[order.status] || 0) + 1;
      return result;
    }, { total: 0 });
    return res.json({ summary, orders: output });
  } catch (error) {
    console.error("Admin order listing failed:", error.message);
    return res.status(503).json({ error: "Could not load admin orders." });
  }
}

const defaultSiteSettings = {
  siteName: "NImpatech data bundles",
  siteTagline: "Fast Ghana data bundles with secure checkout.",
  siteDescription: "Choose a network, select a bundle, and enter the number that should receive the data.",
  supportPhone: "0533323096",
  whatsappNumber: "233533323096",
  verificationNumber: "",
  bannerScrollDurationSec: 60,
  uiEditor: null,
  theme: "yellow"
};

function clampBannerScrollDuration(value) {
  const duration = Number(value);
  if (!Number.isFinite(duration)) return 60;
  return Math.min(Math.max(Math.round(duration), 18), 180);
}

// Reseller registration fee in GHS. Admins may change it; 0 is allowed so a fee can be waived.
function clampFee(value) {
  const fee = Number(value);
  if (!Number.isFinite(fee) || fee < 0) return 50;
  return Math.min(Math.round(fee * 100) / 100, 50);
}

async function siteSettings(_req, res) {
  try {
    const settings = await readSettings();
    const result = { ...defaultSiteSettings, ...(settings?.site_settings || {}) };
    result.membershipFeeGhs = clampFee(result.membershipFeeGhs);
    result.bannerScrollDurationSec = clampBannerScrollDuration(result.bannerScrollDurationSec);
    return res.json(result);
  } catch (error) {
    console.error("Site settings listing failed:", error.message);
    return res.json(defaultSiteSettings);
  }
}

async function updateSiteSettings(req, res) {
  const allowedThemes = new Set(["yellow", "darkblue", "white", "black"]);
  const current = await readSettings();
  const next = {
    ...defaultSiteSettings,
    ...(current?.site_settings || {}),
    siteName: String(req.body?.siteName || "").trim().slice(0, 80),
    siteTagline: String(req.body?.siteTagline || "").trim().slice(0, 160),
    siteDescription: String(req.body?.siteDescription || "").trim().slice(0, 300),
    supportPhone: String(req.body?.supportPhone || "").replace(/\D/g, "").slice(0, 15),
    whatsappNumber: String(req.body?.whatsappNumber || "").replace(/\D/g, "").slice(0, 15),
    verificationNumber: String(req.body?.verificationNumber || "").replace(/\D/g, "").slice(0, 15),
    bannerScrollDurationSec: clampBannerScrollDuration(req.body?.bannerScrollDurationSec ?? current?.site_settings?.bannerScrollDurationSec),
    uiEditor: req.body?.uiEditor && typeof req.body.uiEditor === "object" ? req.body.uiEditor : (current?.site_settings?.uiEditor || null),
    theme: allowedThemes.has(req.body?.theme) ? req.body.theme : "yellow",
    heroHeadline: String(req.body?.heroHeadline ?? current?.site_settings?.heroHeadline ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120),
    heroSubtext: String(req.body?.heroSubtext ?? current?.site_settings?.heroSubtext ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 240),
    closedStoreMessage: String(req.body?.closedStoreMessage ?? current?.site_settings?.closedStoreMessage ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 240),
    membershipFeeGhs: clampFee(req.body?.membershipFeeGhs ?? current?.site_settings?.membershipFeeGhs)
  };
  if (!next.siteName || !next.supportPhone || !next.whatsappNumber) return res.status(400).json({ error: "Site name and support numbers are required." });
  const { error } = await supabase.getAdminClient().from(SETTINGS_TABLE).upsert({
    id: "singleton",
    admin_email: current?.admin_email || req.admin?.email || allowedEmails()[0],
    password_hash: current?.password_hash || hashPassword(environmentPassword()),
    site_settings: next,
    updated_at: new Date().toISOString()
  });
  if (error) return res.status(503).json({ error: "Could not save site settings. Check the Supabase admin settings table." });
  return res.json(next);
}

async function agentPreview(_req, res) {
  try {
    const items = (await agentCatalog.getAgentCatalog()).filter((item) => item.available).slice(0, 12);
    const catalog = items.map((item) => {
      const salePrice = Number((Number(item.basePrice) + 5).toFixed(2));
      return {
        bundleId: item.bundleId,
        group: item.group,
        networkName: item.networkName,
        size: item.size,
        sizeLabel: item.sizeLabel,
        validity: item.validity,
        badge: item.badge,
        available: true,
        manualFulfilment: item.manualFulfilment,
        adminCost: Number(item.basePrice),
        baseCost: Number(item.basePrice),
        salePrice,
        profit: 5,
        belowCost: false
      };
    });
    const now = new Date().toISOString();
    const first = catalog[0];
    const orders = first ? [{
      id: "PREVIEW-ORDER-01",
      phone: "024•••••67",
      customerEmail: null,
      group: first.group,
      networkName: first.networkName,
      sizeLabel: first.sizeLabel,
      status: "delivered",
      salePrice: first.salePrice,
      baseCost: first.baseCost,
      profit: first.profit,
      issue: null,
      createdAt: now,
      deliveredAt: now,
      tier: 1
    }] : [];
    return res.json({
      preview: true,
      profile: { userId: "preview", fullName: "Preview Agent", email: null, phone: "0240000000", tier: 1, membershipStatus: "active", walletBalance: 24.5, storeSlug: "preview-store", storeName: "Preview Store", storeLogoUrl: null, storeWhatsapp: null, storeAnnouncement: "Sample announcement for the preview.", storeClosedMessage: "", storeOpen: true, recruitFeeGhs: 0 },
      store: { slug: "preview-store", name: "Preview Store", open: true, reason: null, url: "Preview only" },
      metrics: { todayOrders: orders.length, todaySuccessfulOrders: orders.length, todayPendingOrders: 0, todayFailedOrders: 0, ordersTrend: orders.length ? "new" : "flat", profitTrend: first ? "new" : "flat", salesVolume: first ? first.salePrice : 0, netProfit: first ? first.profit : 0, pendingProfit: 0, withdrawable: 24.5, pendingPayouts: 0, minimumWithdrawalGhs: 20 },
      network: { tier: 1, downlineCount: 3, recruitUrl: null },
      groups: agentCatalog.GROUPS.map(({ id, label }) => ({ id, label })),
      productMix: agentCatalog.GROUPS.map((group) => ({ id: group.id, label: group.label, orders: first?.group === group.id ? 1 : 0 })),
      catalog,
      orders,
      walletEntries: first ? [{ id: "PREVIEW-WALLET-01", order_id: orders[0].id, amount: first.profit, entry_type: "sale_profit", created_at: now }] : []
    });
  } catch (error) {
    console.error("Agent preview could not load:", error.message);
    return res.status(503).json({ error: "Could not load the sub-agent store preview." });
  }
}

async function findAuthUserByEmail(admin, email) {
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const users = data.users || [];
    const user = users.find((item) => String(item.email || "").toLowerCase() === email);
    if (user) return user;
    if (users.length < 1000) return null;
  }
}

async function enableAdminReseller(req, res) {
  const email = String(req.body?.email || req.admin?.email || "").trim().toLowerCase();
  const fullName = String(req.body?.fullName || "").trim();
  const phone = normalizeGhanaNumber(req.body?.phone);
  const password = String(req.body?.password || "");
  if (!email) return res.status(401).json({ error: "Admin login required." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !fullName || !isValidGhanaMobile(phone) || password.length < 8) {
    return res.status(400).json({ error: "Enter your name, a valid Ghana mobile number, and a reseller password of at least 8 characters." });
  }

  try {
    const admin = supabase.getAdminClient();
    const { error: baseSchemaError } = await admin.from("agent_profiles")
      .select("user_id, full_name, phone, membership_status")
      .limit(1);
    if (baseSchemaError) throw baseSchemaError;

    const grantSchemaProbe = await admin.from("agent_profiles")
      .select("membership_source, membership_granted_by, membership_granted_at")
      .limit(1);
    const hasGrantColumns = !grantSchemaProbe.error;

    let user = await findAuthUserByEmail(admin, email);
    let profile = null;
    if (user) {
      const { data, error } = await admin.from("agent_profiles")
        .select("membership_status")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      profile = data;
      if (profile?.membership_status === "suspended") {
        return res.status(403).json({ error: "This reseller account is suspended. Contact support." });
      }
      const { data: updatedUser, error: updateError } = await admin.auth.admin.updateUserById(user.id, {
        password,
        email_confirm: true,
        user_metadata: { ...(user.user_metadata || {}), full_name: fullName, phone }
      });
      if (updateError) throw updateError;
      user = updatedUser.user;
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, phone }
      });
      if (error) throw error;
      user = data.user;
    }

    const grant = {
      full_name: fullName,
      phone,
      membership_status: "active",
      ...(hasGrantColumns && profile?.membership_status !== "active" ? {
        membership_source: "admin_grant",
        membership_granted_by: email,
        membership_granted_at: new Date().toISOString()
      } : {})
    };
    const { error: profileError } = profile
      ? await admin.from("agent_profiles").update(grant).eq("user_id", user.id)
      : await admin.from("agent_profiles").insert({ user_id: user.id, ...grant });
    if (profileError) throw profileError;

    return res.json({ enabled: true, email, loginUrl: "/agents.html" });
  } catch (error) {
    console.error("Admin reseller access setup failed:", error.message);
    return res.status(503).json({ error: "Could not enable reseller access. The reseller profile table may be missing required base columns." });
  }
}

function session(req, res) {
  return res.json({ authenticated: true, email: req.admin.email });
}

module.exports = { login, logout, list, prices, updatePrice, changePassword, forgotPassword, resetPassword, siteSettings, updateSiteSettings, agentPreview, enableAdminReseller, session, requireAdmin };
