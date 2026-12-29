const crypto = require("crypto");
const paymentService = require("../services/paymentService");
const receiptService = require("../services/receiptService");
const { readSiteSettings } = require("../store/siteConfig");
const agentCatalog = require("../services/agentCatalog");
const storeControl = require("../services/storeControl");
const supabase = require("../services/supabaseClient");
const agentSession = require("../services/agentSession");
const agentStore = require("../services/agentStore");
const agentOrders = require("../services/agentOrders");
const agentMetrics = require("../services/agentMetrics");
const { normalizeGhanaNumber, isValidGhanaMobile } = require("../utils/phone");

const { httpError, loadActiveAgent, PROFILE_COLUMNS } = agentSession;
const MEMBERSHIP_FEE_GHS = 50;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_STATUSES = ["awaiting_payment", "payment_failed", "paid", "paid_awaiting_delivery", "delivered", "delivery_failed", "delivery_review"];
const IN_FLIGHT_REFRESH_LIMIT = 15;

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

// Admins can change the registration fee in site settings. The amount is stored on each payment row,
// so a fee change never affects a payment that is already in progress.
async function currentMembershipFee() {
  try {
    const settings = await readSiteSettings();
    const fee = Number(settings?.site_settings?.membershipFeeGhs);
    return Number.isFinite(fee) && fee >= 0 ? Math.min(50, fee) : MEMBERSHIP_FEE_GHS;
  } catch (_error) {
    return MEMBERSHIP_FEE_GHS;
  }
}

async function sendMembershipReceipt(admin, membership, reference) {
  if (membership.receipt_sent_at) return { sent: true, status: "sent" };
  try {
    const { data: authData, error: authError } = await admin.auth.admin.getUserById(membership.user_id);
    if (authError) throw authError;
    const { data: profile, error: profileError } = await admin
      .from("agent_profiles")
      .select("full_name, phone")
      .eq("user_id", membership.user_id)
      .single();
    if (profileError) throw profileError;
    const result = await receiptService.sendReceipt({
      id: reference,
      paymentReference: reference,
      receiptTitle: "Sub-agent membership fee",
      email: authData.user.email,
      phone: profile.phone,
      networkName: "NImpatech",
      size: `GHS ${Number(membership.amount) || MEMBERSHIP_FEE_GHS} membership`,
      priceGhs: Number(membership.amount) || MEMBERSHIP_FEE_GHS,
      status: "delivered"
    });
    if (result.sent) {
      const { error } = await admin.from("agent_membership_payments")
        .update({ receipt_sent_at: new Date().toISOString() })
        .eq("paystack_reference", reference);
      if (error) throw error;
    }
    return result;
  } catch (error) {
    console.error("Membership receipt email delivery failed:", error.message);
    return { sent: false, status: "failed" };
  }
}

function getStatus(_req, res) {
  res.json({
    supabaseConfigured: supabase.isConfigured(),
    paystackConfigured: paymentService.isConfigured()
  });
}

function safeHandler(handler, genericMessage) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) console.error("Sub-agent request failed:", error.message);
      res.status(statusCode).json({
        error: statusCode >= 500 && statusCode !== 503 ? genericMessage : error.message
      });
    }
  };
}

function makeCallbackUrl(pathname, params) {
  const callbackBase = process.env.PAYMENT_CALLBACK_URL || "http://localhost:3000/success.html";
  const callback = new URL(pathname, callbackBase);
  for (const [key, value] of Object.entries(params)) callback.searchParams.set(key, value);
  return callback.toString();
}

function siteUrl() {
  return String(process.env.PUBLIC_SITE_URL || "https://nimpatechdata.com").replace(/\/$/, "");
}

// Recruit fee charged to the Tier 1 agent's downline. Zero means free activation.
async function recruitFeeFor(admin, tier1Id) {
  const { data, error } = await admin.from("agent_profiles").select("recruit_fee_ghs").eq("user_id", tier1Id).maybeSingle();
  if (error) throw error;
  return data ? round2(data.recruit_fee_ghs) : 0;
}

