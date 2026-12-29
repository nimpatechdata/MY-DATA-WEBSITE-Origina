// Sub-agent network: storefront branding, Tier 1 downlines and wholesale prices, and payouts.
// Tier 1-only routes are guarded by requireTier1 in routes/api.js, and each handler checks the tier again.
const crypto = require("crypto");
const supabase = require("../services/supabaseClient");
const agentCatalog = require("../services/agentCatalog");
const agentStore = require("../services/agentStore");
const agentOrders = require("../services/agentOrders");
const agentSession = require("../services/agentSession");
const imageUpload = require("../services/imageUpload");
const momoService = require("../services/momoService");
const { normalizeGhanaNumber, isValidGhanaMobile, phoneMatchesNetwork } = require("../utils/phone");
const agentController = require("./agentController");

const { httpError, loadActiveAgent } = agentSession;
const { safeHandler } = agentController;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_BUCKET = process.env.AGENT_LOGO_BUCKET || "storefront-logos";
const MOMO_NETWORKS = ["mtn", "telecel", "airteltigo"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function identityOf(req) {
  return req.agent || loadActiveAgent(req);
}

// ---- Storefront branding and controls ----------------------------------------
const saveStore = safeHandler(async (req, res) => {
  const { admin, user, profile } = await identityOf(req);
  const body = req.body || {};
  const updates = {};

  if (body.storeName !== undefined) {
    const name = agentStore.cleanText(body.storeName, agentStore.STORE_NAME_MAX);
    if (name.length < 2) throw httpError("Enter a store name with at least 2 characters.", 400);
    updates.store_name = name;
  }
  if (body.whatsapp !== undefined) {
    const whatsapp = agentStore.normalizeWhatsapp(body.whatsapp);
    if (whatsapp === undefined) throw httpError("Enter a valid Ghana WhatsApp number, for example 0241234567.", 400);
    updates.store_whatsapp = whatsapp;
  }
  if (body.announcement !== undefined) {
    updates.store_announcement = agentStore.cleanText(body.announcement, agentStore.ANNOUNCEMENT_MAX);
  }
  if (body.customBio !== undefined) {
    updates.custom_bio = agentStore.cleanText(body.customBio, agentStore.CUSTOM_BIO_MAX);
  }
  if (body.whatsappGroupUrl !== undefined) {
    if (profile.tier !== 1) throw httpError("Only Tier 1 resellers can set a WhatsApp community link.", 403);
    const groupUrl = agentStore.normalizeWhatsappGroupUrl(body.whatsappGroupUrl);
    if (groupUrl === undefined) throw httpError("Enter a valid WhatsApp invite link from chat.whatsapp.com.", 400);
    updates.whatsapp_group_url = groupUrl;
  }
  if (body.closedMessage !== undefined) {
    updates.store_closed_message = agentStore.cleanText(body.closedMessage, agentStore.CLOSED_MESSAGE_MAX);
  }
  if (body.storeOpen !== undefined) {
    updates.store_open = Boolean(body.storeOpen);
  }
  if (body.recruitFeeGhs !== undefined) {
    if (profile.tier !== 1) throw httpError("Only Tier 1 sub-agents set a recruitment fee.", 403);
    const fee = round2(body.recruitFeeGhs);
    if (!Number.isFinite(fee) || fee < 0 || fee > 50) throw httpError("Enter a recruitment fee between GHS 0 and GHS 50. Use 0 for free activation.", 400);
    updates.recruit_fee_ghs = fee;
  }
  if (Object.keys(updates).length === 0) throw httpError("Nothing to save.", 400);

  const { error } = await admin.from("agent_profiles").update(updates).eq("user_id", user.id);
  if (error) throw error;
  const { data, error: readError } = await admin.from("agent_profiles")
    .select(agentSession.PROFILE_COLUMNS)
    .eq("user_id", user.id)
    .single();
  if (readError) throw readError;
  res.json({
    storeName: data.store_name,
    storeWhatsapp: data.store_whatsapp,
    storeAnnouncement: data.store_announcement,
    customBio: data.custom_bio,
    whatsappGroupUrl: data.whatsapp_group_url,
    storeClosedMessage: data.store_closed_message,
    storeOpen: data.store_open !== false,
    recruitFeeGhs: round2(data.recruit_fee_ghs)
  });
}, "Could not save your store settings.");

const saveStoreLogo = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const { buffer, contentType, ext } = imageUpload.parseImageDataUrl(req.body?.dataUrl, {
    maxBytes: LOGO_MAX_BYTES,
    unsupportedMessage: "Upload a logo photo (JPEG, PNG, WebP, GIF, HEIC, or AVIF).",
    tooLargeMessage: "Logos must be 2 MB or smaller after compression.",
    invalidMessage: "That file is not a valid image."
  });
  const path = `logos/${user.id}/${crypto.randomUUID()}.${ext}`;
  const storage = admin.storage.from(LOGO_BUCKET);
  const { error: uploadError } = await storage.upload(path, buffer, { contentType, cacheControl: "3600", upsert: false });
  if (uploadError) throw httpError("Could not store the logo. Check the storefront-logos storage bucket.", 503);
  const logoUrl = storage.getPublicUrl(path).data.publicUrl;
  const { error } = await admin.from("agent_profiles").update({ store_logo_url: logoUrl }).eq("user_id", user.id);
  if (error) throw error;
  res.json({ logoUrl });
}, "Could not upload your store logo.");

