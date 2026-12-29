// Super Admin controls for the sub-agent network: payouts, account status, manual fulfilment, and result checkers.
const supabase = require("../services/supabaseClient");
const agentCatalog = require("../services/agentCatalog");
const agentOrders = require("../services/agentOrders");
const { httpError } = require("../services/agentSession");
const agentController = require("./agentController");

const { safeHandler } = agentController;
const WITHDRAWAL_STATUSES = ["pending", "paid", "rejected", "all"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ORDER_AUDIT_TABLE = "storefront_order_audit";

async function recordAgentOrderAudit(admin, { orderId, action, adminEmail, previousStatus, newStatus, note }) {
  const { error } = await admin.from(ORDER_AUDIT_TABLE).insert({
    order_id: orderId,
    action,
    admin_email: adminEmail || null,
    previous_status: previousStatus,
    new_status: newStatus,
    note: note || null,
    created_at: new Date().toISOString()
  });
  if (error) console.error("Reseller order audit insert failed:", error.message);
}

async function namesFor(admin, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data, error } = await admin.from("agent_profiles")
    .select("user_id, full_name, phone, store_name, store_slug")
    .in("user_id", unique);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.user_id, row]));
}

const listWithdrawals = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const status = WITHDRAWAL_STATUSES.includes(req.query.status) ? req.query.status : "pending";
  let query = admin.from("agent_withdrawals")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(300);
  if (status !== "all") query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw error;
  const people = await namesFor(admin, (data || []).map((row) => row.agent_id));
  res.json({
    withdrawals: (data || []).map((row) => {
      const person = people.get(row.agent_id) || {};
      return {
        id: row.id,
        agentId: row.agent_id,
        agentName: person.full_name || "Sub-agent",
        storeName: person.store_name || null,
        agentPhone: person.phone || null,
        amount: Number(row.amount),
        network: row.momo_network,
        momoNumber: row.momo_number,
        accountName: row.account_name,
        accountVerified: Boolean(row.account_name_verified),
        status: row.status,
        payoutReference: row.payout_reference,
        adminNote: row.admin_note,
        reviewedBy: row.reviewed_by,
        requestedAt: row.created_at,
        reviewedAt: row.reviewed_at
      };
    })
  });
}, "Could not load withdrawal requests.");

const listRecruitmentEarnings = safeHandler(async (_req, res) => {
  const admin = supabase.getAdminClient();
  const { data, error } = await admin.from("admin_recruitment_earnings")
    .select("id, membership_payment_id, tier1_agent_id, tier2_agent_id, amount, created_at")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const people = await namesFor(admin, (data || []).flatMap((row) => [row.tier1_agent_id, row.tier2_agent_id]));
  const earnings = (data || []).map((row) => ({
    id: row.id,
    amount: Number(row.amount),
    createdAt: row.created_at,
    reseller: people.get(row.tier1_agent_id)?.store_name || people.get(row.tier1_agent_id)?.full_name || "Tier 1 reseller",
    recruit: people.get(row.tier2_agent_id)?.store_name || people.get(row.tier2_agent_id)?.full_name || "Tier 2 agent"
  }));
  res.json({ earnings });
}, "Could not load recruitment earnings.");

// Marks a payout as paid (after the transfer is sent) or rejected (the balance is returned to the wallet).
const reviewWithdrawal = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const id = String(req.params.id || "");
  const action = String(req.body?.action || "");
  const payoutReference = String(req.body?.payoutReference || "").trim().slice(0, 120);
  const note = String(req.body?.note || "").trim().slice(0, 240);
  if (!UUID_PATTERN.test(id)) throw httpError("Withdrawal not found.", 404);
  if (!["paid", "rejected"].includes(action)) throw httpError("Choose paid or rejected.", 400);
  if (action === "paid" && !payoutReference) throw httpError("Enter the mobile money transaction reference before marking this paid.", 400);
  if (action === "rejected" && !note) throw httpError("Add a reason so the sub-agent knows why the request was rejected.", 400);

  const { error } = await admin.rpc("review_agent_withdrawal", {
    p_withdrawal_id: id,
    p_action: action,
    p_reviewer: req.admin?.email || "admin",
    p_payout_reference: action === "paid" ? payoutReference : null,
    p_note: note || null
  });
  if (error) {
    if (error.code === "P0001") throw httpError(error.message, 409);
    throw error;
  }
  res.json({ id, status: action });
}, "Could not update this withdrawal.");