async function uplineIsActive(admin, profile) {
  if (profile.tier !== 2 || !profile.referred_by) return true;
  const { data, error } = await admin.from("agent_profiles")
    .select("membership_status")
    .eq("user_id", profile.referred_by)
    .maybeSingle();
  if (error) throw error;
  return data?.membership_status === "active";
}

// Ensures a store address and store name exist, for profiles created before storefronts shipped.
async function ensureStoreSetup(admin, profile) {
  if (profile.store_slug && profile.store_name) return profile;
  const storeName = profile.store_name || `${String(profile.full_name || "My").split(" ")[0]}'s Store`;
  const slug = profile.store_slug || await agentStore.reserveStoreSlug(admin, storeName, profile.user_id);
  const { error } = await admin.from("agent_profiles")
    .update({ store_slug: slug, store_name: storeName })
    .eq("user_id", profile.user_id);
  if (error) throw error;
  return { ...profile, store_slug: slug, store_name: storeName };
}

// Maps each product to what this seller pays and what they charge, for the price editor and the storefront.
async function sellerCatalog(admin, profile) {
  const catalog = await agentCatalog.getAgentCatalog();
  const [{ data: prices, error: priceError }, tier1PricesResult] = await Promise.all([
    admin.from("agent_bundle_prices").select("bundle_id, sale_price").eq("agent_id", profile.user_id),
    profile.tier === 2 && profile.referred_by
      ? admin.from("agent_bundle_prices").select("bundle_id, sale_price").eq("agent_id", profile.referred_by)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (priceError) throw priceError;
  if (tier1PricesResult.error) throw tier1PricesResult.error;
  const priceMap = new Map((prices || []).map((row) => [row.bundle_id, Number(row.sale_price)]));
  const tier1PriceMap = new Map((tier1PricesResult.data || []).map((row) => [row.bundle_id, Number(row.sale_price)]));

  return catalog.map((item) => {
    const baseCost = profile.tier === 2
      ? agentOrders.baseCostFromTier1Price(item.basePrice, tier1PriceMap.get(item.bundleId) ?? null)
      : round2(item.basePrice);
    const salePrice = priceMap.has(item.bundleId) ? priceMap.get(item.bundleId) : null;
    return {
      bundleId: item.bundleId,
      group: item.group,
      networkName: item.networkName,
      size: item.size,
      sizeLabel: item.sizeLabel,
      validity: item.validity,
      badge: item.badge,
      available: item.available,
      manualFulfilment: item.manualFulfilment,
      adminCost: round2(item.basePrice),
      baseCost,
      salePrice,
      profit: salePrice === null ? null : round2(salePrice - baseCost),
      belowCost: salePrice !== null && salePrice < baseCost
    };
  });
}

// Order rows for the portal. Includes the customer's number, because the owner is the seller for that customer.
function orderRow(order) {
  return {
    id: order.id,
    phone: order.phone,
    customerName: order.customer_name || "",
    group: order.product_group || "mtn",
    networkName: order.product_group === "checkers" ? "Result checker" : order.network === "airteltigo" ? "AirtelTigo" : order.network === "telecel" ? "Telecel" : "MTN",
    sizeLabel: order.size_label || `${order.size_gb}GB`,
    status: order.status,
    salePrice: Number(order.sale_price),
    baseCost: Number(order.base_price),
    profit: order.status === "delivered" ? Number(order.profit_amount) : null,
    issue: ["delivery_failed", "delivery_review"].includes(order.status) ? (order.failure_message || null) : null,
    createdAt: order.created_at,
    deliveredAt: order.delivered_at || null,
    tier: order.tier2_agent_id ? 2 : 1
  };
}

// Filtered, newest-first order list for one seller's store.
async function queryOrders(admin, agentId, filters = {}) {
  let query = admin.from("agent_orders")
    .select("*")
    .eq("store_id", agentId)
    .order("created_at", { ascending: false })
    .limit(Math.min(Number(filters.limit) || 100, 200));
  if (ORDER_STATUSES.includes(filters.status)) query = query.eq("status", filters.status);
  if (agentCatalog.GROUPS.some((group) => group.id === filters.group)) query = query.eq("product_group", filters.group);
  const q = String(filters.q || "").trim();
  if (UUID_PATTERN.test(q)) query = query.eq("id", q.toLowerCase());
  else if (/\d{3,}/.test(q)) query = query.ilike("phone", `%${q.replace(/\D/g, "")}%`);
  const { data, error } = await query;
  if (error) throw error;
  let orders = data || [];
  const inFlight = orders.filter((order) => order.status === "paid_awaiting_delivery" && order.justice_reference).slice(0, IN_FLIGHT_REFRESH_LIMIT);
  if (inFlight.length) {
    const refreshed = new Map();
    for (const order of inFlight) {
      try {
        refreshed.set(order.id, await agentOrders.refreshAgentOrder(admin, order));
      } catch (error) {
        console.error("Sub-agent delivery refresh failed:", error.message);
      }
    }
    orders = orders.map((order) => refreshed.get(order.id) || order);
  }
  return orders;
}

const enroll = safeHandler(async (req, res) => {
  const { fullName, email, phone, password } = req.body || {};
  const name = String(fullName || "").trim().slice(0, 90);
  const requestedStoreName = agentStore.cleanText(req.body?.storeName, agentStore.STORE_NAME_MAX);
  const storeName = requestedStoreName || name.slice(0, 60);
  const whatsapp = agentStore.normalizeWhatsapp(req.body?.whatsapp);
  const referrerId = String(req.body?.referrerId || "").trim();
  const referrerSlug = String(req.body?.referrerSlug || "").trim().toLowerCase();
  if (!name || !EMAIL_PATTERN.test(String(email || "").trim()) || !phone || String(password || "").length < 8) {
    throw httpError("Enter your name, email, phone number, and a password of at least 8 characters.", 400);
  }

  const normalizedPhone = normalizeGhanaNumber(phone);
  if (!isValidGhanaMobile(normalizedPhone)) throw httpError("Enter a valid Ghana mobile number.", 400);
  if (whatsapp === undefined) throw httpError("Enter a valid Ghana WhatsApp number.", 400);
  if (storeName.length < 2) throw httpError("Enter a store name with at least 2 characters.", 400);

  const admin = supabase.getAdminClient();
  let referrer = null;
  if (referrerId || referrerSlug) {
    if (referrerSlug && !agentStore.isValidSlug(referrerSlug)) throw httpError("This reseller invitation link is invalid.", 400);
    if (referrerId && !UUID_PATTERN.test(referrerId)) throw httpError("This reseller invitation link is invalid.", 400);
    let query = admin.from("agent_profiles")
      .select("user_id, tier, membership_status, recruit_fee_ghs");
    query = referrerSlug ? query.eq("store_slug", referrerSlug) : query.eq("user_id", referrerId);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    if (!data || data.membership_status !== "active") throw httpError("This reseller invitation is no longer active.", 400);
    if (data.tier !== 1) throw httpError("This invitation belongs to a sub-agent who cannot recruit. Ask your upline for a new link.", 400);
    if (requestedStoreName.length < 2) throw httpError("Enter a store name with at least 2 characters.", 400);
    if (!whatsapp) throw httpError("Enter a WhatsApp number for your storefront.", 400);
    referrer = data;
  }

  const fee = referrer ? round2(referrer.recruit_fee_ghs) : Math.min(50, await currentMembershipFee());
  if (fee < 0 || fee > 50) throw httpError("The registration fee must be between GHS 0 and GHS 50.", 400);
  const freeActivation = Boolean(referrer) && fee === 0;
  if (!freeActivation && !paymentService.isConfigured()) {
    throw httpError("Paystack must be configured before sub-agent enrollment.", 503);
  }

  const userEmail = String(email).trim().toLowerCase();
  const slug = await agentStore.reserveStoreSlug(admin, storeName, null);
  const { data: userData, error: userError } = await admin.auth.admin.createUser({
    email: userEmail,
    password,
    email_confirm: true,
    user_metadata: { full_name: name, phone: normalizedPhone, whatsapp }
  });
  if (userError) throw httpError(userError.message, 400);

  const { error: profileError } = await admin.from("agent_profiles").insert({
    user_id: userData.user.id,
    full_name: name,
    phone: normalizedPhone,
    membership_status: freeActivation ? "active" : "pending",
    membership_source: freeActivation ? "referral_free" : "payment",
    referred_by: referrer ? referrer.user_id : null,
    store_name: storeName,
    store_slug: slug,
    store_whatsapp: whatsapp
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(userData.user.id).catch(() => {});
    throw httpError("Could not create agent profile.", 500);
  }

  const storeUrl = agentStore.storeUrl(siteUrl(), slug);
  if (freeActivation) return res.status(201).json({ activated: true, loginUrl: "/agents.html#login", storeUrl, storeSlug: slug, storeName });

  const reference = `join_${crypto.randomUUID()}`;
  const { error: membershipError } = await admin.from("agent_membership_payments").insert({
    user_id: userData.user.id,
    paystack_reference: reference,
    amount: fee,
    status: "pending"
  });
  if (membershipError) throw membershipError;
  const payment = await paymentService.initializePayment({
    id: reference,
    email: userEmail,
    priceGhs: fee,
    callbackUrl: makeCallbackUrl(`/store/${encodeURIComponent(slug)}`, { membershipReference: reference }),
    metadata: { purpose: referrer ? "sub_agent_recruit_fee" : "sub_agent_membership", userId: userData.user.id }
  });
  if (payment.demo) throw httpError("Live Paystack checkout is required to activate an agent account.", 503);
  return res.status(201).json({ activated: false, authorizationUrl: payment.authorizationUrl, reference, storeUrl, storeSlug: slug, storeName });
}, "Could not start sub-agent registration.");

const confirmMembership = safeHandler(async (req, res) => {
  const reference = String(req.body?.reference || "");
  if (!reference.startsWith("join_")) throw httpError("Membership reference is invalid.", 400);
  const admin = supabase.getAdminClient();
  const { data: membership, error } = await admin
    .from("agent_membership_payments")
    .select("user_id, amount, status, receipt_sent_at")
    .eq("paystack_reference", reference)
    .maybeSingle();
  if (error) throw error;
  if (!membership) throw httpError("Membership payment was not found.", 404);
  if (membership.status !== "paid") {
    const verification = await paymentService.verifyPayment(reference, reference, Number(membership.amount));
    if (!verification.paid) throw httpError("The membership payment is not confirmed yet.", 402);

    const { error: activationError } = await admin.rpc("activate_agent_membership", { p_reference: reference });
    if (activationError) throw activationError;
  }
  const { data: profile, error: profileError } = await admin.from("agent_profiles")
    .select("user_id, full_name, store_slug, store_name")
    .eq("user_id", membership.user_id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) throw httpError("Agent profile was not found after activation.", 404);
  const readyProfile = await ensureStoreSetup(admin, profile);
  const receipt = await sendMembershipReceipt(admin, membership, reference);
  res.json({
    active: true,
    receiptSent: receipt.sent,
    storeName: readyProfile.store_name,
    storeSlug: readyProfile.store_slug,
    storeUrl: agentStore.storeUrl(siteUrl(), readyProfile.store_slug)
  });
}, "Could not verify membership payment.");

const login = safeHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) throw httpError("Enter your email and password.", 400);
  const auth = supabase.getAuthClient();
  const { data, error } = await auth.auth.signInWithPassword({
    email: String(email).trim().toLowerCase(),
    password
  });
  if (error || !data.session) throw httpError("Email or password is incorrect.", 401);

  const admin = supabase.getAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("agent_profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) throw httpError("Sub-agent profile was not found.", 403);
  if (profile.membership_status === "suspended") throw httpError("This sub-agent account is suspended. Contact support.", 403);
  res.json({
    accessToken: data.session.access_token,
    expiresAt: data.session.expires_at,
    profile,
    membershipPending: profile.membership_status !== "active"
  });
}, "Could not sign in to the sub-agent portal.");

const retryMembership = safeHandler(async (req, res) => {
  const { admin, user, profile } = await agentSession.getAgentIdentity(req);
  if (profile.membership_status === "active") return res.status(409).json({ error: "Membership is already active." });
  if (profile.membership_status === "suspended") throw httpError("This sub-agent account is suspended. Contact support.", 403);

  const fee = Math.min(50, profile.referred_by ? await recruitFeeFor(admin, profile.referred_by) : await currentMembershipFee());
  if (profile.referred_by && fee === 0) {
    await admin.from("agent_profiles")
      .update({ membership_status: "active", membership_source: "referral_free" })
      .eq("user_id", user.id);
    return res.json({ activated: true });
  }
  if (!paymentService.isConfigured()) throw httpError("Paystack checkout is not configured.", 503);

  const reference = `join_${crypto.randomUUID()}`;
  const { error: insertError } = await admin.from("agent_membership_payments").insert({
    user_id: user.id,
    paystack_reference: reference,
    amount: fee,
    status: "pending"
  });
  if (insertError) throw insertError;

  try {
    const payment = await paymentService.initializePayment({
      id: reference,
      email: user.email,
      priceGhs: fee,
      callbackUrl: makeCallbackUrl("/agent-membership-success.html", { reference }),
      metadata: { purpose: profile.referred_by ? "sub_agent_recruit_fee" : "sub_agent_membership", userId: user.id }
    });
    if (payment.demo) throw httpError("Live Paystack checkout is required to activate an agent account.", 503);
    res.status(201).json({ authorizationUrl: payment.authorizationUrl, reference });
  } catch (error) {
    if (error.statusCode) {
      await admin.from("agent_membership_payments").delete().eq("paystack_reference", reference);
    }
    throw error;
  }
}, "Could not restart membership payment.");

const getCatalog = safeHandler(async (_req, res) => {
  const items = await agentCatalog.getAgentCatalog();
  res.json({
    groups: agentCatalog.GROUPS.map(({ id, label }) => ({ id, label })),
    items: items.map(({ bundleId, group, networkName, size, validity, available }) => ({ bundleId, group, networkName, size, validity, available }))
  });
}, "Could not load the sub-agent catalog.");

const getDashboard = safeHandler(async (req, res) => {
  const identity = req.agent || await loadActiveAgent(req);
  const { admin, user } = identity;
  const profile = await ensureStoreSetup(admin, identity.profile);
  const [adminState, catalog, uplineActive] = await Promise.all([
    storeControl.getStoreState(),
    sellerCatalog(admin, profile),
    uplineIsActive(admin, profile)
  ]);

  const { data: authData } = await admin.auth.admin.getUserById(user.id);
  const orders = await queryOrders(admin, user.id, { limit: 100 });

  const { data: ledger, error: ledgerError } = await admin
    .from("agent_wallet_ledger")
    .select("id, order_id, amount, entry_type, note, created_at")
    .eq("agent_id", user.id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (ledgerError) throw ledgerError;

  const { data: pending, error: pendingError } = await admin.from("agent_withdrawals")
    .select("amount")
    .eq("agent_id", user.id)
    .eq("status", "pending");
  if (pendingError) throw pendingError;

  const { data: allStoreOrders, error: storeOrdersError } = await admin.from("agent_orders")
    .select("status, sale_price, profit_amount, created_at, product_group")
    .eq("store_id", user.id)
    .order("created_at", { ascending: false })
    .limit(5000);
  if (storeOrdersError) throw storeOrdersError;
  const { data: allLedger, error: allLedgerError } = await admin.from("agent_wallet_ledger")
    .select("entry_type, amount, created_at")
    .eq("agent_id", user.id)
    .in("entry_type", ["sale_profit", "downline_commission", "recruitment_commission"]);
  if (allLedgerError) throw allLedgerError;

  let downlineCount = 0;
  if (profile.tier === 1) {
    const { count, error } = await admin.from("agent_profiles")
      .select("user_id", { count: "exact", head: true })
      .eq("referred_by", user.id);
    if (error) throw error;
    downlineCount = count || 0;
  }

  const status = agentStore.storeStatus({ profile, adminState, uplineActive });
  const metrics = agentMetrics.summarize({ storeOrders: allStoreOrders || [], ledgerRows: allLedger || [] });
  const deliveredOrders = (allStoreOrders || []).filter((order) => order.status === "delivered");
  const productMix = agentCatalog.GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    orders: deliveredOrders.filter((order) => (order.product_group || "mtn") === group.id).length
  }));
  const minimumWithdrawalGhs = minimumWithdrawal();
  const pendingPayouts = round2((pending || []).reduce((total, row) => total + Number(row.amount), 0));
  let parentReseller = null;
  if (profile.tier === 2 && profile.referred_by) {
    const { data: parent, error: parentError } = await admin.from("agent_profiles")
      .select("tier, full_name, store_name, store_slug, store_logo_url, store_whatsapp")
      .eq("user_id", profile.referred_by)
      .maybeSingle();
    if (parentError) throw parentError;
    if (parent && Number(parent.tier) === 1) {
      parentReseller = {
        fullName: parent.full_name || "",
        storeName: parent.store_name || parent.full_name || "Your reseller",
        storeLogoUrl: parent.store_logo_url || null,
        storeWhatsapp: parent.store_whatsapp || null,
        storeUrl: parent.store_slug ? agentStore.storeUrl(siteUrl(), parent.store_slug) : null
      };
    }
  }

  res.json({
    profile: {
      userId: user.id,
      fullName: profile.full_name,
      email: authData?.user?.email || null,
      phone: profile.phone,
      tier: profile.tier,
      membershipStatus: profile.membership_status,
      walletBalance: round2(profile.wallet_balance),
      createdAt: profile.created_at,
      storeSlug: profile.store_slug,
      storeName: profile.store_name,
      storeLogoUrl: profile.store_logo_url,
      storeWhatsapp: profile.store_whatsapp,
      storeAnnouncement: profile.store_announcement,
      storeClosedMessage: profile.store_closed_message,
      storeOpen: profile.store_open !== false,
      recruitFeeGhs: round2(profile.recruit_fee_ghs),
      customBio: profile.custom_bio || "",
      whatsappGroupUrl: profile.tier === 1 ? profile.whatsapp_group_url || "" : ""
    },
    parentReseller,
    store: { ...agentStore.publicStore(profile, status, siteUrl()), reason: status.reason, ownerOpen: profile.store_open !== false },
    metrics: {
      ...metrics,
      withdrawable: round2(profile.wallet_balance),
      pendingPayouts,
      minimumWithdrawalGhs
    },
    network: {
      tier: profile.tier,
      downlineCount,
      recruitUrl: profile.tier === 1 ? `${agentStore.storeUrl(siteUrl(), profile.store_slug)}?join=1` : null
    },
    groups: agentCatalog.GROUPS.map(({ id, label }) => ({ id, label })),
    catalog,
    productMix,
    orders: orders.map(orderRow),
    walletEntries: ledger || []
  });
}, "Could not load the sub-agent dashboard.");

