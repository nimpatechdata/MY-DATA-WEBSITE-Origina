const orders = require("../store/orders");
const networks = require("../config/networks");
const { deliverySeconds, formatDeliveryDuration } = require("../utils/duration");

const SAMPLE_SIZE = 50;
const MIN_SAMPLES = 3;
const MAX_PLAUSIBLE_SECONDS = 6 * 60 * 60;
const CACHE_MS = 60_000;
const DEFAULT_LABEL = "1–3 mins";

function rangeLabel(averageSeconds) {
  const minutes = averageSeconds / 60;
  if (minutes < 1) return "Under 1 min";
  const low = Math.floor(minutes);
  return `${low}–${low + 1} ${low + 1 === 1 ? "min" : "mins"}`;
}

// Pure: summarises recent delivered orders into a per-network speed estimate.
function computeDeliverySpeeds(allOrders, { sampleSize = SAMPLE_SIZE } = {}) {
  const result = {};
  for (const networkId of Object.keys(networks)) {
    const durations = allOrders
      .filter((order) => order.network === networkId && order.status === "delivered")
      .map((order) => deliverySeconds(order))
      .filter((seconds) => seconds !== null && seconds <= MAX_PLAUSIBLE_SECONDS)
      .slice(0, sampleSize);

    if (durations.length < MIN_SAMPLES) {
      result[networkId] = { label: DEFAULT_LABEL, averageSeconds: null, sampleSize: durations.length, source: "default" };
      continue;
    }
    const averageSeconds = durations.reduce((sum, value) => sum + value, 0) / durations.length;
    result[networkId] = {
      label: rangeLabel(averageSeconds),
      averageText: formatDeliveryDuration(averageSeconds),
      averageSeconds: Math.round(averageSeconds),
      sampleSize: durations.length,
      source: "recent_orders"
    };
  }
  return result;
}

let cache = null;

async function getDeliverySpeeds() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const value = computeDeliverySpeeds(await orders.listOrders());
  cache = { at: Date.now(), value };
  return value;
}

module.exports = { computeDeliverySpeeds, getDeliverySpeeds, rangeLabel };