// Admin override: suspend or reactivate any sub-agent account, at any tier.
const setAccountStatus = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const userId = String(req.params.userId || "");
  const status = String(req.body?.status || "");
  if (!UUID_PATTERN.test(userId)) throw httpError("Sub-agent not found.", 404);
  if (!["active", "suspended"].includes(status)) throw httpError("Choose active or suspended.", 400);
  const { data, error } = await admin.from("agent_profiles")
    .update({ membership_status: status })
    .eq("user_id", userId)
    .in("membership_status", ["active", "suspended"])
    .select("user_id, membership_status")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw httpError("Only active or suspended accounts can be changed here.", 409);
  res.json({ userId, status: data.membership_status });
}, "Could not update this sub-agent account.");

const listManualOrders = safeHandler(async (_req, res) => {
  const admin = supabase.getAdminClient();
  const { data, error } = await admin.from("agent_orders")
    .select("*")
    .eq("product_group", "checkers")
    .eq("status", "delivery_review")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  const people = await namesFor(admin, (data || []).map((row) => row.store_id || row.agent_id));
  res.json({
    orders: (data || []).map((row) => ({
      id: row.id,
      product: row.size_label,
      phone: row.phone,
      customerEmail: row.customer_email,
      salePrice: Number(row.sale_price),
      storeName: people.get(row.store_id || row.agent_id)?.store_name || null,
      createdAt: row.created_at
    }))
  });
}, "Could not load manual deliveries.");

const markOrderDelivered = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const id = String(req.params.id || "");
  if (!UUID_PATTERN.test(id)) throw httpError("Order not found.", 404);
  const order = await agentOrders.markManuallyDelivered({ admin, orderId: id });
  res.json({ id: order.id, status: order.status });
}, "Could not mark this order delivered.");

const confirmPaidAgentOrder = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const id = String(req.params.id || "");
  const note = String(req.body?.note || "").trim().slice(0, 240);
  if (!UUID_PATTERN.test(id)) throw httpError("Reseller order was not found.", 404);
  if (note.length < 8) throw httpError("Add a short note describing how you verified this Paystack payment.", 400);
  const { data: before, error } = await admin.from("agent_orders").select("status").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!before) throw httpError("Reseller order was not found.", 404);
  const result = await agentOrders.adminConfirmPaidAndDeliver({ admin, orderId: id, adminEmail: req.admin?.email, note });
  await recordAgentOrderAudit(admin, {
    orderId: id,
    action: "admin_confirmed_payment_and_dispatched",
    adminEmail: req.admin?.email,
    previousStatus: before.status,
    newStatus: result.order.status,
    note
  });
  res.json({ order: { id, status: result.order.status, providerStatus: result.order.provider_status }, deliveryError: result.deliveryError || null });
}, "Could not confirm and dispatch this reseller order.");

const resendFailedAgentOrder = safeHandler(async (req, res) => {
  const admin = supabase.getAdminClient();
  const id = String(req.params.id || "");
  if (!UUID_PATTERN.test(id)) throw httpError("Reseller order was not found.", 404);
  const { data: before, error } = await admin.from("agent_orders").select("status").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!before) throw httpError("Reseller order was not found.", 404);
  const result = await agentOrders.resendFailedAgentOrder({ admin, orderId: id });
  await recordAgentOrderAudit(admin, {
    orderId: id,
    action: "reseller_order_resent_to_provider",
    adminEmail: req.admin?.email,
    previousStatus: before.status,
    newStatus: result.order.status,
    note: result.deliveryError || "Admin resent the paid reseller order to the delivery provider."
  });
  res.json({ order: { id, status: result.order.status, providerStatus: result.order.provider_status }, deliveryError: result.deliveryError || null });
}, "Could not resend this reseller order.");

const getResultCheckers = safeHandler(async (_req, res) => {
  res.json({ checkers: await agentCatalog.getResultCheckers() });
}, "Could not load result checkers.");

const saveResultCheckers = safeHandler(async (req, res) => {
  const list = Array.isArray(req.body?.checkers) ? req.body.checkers : null;
  if (!list) throw httpError("Send the full list of result checkers.", 400);
  for (const item of list) {
    if (!String(item?.id || "").trim()) throw httpError("Every result checker needs an ID.", 400);
    if (!String(item?.name || "").trim()) throw httpError("Every result checker needs a name.", 400);
    if (!(Number(item?.costGhs) > 0)) throw httpError("Every result checker needs a cost above zero.", 400);
  }
  res.json({ checkers: await agentCatalog.saveResultCheckers(list) });
}, "Could not save result checkers.");

module.exports = {
  listRecruitmentEarnings,
  listWithdrawals,
  reviewWithdrawal,
  setAccountStatus,
  listManualOrders,
  markOrderDelivered,
  confirmPaidAgentOrder,
  resendFailedAgentOrder,
  getResultCheckers,
  saveResultCheckers
};