function minimumWithdrawal() {
  const configured = Number(process.env.AGENT_MIN_WITHDRAWAL_GHS);
  return Number.isFinite(configured) && configured > 0 ? configured : 20;
}

const listOrders = safeHandler(async (req, res) => {
  const { admin, user } = req.agent || await loadActiveAgent(req);
  const orders = await queryOrders(admin, user.id, {
    status: String(req.query.status || ""),
    group: String(req.query.group || ""),
    q: String(req.query.q || ""),
    limit: req.query.limit
  });
  res.json({ orders: orders.map(orderRow) });
}, "Could not load your orders.");

const getAnalytics = safeHandler(async (req, res) => {
  const { admin, user, profile } = req.agent || await loadActiveAgent(req);
  const period = ["7d", "30d"].includes(req.query.period) ? req.query.period : "7d";
  const now = new Date();
  const buckets = agentMetrics.buildBuckets(now, period);
  const since = buckets[0].start.toISOString();

  const { data: storeOrders, error: storeError } = await admin.from("agent_orders")
    .select("status, sale_price, profit_amount, created_at")
    .eq("store_id", user.id)
    .gte("created_at", since)
    .limit(5000);
  if (storeError) throw storeError;

  let uplineOrders = [];
  let recruitmentRows = [];
  if (profile.tier === 1) {
    const { data, error } = await admin.from("agent_orders")
      .select("status, upline_commission, created_at")
      .eq("tier1_agent_id", user.id)
      .neq("store_id", user.id)
      .gte("created_at", since)
      .limit(5000);
    if (error) throw error;
    uplineOrders = data || [];
    const { data: commissions, error: commissionError } = await admin.from("agent_wallet_ledger")
      .select("amount, created_at")
      .eq("agent_id", user.id)
      .eq("entry_type", "recruitment_commission")
      .gte("created_at", since)
      .limit(5000);
    if (commissionError) throw commissionError;
    recruitmentRows = commissions || [];
  }

  res.json(agentMetrics.buildSeries({ now, period, storeOrders: storeOrders || [], uplineOrders, recruitmentRows }));
}, "Could not load your sales chart.");