// ---- Tier 1: downlines ---------------------------------------------------------
async function downlineAggregates(admin, tier1Id) {
  const { data, error } = await admin.from("agent_orders")
    .select("tier2_agent_id, status, upline_commission")
    .eq("tier1_agent_id", tier1Id)
    .neq("store_id", tier1Id)
    .limit(10000);
  if (error) throw error;
  const totals = new Map();
  for (const row of data || []) {
    const entry = totals.get(row.tier2_agent_id) || { orders: 0, profit: 0 };
    if (agentOrders.SOLD_STATUSES.includes(row.status)) entry.orders += 1;
    if (row.status === "delivered") entry.profit += Number(row.upline_commission || 0);
    totals.set(row.tier2_agent_id, entry);
  }
  return totals;
}

const listDownlines = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const { data: children, error } = await admin.from("agent_profiles")
    .select("user_id, full_name, phone, membership_status, membership_source, store_name, store_slug, created_at")
    .eq("referred_by", user.id)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const [totals, emails] = await Promise.all([
    downlineAggregates(admin, user.id),
    Promise.all((children || []).map((child) => admin.auth.admin.getUserById(child.user_id).then(({ data }) => data?.user?.email || null).catch(() => null)))
  ]);
  res.json({
    downlines: (children || []).map((child, index) => {
      const totalsFor = totals.get(child.user_id) || { orders: 0, profit: 0 };
      return {
        userId: child.user_id,
        fullName: child.full_name,
        storeName: child.store_name || child.full_name,
        storeSlug: child.store_slug,
        phone: child.phone,
        email: emails[index],
        status: child.membership_status,
        source: child.membership_source,
        joinedAt: child.created_at,
        totalOrders: totalsFor.orders,
        profitGenerated: round2(totalsFor.profit)
      };
    })
  });
}, "Could not load your sub-agents.");

