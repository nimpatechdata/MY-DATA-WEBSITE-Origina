const params = new URLSearchParams(window.location.search);
const orderId = params.get("orderId");
const demo = params.get("demo");
const reference = params.get("reference") || params.get("trxref") || orderId;
const trackingLink = document.getElementById("track-purchase-link");
if (trackingLink && orderId) trackingLink.href = `/track.html?purchaseId=${encodeURIComponent(orderId)}`;
let latestOrder = null;
function renderDeliveryTime(order) {
  latestOrder = order;
  const helpers = window.NimpatechDelivery;
  const element = document.getElementById("delivery-time");
  if (!helpers || !element) return;
  const seconds = helpers.elapsedSeconds(order);
  if (seconds === null) return;
  const delivered = order.status === "delivered";
  element.textContent = delivered ? helpers.deliveredInText(order) : `In progress · ${helpers.formatClock(seconds)}`;
  renderDeliveryTracker(order, seconds);
}

function renderDeliveryTracker(order, seconds) {
  const helpers = window.NimpatechDelivery;
  const delivered = order.status === "delivered";
  const sending = ["paid_awaiting_delivery", "delivery_review", "delivery_failed"].includes(order.status);
  const steps = document.querySelectorAll("#delivery-tracker .delivery-step");
  const doneCount = delivered ? 3 : sending ? 2 : 1;
  steps.forEach((step, index) => {
    const done = index < doneCount;
    step.classList.toggle("is-done", done);
    step.classList.toggle("is-active", index === doneCount - 1 && !delivered);
    step.querySelector(".delivery-step__dot").textContent = done ? "✓" : String(index + 1);
  });
  const bar = document.getElementById("delivery-progress-bar");
  if (bar) bar.style.width = `${(doneCount / 3) * 100}%`;
  const clock = document.getElementById("live-clock");
  const caption = document.getElementById("live-caption");
  if (clock && helpers) clock.textContent = helpers.formatClock(seconds);
  if (caption) caption.textContent = delivered ? "Total delivery time" : "Live delivery timer";
  const tracker = document.getElementById("delivery-tracker");
  if (tracker) tracker.classList.toggle("is-delivered", delivered);
}

window.setInterval(() => {
  if (latestOrder) renderDeliveryTime(latestOrder);
}, 1000);

async function run() {
  if (!orderId) {
    document.getElementById("title").textContent = "No order found";
    document.getElementById("message").textContent =
      "Open checkout and complete a purchase first.";
    return;
  }

  document.getElementById("order-id").textContent = orderId;
  const printButton = document.getElementById("print-receipt");
  printButton.addEventListener("click", () => window.print());

  const requestConfirmation = () => fetch("/api/payments/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, reference })
  });
  const confirmResponse = await requestConfirmation();

  const order = await confirmResponse.json();
  if (!confirmResponse.ok && order.pending) {
    document.getElementById("title").textContent = "Payment confirmation pending";
    document.getElementById("status").textContent = "Awaiting Paystack";
    document.getElementById("message").textContent = order.error;
    let attempts = 0;
    const retryTimer = window.setInterval(async () => {
      attempts += 1;
      try {
        const retryResponse = await requestConfirmation();
        const retryOrder = await retryResponse.json();
        if (retryResponse.ok) {
          window.clearInterval(retryTimer);
          window.location.reload();
        } else if (attempts >= 20) {
          window.clearInterval(retryTimer);
          document.getElementById("message").textContent =
            "We couldn't confirm the payment yet. Keep your order reference and contact support; do not pay again if you were charged.";
        } else if (!retryOrder.pending) {
          window.clearInterval(retryTimer);
          document.getElementById("message").textContent = retryOrder.error || "Payment confirmation could not be completed. Contact support with your order reference.";
        }
      } catch {
        document.getElementById("message").textContent =
          "The payment check is temporarily unavailable. We'll retry automatically; do not pay again if you were charged.";
        if (attempts >= 20) {
          window.clearInterval(retryTimer);
          document.getElementById("message").textContent =
            "We couldn't confirm the payment. Keep your order reference and contact support; do not pay again if you were charged.";
        }
      }
    }, 15_000);
    return;
  }
  if (!confirmResponse.ok) {
    document.getElementById("title").textContent = "Payment not confirmed";
    document.getElementById("message").textContent = order.error || "Try the checkout again.";
    return;
  }

  document.getElementById("status").textContent = order.status;
  printButton.hidden = false;
  const receiptStatus = document.getElementById("receipt-status");
  if (order.receipt?.sent) {
    receiptStatus.textContent = `Emailed to ${order.email}`;
  } else if (!order.email || order.receipt?.status === "email_missing") {
    receiptStatus.textContent = "No email needed; print or track this purchase";
  } else if (order.receipt?.status === "not_configured") {
    receiptStatus.textContent = "Email delivery is not configured";
  } else if (order.receipt?.status === "failed") {
    receiptStatus.textContent = "Email failed; contact support with the reference";
  } else {
    receiptStatus.textContent = "Not sent";
  }
  const networkLabel = document.getElementById("network");
  networkLabel.textContent = order.networkName;
  networkLabel.dataset.network = order.network;
  document.getElementById("bundle").textContent = `${order.size} · GHS ${order.priceGhs}`;
  document.getElementById("phone").textContent = order.phone;
  document.getElementById("eta").textContent = order.delivery?.estimatedDeliveryAt 
    ? new Date(order.delivery.estimatedDeliveryAt).toLocaleTimeString("en-GH", { hour: '2-digit', minute: '2-digit' }) 
    : "Processing...";
  renderDeliveryTime(order);
  setInterval(async () => {
    const latestResponse = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, { headers: { Accept: "application/json" } });
    if (latestResponse.ok) renderDeliveryTime(await latestResponse.json());
  }, 15_000);

  if (order.status === "delivered") {
    document.getElementById("title").textContent = "Data sent";
    document.getElementById("message").textContent = `The ${order.size} bundle is on its way to ${order.phone}. ${order.receipt?.sent ? "Your NImpatech receipt is in your email." : "Your payment is confirmed."}`;
    return;
  }

  document.getElementById("title").textContent = demo ? "Demo order created" : ["delivery_failed", "delivery_review"].includes(order.status) ? "Payment received · delivery needs support" : "Payment received";
  const deliveryMessage = order.delivery?.message || "Your bundle is still being processed.";
  const receiptMessage = order.receipt?.sent
    ? `A separate receipt was emailed to ${order.email}.`
    : !order.email
      ? "Your purchase ID is shown above. Use it to track delivery anytime."
      : "The payment is confirmed, but an email receipt could not be sent. Keep your order reference for support.";
  document.getElementById("message").textContent = `${deliveryMessage} ${receiptMessage}`;
}

run().catch(() => {
  document.getElementById("title").textContent = "Something went wrong";
  document.getElementById("message").textContent = "Refresh this page or start a new checkout.";
});