const createWalletTopup = safeHandler(async (req, res) => {
  const { admin, user } = req.agent || await loadActiveAgent(req);
  const amount = round2(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 10 || amount > 5000) {
    throw httpError("Enter an amount from GHS 10 to GHS 5,000.", 400);
  }
  if (!paymentService.isConfigured()) throw httpError("Paystack checkout is not configured for wallet funding.", 503);

  const reference = `wallet_${crypto.randomUUID()}`;
  const { error: insertError } = await admin.from("agent_wallet_topups").insert({
    agent_id: user.id,
    paystack_reference: reference,
    amount,
    status: "pending"
  });
  if (insertError) throw insertError;

  try {
    const payment = await paymentService.initializePayment({
      id: reference,
      email: user.email,
      priceGhs: amount,
      callbackUrl: makeCallbackUrl("/agents/dashboard", { topup: reference }),
      metadata: { purpose: "agent_wallet_topup", agentId: user.id }
    });
    if (payment.demo) throw httpError("Live Paystack checkout is required to fund your wallet.", 503);
    res.status(201).json({ authorizationUrl: payment.authorizationUrl, reference, amount });
  } catch (error) {
    await admin.from("agent_wallet_topups").delete().eq("paystack_reference", reference).eq("agent_id", user.id);
    throw error;
  }
}, "Could not start wallet funding.");