const createDownline = safeHandler(async (req, res) => {
  const { admin, user, profile } = await identityOf(req);
  if (Number(profile.recruit_fee_ghs || 0) > 0) {
    throw httpError("Manual creation is available for free recruitment. Share your registration link so paid sign-ups can complete checkout.", 400);
  }
  const body = req.body || {};
  const fullName = agentStore.cleanText(body.fullName, 90);
  const email = String(body.email || "").trim().toLowerCase();
  const phone = normalizeGhanaNumber(body.phone);
  const password = String(body.password || "");
  const storeName = agentStore.cleanText(body.storeName, agentStore.STORE_NAME_MAX) || `${fullName.split(" ")[0]}'s Store`;
  if (fullName.length < 2) throw httpError("Enter the sub-agent's full name.", 400);
  if (!EMAIL_PATTERN.test(email)) throw httpError("Enter a valid email address.", 400);
  if (!isValidGhanaMobile(phone)) throw httpError("Enter a valid Ghana mobile number.", 400);
  if (password.length < 8) throw httpError("Password must be at least 8 characters.", 400);

  const slug = await agentStore.reserveStoreSlug(admin, storeName, null);
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone, account_type: "sub_agent" }
  });
  if (createError) {
    const duplicate = /already|registered|exists/i.test(createError.message || "");
    throw httpError(duplicate ? "An account already exists for this email." : createError.message, duplicate ? 409 : 400);
  }

  const { error: profileError } = await admin.from("agent_profiles").insert({
    user_id: created.user.id,
    full_name: fullName,
    phone,
    membership_status: "active",
    membership_source: "downline_manual",
    referred_by: user.id,
    store_name: storeName,
    store_slug: slug
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
    throw profileError;
  }
  res.status(201).json({
    userId: created.user.id,
    email,
    storeSlug: slug,
    storeName,
    storeUrl: agentStore.storeUrl(agentController.siteUrl(), slug),
    status: "active"
  });
}, "Could not add this sub-agent.");

const setDownlineStatus = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const targetId = String(req.params.userId || "");
  const active = Boolean(req.body?.active);
  const { data, error } = await admin.from("agent_profiles")
    .update({ membership_status: active ? "active" : "suspended" })
    .eq("user_id", targetId)
    .eq("referred_by", user.id)
    .in("membership_status", ["active", "suspended"])
    .select("user_id, membership_status")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw httpError("That sub-agent was not found under your account.", 404);
  res.json({ userId: data.user_id, status: data.membership_status });
}, "Could not update this sub-agent.");

// ---- Tier 1: wholesale prices for downlines -----------------------------------
const listWholesale = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const [catalog, { data: rows, error }] = await Promise.all([
    agentCatalog.getAgentCatalog(),
    admin.from("agent_wholesale_prices").select("bundle_id, wholesale_price").eq("tier1_agent_id", user.id)
  ]);
  if (error) throw error;
  const priceMap = new Map((rows || []).map((row) => [row.bundle_id, Number(row.wholesale_price)]));
  res.json({
    groups: agentCatalog.GROUPS.map(({ id, label }) => ({ id, label })),
    items: catalog.map((item) => {
      const wholesale = priceMap.has(item.bundleId) ? priceMap.get(item.bundleId) : null;
      return {
        bundleId: item.bundleId,
        group: item.group,
        networkName: item.networkName,
        size: item.size,
        adminCost: round2(item.basePrice),
        wholesalePrice: wholesale,
        effectiveWholesale: wholesale ?? round2(item.basePrice),
        available: item.available
      };
    })
  });
}, "Could not load wholesale prices.");

const saveWholesale = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const bundleId = String(req.body?.bundleId || "");
  const item = await agentCatalog.findBundle(bundleId);
  if (!item) throw httpError("Choose an available product.", 404);

  if (req.body?.wholesalePrice === null || req.body?.wholesalePrice === "") {
    const { error } = await admin.from("agent_wholesale_prices").delete().eq("tier1_agent_id", user.id).eq("bundle_id", bundleId);
    if (error) throw error;
    return res.json({ bundleId, wholesalePrice: null, effectiveWholesale: round2(item.basePrice) });
  }

  const wholesale = round2(req.body?.wholesalePrice);
  if (!Number.isFinite(wholesale) || wholesale <= 0 || wholesale > 100000) throw httpError("Enter a valid wholesale price.", 400);
  if (wholesale < round2(item.basePrice)) {
    throw httpError(`Wholesale cannot be below your GHS ${round2(item.basePrice).toFixed(2)} admin cost.`, 400);
  }
  const { error } = await admin.from("agent_wholesale_prices").upsert({
    tier1_agent_id: user.id,
    bundle_id: bundleId,
    wholesale_price: wholesale,
    updated_at: new Date().toISOString()
  }, { onConflict: "tier1_agent_id,bundle_id" });
  if (error) throw error;
  res.json({ bundleId, wholesalePrice: wholesale, effectiveWholesale: wholesale });
}, "Could not save the wholesale price.");

