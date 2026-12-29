// Dashboard metrics and chart series. Pure functions, so the arithmetic is tested without a database.
// Ghana does not observe daylight saving and sits at UTC+0, so UTC day and week boundaries match local time.
const { SOLD_STATUSES } = require("./agentOrders");

const DAY_MS = 24 * 60 * 60 * 1000;

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function utcDayStart(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function utcWeekStart(date) {
  const day = utcDayStart(date);
  const offset = (day.getUTCDay() + 6) % 7; // weeks start on Monday
  return new Date(day.getTime() - offset * DAY_MS);
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

// Buckets for the chart, oldest first. The dashboard uses 7d and 30d; legacy daily and weekly remain supported.
function buildBuckets(now, period) {
  if (period === "7d" || period === "30d") {
    const days = period === "30d" ? 30 : 7;
    const today = utcDayStart(now);
    return Array.from({ length: days }, (_, index) => {
      const start = new Date(today.getTime() - (days - 1 - index) * DAY_MS);
      return { key: isoDay(start), label: start.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), start, end: new Date(start.getTime() + DAY_MS) };
    });
  }
  if (period === "weekly") {
    const thisWeek = utcWeekStart(now);
    return Array.from({ length: 8 }, (_, index) => {
      const start = new Date(thisWeek.getTime() - (7 - index) * 7 * DAY_MS);
      return { key: isoDay(start), label: start.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), start, end: new Date(start.getTime() + 7 * DAY_MS) };
    });
  }
  const today = utcDayStart(now);
  return Array.from({ length: 14 }, (_, index) => {
    const start = new Date(today.getTime() - (13 - index) * DAY_MS);
    return { key: isoDay(start), label: start.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), start, end: new Date(start.getTime() + DAY_MS) };
  });
}

function bucketKey(period, date) {
  return period === "weekly" ? isoDay(utcWeekStart(date)) : isoDay(utcDayStart(date));
}

// storeOrders: this agent's own storefront orders. uplineOrders: downline orders that pay this Tier 1 agent.
function buildSeries({ now = new Date(), period = "daily", storeOrders = [], uplineOrders = [], recruitmentRows = [] }) {
  const buckets = buildBuckets(now, period);
  const byKey = new Map(buckets.map((bucket) => [bucket.key, { label: bucket.label, date: bucket.key, sales: 0, profit: 0, orders: 0 }]));

  for (const order of storeOrders) {
    if (!SOLD_STATUSES.includes(order.status)) continue;
    const bucket = byKey.get(bucketKey(period, new Date(order.created_at)));
    if (!bucket) continue;
    bucket.sales += Number(order.sale_price || 0);
    bucket.orders += 1;
    if (order.status === "delivered") bucket.profit += Number(order.profit_amount || 0);
  }
  for (const order of uplineOrders) {
    if (order.status !== "delivered") continue;
    const bucket = byKey.get(bucketKey(period, new Date(order.created_at)));
    if (!bucket) continue;
    bucket.profit += Number(order.upline_commission || 0);
  }
  for (const row of recruitmentRows) {
    const bucket = byKey.get(bucketKey(period, new Date(row.created_at)));
    if (bucket) bucket.profit += Number(row.amount || 0);
  }

  return {
    period,
    points: buckets.map((bucket) => {
      const point = byKey.get(bucket.key);
      return { ...point, sales: round2(point.sales), profit: round2(point.profit) };
    })
  };
}

// Headline numbers for the four metric cards.
function summarize({ now = new Date(), storeOrders = [], ledgerRows = [] }) {
  const today = isoDay(utcDayStart(now));
  const yesterday = isoDay(new Date(utcDayStart(now).getTime() - DAY_MS));
  const sold = storeOrders.filter((order) => SOLD_STATUSES.includes(order.status));
  const todayRows = sold.filter((order) => isoDay(new Date(order.created_at)) === today);
  const yesterdayRows = sold.filter((order) => isoDay(new Date(order.created_at)) === yesterday);
  const todayOrders = todayRows.length;
  const todaySuccessfulOrders = todayRows.filter((order) => order.status === "delivered").length;
  const todayPendingOrders = todayRows.filter((order) => ["paid", "paid_awaiting_delivery", "delivery_review"].includes(order.status)).length;
  const todayFailedOrders = todayRows.filter((order) => order.status === "delivery_failed").length;
  const salesVolume = sold.reduce((total, order) => total + Number(order.sale_price || 0), 0);
  const pendingProfit = sold
    .filter((order) => ["paid", "paid_awaiting_delivery", "delivery_review"].includes(order.status))
    .reduce((total, order) => total + Number(order.profit_amount || 0), 0);
  const netProfit = ledgerRows
    .filter((row) => ["sale_profit", "downline_commission", "recruitment_commission"].includes(row.entry_type))
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  const profitToday = ledgerRows
    .filter((row) => ["sale_profit", "downline_commission", "recruitment_commission"].includes(row.entry_type) && row.created_at && isoDay(new Date(row.created_at)) === today)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  const profitYesterday = ledgerRows
    .filter((row) => ["sale_profit", "downline_commission", "recruitment_commission"].includes(row.entry_type) && row.created_at && isoDay(new Date(row.created_at)) === yesterday)
    .reduce((total, row) => total + Number(row.amount || 0), 0);
  const trend = (current, previous) => previous === 0
    ? (current > 0 ? "new" : "flat")
    : round2(((current - previous) / previous) * 100);
  return {
    todayOrders,
    todaySuccessfulOrders,
    todayPendingOrders,
    todayFailedOrders,
    ordersTrend: trend(todayOrders, yesterdayRows.length),
    salesVolume: round2(salesVolume),
    netProfit: round2(netProfit),
    pendingProfit: round2(pendingProfit),
    profitTrend: trend(profitToday, profitYesterday)
  };
}

module.exports = { buildBuckets, buildSeries, summarize, utcWeekStart, utcDayStart, isoDay };
