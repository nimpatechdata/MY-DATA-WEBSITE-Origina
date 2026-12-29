// Sub-agent sales: pricing and commission routing, checkout, and fulfilment.
// The dashboard, the public storefront, and the Paystack webhook all finish orders through fulfilAgentOrder,
// so a sale is credited the same way however the customer paid.
const crypto = require("crypto");
const paymentService = require("./paymentService");
const vtuService = require("./vtuService");
const receiptService = require("./receiptService");
const agentCatalog = require("./agentCatalog");
const { httpError } = require("./agentSession");
const { normalizeGhanaNumber, isValidGhanaMobile, phoneMatchesNetwork } = require("../utils/phone");

const SOLD_STATUSES = ["paid", "paid_awaiting_delivery", "delivered", "delivery_failed", "delivery_review"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

// Pure: Tier 1 earns its price minus admin cost; Tier 2 earns above the Tier 1 price.
function splitSale({ salePrice, baseCost, adminCost, tier }) {
  const sale = round2(salePrice);
  const base = round2(baseCost);
  const admin = round2(adminCost);
  if (![sale, base, admin].every(Number.isFinite) || base <= 0 || admin <= 0) {
    throw httpError("Prices must be positive amounts.", 400);
  }
  if (sale < base) {
    throw httpError(`The customer price cannot be below the GHS ${base.toFixed(2)} base cost.`, 400);
  }
  const uplineCommission = tier === 2 ? Math.max(0, round2(base - admin)) : 0;
  return { profit: round2(sale - base), uplineCommission };
}

// Pure: a Tier 2 seller's base is the Tier 1 reseller's customer price.
// If Tier 1 has not set a price for the bundle, use the admin cost as the floor.
function baseCostFromTier1Price(adminCost, tier1Price) {
  const admin = round2(adminCost);
  if (tier1Price === null || tier1Price === undefined) return admin;
  return Math.max(round2(tier1Price), admin);
}

// Kept as a compatibility alias for existing consumers of the old helper name.
function baseCostFromWholesale(adminCost, wholesalePrice) {
  return baseCostFromTier1Price(adminCost, wholesalePrice);
}

async function wholesalePriceFor(admin, tier1Id, bundleId) {
  const { data, error } = await admin.from("agent_wholesale_prices")
    .select("wholesale_price")
    .eq("tier1_agent_id", tier1Id)
    .eq("bundle_id", bundleId)
    .maybeSingle();
  if (error) throw error;
  return data ? Number(data.wholesale_price) : null;
}

async function sellerPriceFor(admin, sellerId, bundleId) {
  const { data, error } = await admin.from("agent_bundle_prices")
    .select("sale_price")
    .eq("agent_id", sellerId)
    .eq("bundle_id", bundleId)
    .maybeSingle();
  if (error) throw error;
  return data ? Number(data.sale_price) : null;
}

async function tier1PriceFor(admin, tier1Id, bundleId) {
  return sellerPriceFor(admin, tier1Id, bundleId);
}

// Tier 2 pays the Tier 1 reseller's saved customer price, or the admin cost if Tier 1 has not priced the bundle.
async function baseCostForSeller(admin, seller, bundle) {
  const adminCost = round2(bundle.basePrice);
  if (seller.tier !== 2) return { tier1Id: seller.user_id, tier2Id: null, adminCost, baseCost: adminCost };
  if (!seller.referred_by) throw httpError("This store is not linked to a Tier 1 sub-agent.", 409);
  const tier1Price = await tier1PriceFor(admin, seller.referred_by, bundle.bundleId);
  return { tier1Id: seller.referred_by, tier2Id: seller.user_id, adminCost, baseCost: baseCostFromTier1Price(adminCost, tier1Price) };
}

// Works out every price for one sale, from the seller's profile and the product.
async function quoteSale({ admin, seller, bundleId }) {
  const bundle = await agentCatalog.findBundle(bundleId);
  if (!bundle) throw httpError("That product is not available.", 404);
  if (!bundle.available) throw httpError("This product is currently unavailable.", 400);

  const salePrice = await sellerPriceFor(admin, seller.user_id, bundle.bundleId);
  if (salePrice === null) throw httpError("This product is not priced in this store yet.", 400);

  const chain = await baseCostForSeller(admin, seller, bundle);
  const split = splitSale({ salePrice, baseCost: chain.baseCost, adminCost: chain.adminCost, tier: seller.tier });
  return { bundle, salePrice: round2(salePrice), ...chain, ...split };
}

const NETWORK_LABELS = { mtn: "MTN", telecel: "Telecel", airteltigo: "AirtelTigo" };

function validateRecipient(bundle, rawPhone) {
  const phone = normalizeGhanaNumber(rawPhone);
  if (!isValidGhanaMobile(phone)) throw httpError("Enter a valid Ghana mobile number.", 400);
  // Result checkers are not tied to a network, so any valid Ghana mobile number is accepted for them.
  if (bundle.network !== "checker" && !phoneMatchesNetwork(phone, bundle.network)) {
    throw httpError(`That number does not look like a ${NETWORK_LABELS[bundle.network] || "matching"} line.`, 400);
  }
  return phone;
}

// Creates an awaiting-payment order and a Paystack checkout. Returns the authorization URL.
async function createSale({ admin, seller, bundleId, phone, customerName, email, callbackUrl, purpose }) {
  const cleanName = String(customerName || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 90);
  if (cleanName.length < 2) throw httpError("Enter the customer's name.", 400);
  const customerEmail = String(email || "").trim().toLowerCase();
  if (customerEmail && !EMAIL_PATTERN.test(customerEmail)) throw httpError("Enter a valid customer email address.", 400);

  const quote = await quoteSale({ admin, seller, bundleId });
  const cleanPhone = validateRecipient(quote.bundle, phone);

  const id = crypto.randomUUID();
  const { error: insertError } = await admin.from("agent_orders").insert({
    id,
    agent_id: seller.user_id,
    store_id: seller.user_id,
    tier1_agent_id: quote.tier1Id,
    tier2_agent_id: quote.tier2Id,
    network: quote.bundle.network,
    size_gb: quote.bundle.sizeGb,
    size_label: quote.bundle.sizeLabel,
    bundle_id: quote.bundle.bundleId,
    product_group: quote.bundle.group,
    phone: cleanPhone,
    customer_name: cleanName,
    customer_email: customerEmail,
    base_price: quote.baseCost,
    sale_price: quote.salePrice,
    admin_base_cost: quote.adminCost,
    upline_commission: quote.uplineCommission,
    status: "awaiting_payment",
    paystack_reference: id
  });
  if (insertError) throw insertError;

  let payment;
  try {
    payment = await paymentService.initializePayment({
      id,
      email: customerEmail,
      priceGhs: quote.salePrice,
      network: quote.bundle.network,
      bundleId: quote.bundle.bundleId,
      phone: cleanPhone,
      // callbackUrl may be a function of the new order ID, so the return link can carry it.
      callbackUrl: typeof callbackUrl === "function" ? callbackUrl(id) : callbackUrl,
      metadata: { purpose, sellerId: seller.user_id, customerName: cleanName }
    });
  } catch (error) {
    await admin.from("agent_orders").delete().eq("id", id);
    throw error;
  }
  if (payment.demo) {
    await admin.from("agent_orders").delete().eq("id", id);
    throw httpError("Live Paystack checkout is required for sub-agent sales.", 503);
  }

  return {
    orderId: id,
    authorizationUrl: payment.authorizationUrl,
    salePrice: quote.salePrice,
    baseCost: quote.baseCost,
    profit: quote.profit,
    uplineCommission: quote.uplineCommission
  };
}

async function sendAgentOrderReceipt(admin, order) {
  if (order.receipt_sent_at) return { sent: true, status: "sent" };
  if (!String(order.customer_email || "").trim()) return { sent: false, status: "phone_tracking" };
  try {
    const result = await receiptService.sendReceipt({
      id: order.id,
      paymentReference: order.paystack_reference,
      receiptTitle: "Sub-agent customer purchase",
      email: order.customer_email,
      networkName: order.product_group === "checkers" ? "Result checker" : order.network === "airteltigo" ? "AirtelTigo" : order.network.toUpperCase(),
      size: order.size_label || `${order.size_gb}GB`,
      phone: order.phone,
      priceGhs: Number(order.sale_price),
      status: order.status
    });
    if (result.sent) {
      const { error } = await admin.from("agent_orders")
        .update({ receipt_sent_at: new Date().toISOString() })
        .eq("id", order.id);
      if (error) throw error;
    }
    return result;
  } catch (error) {
    console.error("Agent order receipt email delivery failed:", error.message);
    return { sent: false, status: "failed" };
  }
}

async function findOrderByReference(admin, reference) {
  const { data, error } = await admin.from("agent_orders")
    .select("*")
    .eq("paystack_reference", reference)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function creditDelivered(admin, order, providerReference, providerStatus) {
  const { error } = await admin.rpc("complete_agent_order", {
    p_order_id: order.id,
    p_agent_id: order.agent_id,
    p_justice_reference: providerReference || null,
    p_provider_status: providerStatus || null
  });
  if (error) throw error;
}

// Finishes a paid order. Safe to call again: a repeat call never credits twice.
async function fulfilAgentOrder({ admin, order, reference }) {
  if (["delivered", "paid_awaiting_delivery", "delivery_review"].includes(order.status)) {
    const receipt = await sendAgentOrderReceipt(admin, order);
    return { order, receiptSent: receipt.sent };
  }
  if (order.status === "delivery_failed") throw httpError("The provider rejected this order. Contact support before retrying.", 409);
  if (!["awaiting_payment", "payment_failed"].includes(order.status)) throw httpError("This order cannot be confirmed again.", 409);
  if (reference !== order.paystack_reference) throw httpError("Payment reference does not match this order.", 400);

  const verification = await paymentService.verifyPayment(reference, order.paystack_reference, Number(order.sale_price));
  // Left as awaiting_payment on purpose, so a later webhook or retry can still complete it.
  if (!verification.paid) throw httpError("Paystack has not confirmed this payment yet.", 402);

  const now = new Date().toISOString();
  const { data: claimed, error: lockError } = await admin.from("agent_orders")
    .update({ status: "delivery_review", paid_at: now, updated_at: now })
    .eq("id", order.id)
    .in("status", ["awaiting_payment", "payment_failed"])
    .select("*")
    .maybeSingle();
  if (lockError) throw lockError;
  if (!claimed) throw httpError("This order is already being processed. Refresh for its status.", 409);

  const receipt = await sendAgentOrderReceipt(admin, { ...claimed, status: "paid" });

  if (claimed.product_group === "checkers") {
    // Result checkers have no provider API. Support sends them, then marks the order delivered.
    await admin.from("agent_orders").update({
      provider_status: "MANUAL",
      failure_message: "Support will send this result checker and mark it delivered. Your profit is credited then.",
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    const { data: manual } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
    return { order: manual, receiptSent: receipt.sent, manual: true };
  }

  let delivery;
  try {
    delivery = await vtuService.deliverBundle({
      id: order.id,
      network: order.network,
      size: order.size_label || `${Number(order.size_gb)}GB`,
      phone: order.phone,
      priceGhs: Number(order.sale_price),
      bundleId: order.bundle_id || `${order.network}-${order.size_gb}gb`
    });
  } catch (providerError) {
    const status = providerError.providerRejected ? "delivery_failed" : "delivery_review";
    await admin.from("agent_orders").update({
      status,
      failure_message: String(providerError.message || "Delivery failed").slice(0, 400),
      failure_details: {
        rateLimit: providerError.rateLimit || null,
        ...(providerError.providerDetails || {})
      },
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    throw httpError(status === "delivery_failed"
      ? "The provider rejected this order. Contact support before retrying."
      : "Payment is confirmed, but delivery needs a manual status check. Contact support before retrying.", 502);
  }

  if (delivery.failed) {
    await admin.from("agent_orders").update({
      status: "delivery_failed",
      justice_reference: delivery.providerReference,
      provider_status: delivery.providerStatus,
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    throw httpError("The provider could not complete delivery. Contact support before retrying.", 502);
  }

  if (delivery.delivered) {
    await creditDelivered(admin, order, delivery.providerReference, delivery.providerStatus);
  } else {
    const { error: updateError } = await admin.from("agent_orders").update({
      status: "paid_awaiting_delivery",
      justice_reference: delivery.providerReference,
      provider_status: delivery.providerStatus,
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    if (updateError) throw updateError;
  }

  const { data: updated, error: readError } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
  if (readError) throw readError;
  return { order: updated, receiptSent: receipt.sent };
}

// Admin recovery claims an unconfirmed/failed payment or a failed delivery before dispatching once.
async function dispatchClaimedAgentOrder({ admin, order }) {
  const receipt = await sendAgentOrderReceipt(admin, { ...order, status: "paid" });
  if (order.product_group === "checkers") {
    const { error } = await admin.from("agent_orders").update({
      provider_status: "MANUAL",
      failure_message: "Support will send this result checker and mark it delivered. Your profit is credited then.",
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    if (error) throw error;
    const { data, error: readError } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
    if (readError) throw readError;
    return { order: data, receiptSent: receipt.sent, manual: true };
  }

  let delivery;
  try {
    delivery = await vtuService.deliverBundle({
      id: order.id,
      network: order.network,
      size: order.size_label || `${Number(order.size_gb)}GB`,
      phone: order.phone,
      priceGhs: Number(order.sale_price),
      bundleId: order.bundle_id || `${order.network}-${order.size_gb}gb`
    });
  } catch (error) {
    const status = error.providerRejected ? "delivery_failed" : "delivery_review";
    const { error: updateError } = await admin.from("agent_orders").update({
      status,
      failure_message: String(error.message || "Delivery failed").slice(0, 400),
      failure_details: { rateLimit: error.rateLimit || null, ...(error.providerDetails || {}) },
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    if (updateError) throw updateError;
    const { data } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
    return { order: data, receiptSent: receipt.sent, deliveryError: error.message };
  }

  if (delivery.failed) {
    const { error } = await admin.from("agent_orders").update({
      status: "delivery_failed",
      justice_reference: delivery.providerReference,
      provider_status: delivery.providerStatus,
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    if (error) throw error;
  } else if (delivery.delivered) {
    await creditDelivered(admin, order, delivery.providerReference, delivery.providerStatus);
  } else {
    const { error } = await admin.from("agent_orders").update({
      status: "paid_awaiting_delivery",
      justice_reference: delivery.providerReference,
      provider_status: delivery.providerStatus,
      updated_at: new Date().toISOString()
    }).eq("id", order.id);
    if (error) throw error;
  }

  const { data, error } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
  if (error) throw error;
  return { order: data, receiptSent: receipt.sent, deliveryError: delivery.failed ? "The provider rejected this delivery." : null };
}

async function adminConfirmPaidAndDeliver({ admin, orderId, adminEmail, note }) {
  const now = new Date().toISOString();
  const { data: claimed, error } = await admin.from("agent_orders").update({
    status: "delivery_review",
    paid_at: now,
    provider_status: "ADMIN_CONFIRMED_PAID",
    failure_message: null,
    failure_details: { adminPaymentConfirmation: { adminEmail: adminEmail || null, note, confirmedAt: now } },
    updated_at: now
  }).eq("id", orderId).in("status", ["awaiting_payment", "payment_failed"]).select("*").maybeSingle();
  if (error) throw error;
  if (!claimed) throw httpError("Only an unconfirmed payment can be manually confirmed. Refresh and check its status.", 409);
  return dispatchClaimedAgentOrder({ admin, order: claimed });
}

async function resendFailedAgentOrder({ admin, orderId }) {
  const { data: claimed, error } = await admin.from("agent_orders").update({
    status: "delivery_review",
    provider_status: "ADMIN_RESENDING",
    failure_message: null,
    updated_at: new Date().toISOString()
  }).eq("id", orderId).eq("status", "delivery_failed").not("paid_at", "is", null).select("*").maybeSingle();
  if (error) throw error;
  if (!claimed) throw httpError("Only a paid failed reseller delivery can be resent. Refresh and check its status.", 409);
  return dispatchClaimedAgentOrder({ admin, order: claimed });
}

// Support action for result checkers: marks the order delivered and credits the profit once.
async function markManuallyDelivered({ admin, orderId }) {
  const { data: order, error } = await admin.from("agent_orders").select("*").eq("id", orderId).maybeSingle();
  if (error) throw error;
  if (!order) throw httpError("Sub-agent order was not found.", 404);
  if (order.product_group !== "checkers") throw httpError("Only result checker orders are delivered manually.", 400);
  if (order.status === "delivered") return order;
  if (order.status !== "delivery_review") throw httpError("This order is not waiting for manual delivery.", 409);
  await creditDelivered(admin, order, null, "MANUAL_DELIVERED");
  const { data: updated, error: readError } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
  if (readError) throw readError;
  return updated;
}

// Pulls delivery status from the provider for orders still in flight. Used by the dashboard refresh.
async function refreshAgentOrder(admin, order) {
  if (order.status !== "paid_awaiting_delivery" || !order.justice_reference) return order;
  const delivery = await vtuService.getDeliveryStatus(order.justice_reference);
  if (!delivery) return order;
  if (delivery.delivered) {
    await creditDelivered(admin, order, order.justice_reference, delivery.providerStatus);
  } else {
    const nextStatus = delivery.failed ? "delivery_failed" : "paid_awaiting_delivery";
    const { error } = await admin.from("agent_orders")
      .update({ status: nextStatus, provider_status: delivery.providerStatus, updated_at: new Date().toISOString() })
      .eq("id", order.id);
    if (error) throw error;
  }
  const { data, error } = await admin.from("agent_orders").select("*").eq("id", order.id).single();
  if (error) throw error;
  return data;
}

module.exports = {
  SOLD_STATUSES,
  splitSale,
  baseCostFromTier1Price,
  baseCostFromWholesale,
  quoteSale,
  baseCostForSeller,
  sellerPriceFor,
  wholesalePriceFor,
  tier1PriceFor,
  validateRecipient,
  createSale,
  fulfilAgentOrder,
  adminConfirmPaidAndDeliver,
  resendFailedAgentOrder,
  markManuallyDelivered,
  refreshAgentOrder,
  findOrderByReference,
  sendAgentOrderReceipt
};