// ---- Payouts ------------------------------------------------------------------
const verifyMomo = safeHandler(async (req, res) => {
  await identityOf(req);
  const network = String(req.query.network || "").toLowerCase();
  const number = normalizeGhanaNumber(req.query.number);
  if (!MOMO_NETWORKS.includes(network)) throw httpError("Choose MTN MoMo, Telecel Cash, or AT Money.", 400);
  if (!isValidGhanaMobile(number) || !phoneMatchesNetwork(number, network)) {
    throw httpError("That number does not match the chosen mobile money network.", 400);
  }
  const result = await momoService.resolveMomoAccount({ network, phone: number });
  res.json({ network, number, verified: result.verified, accountName: result.accountName });
}, "Could not verify that mobile money account.");

const listWithdrawals = safeHandler(async (req, res) => {
  const { admin, user } = await identityOf(req);
  const { data, error } = await admin.from("agent_withdrawals")
    .select("id, amount, momo_network, momo_number, account_name, status, payout_reference, created_at, reviewed_at")
    .eq("agent_id", user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const pending = (data || []).filter((row) => row.status === "pending").reduce((total, row) => total + Number(row.amount), 0);
  res.json({
    minimumWithdrawalGhs: agentController.minimumWithdrawal(),
    pendingTotal: round2(pending),
    withdrawals: (data || []).map((row) => ({
      id: row.id,
      amount: round2(row.amount),
      network: row.momo_network,
      number: row.momo_number,
      accountName: row.account_name,
      status: row.status,
      payoutReference: row.payout_reference,
      requestedAt: row.created_at,
      reviewedAt: row.reviewed_at
    }))
  });
}, "Could not load your payouts.");

const requestWithdrawal = safeHandler(async (req, res) => {
  const { admin, user, profile } = await identityOf(req);
  const amount = round2(req.body?.amount);
  const network = String(req.body?.network || "").toLowerCase();
  const number = normalizeGhanaNumber(req.body?.number);
  const minimum = agentController.minimumWithdrawal();
  if (!Number.isFinite(amount) || amount <= 0) throw httpError("Enter a withdrawal amount.", 400);
  if (amount < minimum) throw httpError(`The minimum withdrawal is GHS ${minimum.toFixed(2)}.`, 400);
  if (!MOMO_NETWORKS.includes(network)) throw httpError("Choose MTN MoMo, Telecel Cash, or AT Money.", 400);
  if (!isValidGhanaMobile(number) || !phoneMatchesNetwork(number, network)) {
    throw httpError("That number does not match the chosen mobile money network.", 400);
  }
  if (Number(profile.wallet_balance) < amount) throw httpError("Your withdrawable balance is too low for this request.", 400);

  // Verify again on the server. The name shown on screen is never trusted.
  const verification = await momoService.resolveMomoAccount({ network, phone: number });
  if (!verification.verified) {
    throw httpError("We could not verify the name on that mobile money account. Check the number and try again.", 400);
  }

  const { data, error } = await admin.rpc("request_agent_withdrawal", {
    p_agent_id: user.id,
    p_amount: amount,
    p_momo_network: network,
    p_momo_number: number,
    p_account_name: verification.accountName,
    p_account_verified: true,
    p_minimum: minimum
  });
  if (error) {
    if (error.code === "P0001") throw httpError(error.message, 400);
    throw error;
  }
  res.status(201).json({ id: data, status: "pending", accountName: verification.accountName, amount });
}, "Could not submit your withdrawal request.");

module.exports = {
  saveStore,
  saveStoreLogo,
  listDownlines,
  createDownline,
  setDownlineStatus,
  listWholesale,
  saveWholesale,
  verifyMomo,
  listWithdrawals,
  requestWithdrawal
};
