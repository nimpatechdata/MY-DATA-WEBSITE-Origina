// Formats an elapsed duration in seconds the way the storefront shows it:
// "45 secs", "1 min 24 secs", "2 mins".
function plural(count, singular, pluralForm) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function formatDeliveryDuration(seconds) {
  const total = Math.round(Number(seconds));
  if (!Number.isFinite(total) || total < 0) return "—";
  if (total < 60) return plural(total, "sec", "secs");
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  const minutesText = plural(minutes, "min", "mins");
  return remainder === 0 ? minutesText : `${minutesText} ${plural(remainder, "sec", "secs")}`;
}

// Seconds between when an order started and when it was delivered, or null.
function deliverySeconds(order) {
  if (!order || order.status !== "delivered") return null;
  const startedAt = new Date(order.delivery?.startedAt || order.createdAt).getTime();
  const deliveredAt = new Date(order.delivery?.deliveredAt).getTime();
  if (!Number.isFinite(startedAt) || !Number.isFinite(deliveredAt)) return null;
  const seconds = (deliveredAt - startedAt) / 1000;
  return seconds >= 0 ? seconds : null;
}

module.exports = { formatDeliveryDuration, deliverySeconds };
