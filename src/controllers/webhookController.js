const checkoutController = require("./checkoutController");
const paymentService = require("../services/paymentService");
const orders = require("../store/orders");
const crypto = require("crypto");
const agentOrders = require("../services/agentOrders");
const supabase = require("../services/supabaseClient");

// Sub-agent storefront and dashboard sales are paid through the same Paystack account. A charge.success
// for one of them completes it here, so payment is recorded even if the customer never returns to the site.
async function handleSubAgentPayment(reference, res) {
  const admin = supabase.getAdminClient();
  const agentOrder = await agentOrders.findOrderByReference(admin, reference);
  if (!agentOrder) return res.json({ received: true, processed: false });
  try {
    const result = await agentOrders.fulfilAgentOrder({ admin, order: agentOrder, reference });
    return res.json({ received: true, processed: true, kind: "sub_agent", status: result.order?.status || null });
  } catch (error) {
    if (error.statusCode === 402) {
      return res.status(503).json({ received: true, processed: false, reason: "Paystack success is waiting for transaction verification." });
    }
    // Business rejections (already processed, mismatched reference) are final. Acknowledge them so Paystack does not retry.
    if (error.statusCode && error.statusCode < 500) {
      return res.json({ received: true, processed: false, reason: error.message });
    }
    throw error;
  }
}

async function handleAgentWalletTopup(reference, res) {
  const admin = supabase.getAdminClient();
  const { data: topup, error } = await admin.from("agent_wallet_topups")
    .select("id, amount, status")
    .eq("paystack_reference", reference)
    .maybeSingle();
  if (error) throw error;
  if (!topup) return false;
  if (topup.status === "paid") {
    res.json({ received: true, processed: true, kind: "agent_wallet_topup", status: "paid" });
    return true;
  }
  const verification = await paymentService.verifyPayment(reference, reference, Number(topup.amount));
  if (!verification.paid) {
    res.json({ received: true, processed: false, kind: "agent_wallet_topup", status: "unverified" });
    return true;
  }
  const { error: creditError } = await admin.rpc("credit_agent_wallet_topup", { p_reference: reference });
  if (creditError) throw creditError;
  res.json({ received: true, processed: true, kind: "agent_wallet_topup", status: "paid" });
  return true;
}

async function handlePaymentWebhook(req, res) {
  const rawBody = req.rawBody;
  const signature = req.get("x-paystack-signature");
  if (!paymentService.verifyWebhookSignature(rawBody, signature)) {
    return res.status(401).json({ error: "Invalid Paystack signature." });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: "Invalid Paystack event body." });
  }

  if (event.event !== "charge.success") {
    return res.json({ received: true, processed: false });
  }

  const reference = event.data?.reference;
  if (typeof reference !== "string" || !reference) {
    return res.json({ received: true, processed: false });
  }

  try {
    const order = await orders.getOrderByPaymentReference(reference);
    if (!order) {
      if (await handleAgentWalletTopup(reference, res)) return;
      return handleSubAgentPayment(reference, res);
    }

    const confirmationResponse = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; }
    };
    await checkoutController.confirmPayment({ body: { orderId: order.id, reference } }, confirmationResponse);
    if (confirmationResponse.statusCode === 402 || confirmationResponse.statusCode >= 500) {
      return res.status(503).json({ received: true, processed: false, reason: "Paystack success is waiting for payment or delivery processing." });
    }
    return res.status(confirmationResponse.statusCode).json(confirmationResponse.body || { received: true, processed: true });
  } catch (error) {
    console.error("Paystack webhook processing failed:", error.message);
    return res.status(503).json({ error: "Payment event processing is temporarily unavailable." });
  }
}

function verifyVtuWebhookSignature(rawBody, signature, body) {
  const secret = process.env.DATAMART_WEBHOOK_SECRET || process.env.VTU_WEBHOOK_SECRET;
  if (!secret) return true;
  if (!rawBody || !signature) return false;

  const provided = String(signature).replace(/^sha256=/i, "");
  const providedBuffer = Buffer.from(provided, "utf8");
  const signedBodies = [rawBody];
  if (body && typeof body === "object") signedBodies.push(JSON.stringify(body));

  return signedBodies.some((signedBody) => {
    const expected = crypto.createHmac("sha256", secret).update(signedBody).digest("hex");
    const expectedBuffer = Buffer.from(expected, "utf8");
    return (
      expectedBuffer.length === providedBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, providedBuffer)
    );
  });
}

async function handleVtuWebhook(req, res) {
  const signature =
    req.get("x-datamart-signature") ||
    req.get("x-vtu-signature") ||
    req.get("x-webhook-signature");
  if (!verifyVtuWebhookSignature(req.rawBody, signature, req.body)) {
    return res.status(401).json({ error: "Invalid VTU webhook signature." });
  }

  const event = req.body || {};
  const data = event.data || {};
  const eventName = String(event.event || req.get("x-datamart-event") || "").toLowerCase();
  const providerStatus = String(data.status || eventName.split(".").pop() || "unknown").toUpperCase();
  const completed = ["COMPLETED", "SUCCESS", "DELIVERED", "FULFILLED"].includes(providerStatus);
  const failed = ["FAILED", "CANCELLED", "REJECTED"].includes(providerStatus);
  const references = [data.orderReference, data.transactionId, data.orderId]
    .filter((value) => typeof value === "string" && value);

  if (!references.length) {
    return res.status(400).json({ error: "Webhook is missing a provider order reference." });
  }

  try {
    const order = (await orders.listOrders()).find((candidate) => {
      const delivery = candidate.delivery || {};
      return [
        delivery.providerReference,
        delivery.providerOrderReference,
        delivery.providerTransactionReference
      ].some((reference) => references.includes(reference));
    });

    if (!order) return res.status(404).json({ received: true, matched: false });

    const nextStatus = completed
      ? "delivered"
      : failed
        ? "delivery_failed"
        : ["paid_awaiting_delivery", "delivery_review"].includes(order.status)
          ? order.status
          : order.status;
    const delivery = {
      ...(order.delivery || {}),
      provider: "datamart",
      providerReference: data.orderReference || order.delivery?.providerReference,
      providerOrderReference: data.orderReference || order.delivery?.providerOrderReference,
      providerTransactionReference: data.transactionId || order.delivery?.providerTransactionReference,
      providerStatus,
      delivered: completed,
      failed,
      deliveredAt: completed
        ? (data.updatedAt || event.timestamp || new Date().toISOString())
        : (order.delivery?.deliveredAt || null),
      webhookEvent: event.event || null,
      webhookUpdatedAt: event.timestamp || new Date().toISOString(),
      rawWebhook: event
    };

    const updated = await orders.updateOrder(order.id, {
      status: nextStatus,
      delivery
    });
    return res.json({ received: true, matched: true, orderId: updated.id, status: updated.status });
  } catch (error) {
    console.error("VTU webhook processing failed:", error.message);
    return res.status(503).json({ error: "VTU webhook processing is temporarily unavailable." });
  }
}

module.exports = { handlePaymentWebhook, handleVtuWebhook, verifyVtuWebhookSignature };