const confirmWalletTopup = safeHandler(async (req, res) => {
  const { admin, user } = req.agent || await loadActiveAgent(req);
  const reference = String(req.body?.reference || "");
  if (!reference.startsWith("wallet_")) throw httpError("Wallet payment reference is invalid.", 400);
  const { data: topup, error } = await admin.from("agent_wallet_topups")
    .select("id, amount, status")
    .eq("paystack_reference", reference)
    .eq("agent_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!topup) throw httpError("Wallet top-up was not found.", 404);
  if (topup.status !== "paid") {
    const verification = await paymentService.verifyPayment(reference, reference, Number(topup.amount));
    if (!verification.paid) throw httpError("Payment is not confirmed yet. Please refresh in a moment.", 402);
    const { error: creditError } = await admin.rpc("credit_agent_wallet_topup", { p_reference: reference });
    if (creditError) throw creditError;
  }
  const { data: profile, error: profileError } = await admin.from("agent_profiles")
    .select("wallet_balance")
    .eq("user_id", user.id)
    .single();
  if (profileError) throw profileError;
  res.json({ funded: true, amount: Number(topup.amount), walletBalance: round2(profile.wallet_balance) });
}, "Could not confirm wallet funding.");

const savePrice = safeHandler(async (req, res) => {
  const { admin, user, profile } = req.agent || await loadActiveAgent(req);
  const bundleId = String(req.body?.bundleId || "");
  const item = await agentCatalog.findBundle(bundleId);
  if (!item) throw httpError("Choose an available product.", 400);

  // Null clears the price, which takes the product off this storefront.
  if (req.body?.salePrice === null) {
    const { error } = await admin.from("agent_bundle_prices").delete().eq("agent_id", user.id).eq("bundle_id", bundleId);
    if (error) throw error;
    return res.json({ bundleId, salePrice: null });
  }

  const salePrice = round2(req.body?.salePrice);
  if (!Number.isFinite(salePrice) || salePrice <= 0) throw httpError("Enter a valid selling price.", 400);
  const baseCost = (await agentOrders.baseCostForSeller(admin, profile, item)).baseCost;
  if (salePrice < baseCost) {
    throw httpError(`Your selling price cannot be below the GHS ${baseCost.toFixed(2)} base cost.`, 400);
  }

  const { error } = await admin.from("agent_bundle_prices").upsert({
    agent_id: user.id,
    bundle_id: bundleId,
    sale_price: salePrice,
    updated_at: new Date().toISOString()
  }, { onConflict: "agent_id,bundle_id" });
  if (error) throw error;
  res.json({ bundleId, salePrice, baseCost, profit: round2(salePrice - baseCost) });
}, "Could not save your price.");

const createOrder = safeHandler(async (req, res) => {
  const { admin, profile } = req.agent || await loadActiveAgent(req);
  const adminState = await storeControl.getStoreState();
  const status = agentStore.storeStatus({ profile, adminState, uplineActive: await uplineIsActive(admin, profile) });
  // A sub-agent can still sell to their own customer when they have paused their public store.
  if (!status.open && status.reason !== "owner_closed") throw httpError(status.message, 403);

  const result = await agentOrders.createSale({
    admin,
    seller: profile,
    bundleId: String(req.body?.bundleId || ""),
    phone: req.body?.phone,
    customerName: req.body?.customerName,
    callbackUrl: (id) => makeCallbackUrl("/agent-order-success.html", { orderId: id, reference: id }),
    purpose: "agent_data_sale"
  });
  res.status(201).json(result);
}, "Could not create this sub-agent order.");

const confirmOrder = safeHandler(async (req, res) => {
  const { admin, user } = req.agent || await loadActiveAgent(req);
  const orderId = String(req.body?.orderId || "");
  const reference = String(req.body?.reference || "");
  if (!UUID_PATTERN.test(orderId)) throw httpError("Sub-agent order was not found.", 404);
  const { data: order, error } = await admin
    .from("agent_orders")
    .select("*")
    .eq("id", orderId)
    .eq("store_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!order) throw httpError("Sub-agent order was not found.", 404);
  const result = await agentOrders.fulfilAgentOrder({ admin, order, reference });
  res.json({ order: result.order, receiptSent: result.receiptSent, manual: Boolean(result.manual) });
}, "Could not confirm the sub-agent order.");

module.exports = {
  getStatus,
  enroll,
  confirmMembership,
  login,
  retryMembership,
  getCatalog,
  getDashboard,
  savePrice,
  listOrders,
  getAnalytics,
  createWalletTopup,
  confirmWalletTopup,
  createOrder,
  confirmOrder,
  // Shared helpers for the other agent, storefront, and admin controllers.
  makeCallbackUrl,
  sellerCatalog,
  orderRow,
  queryOrders,
  uplineIsActive,
  ensureStoreSetup,
  minimumWithdrawal,
  siteUrl,
  recruitFeeFor,
  safeHandler
};
