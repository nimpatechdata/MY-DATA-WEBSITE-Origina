const assert = require("node:assert/strict");
const { test } = require("node:test");

const agentMetrics = require("./agentMetrics");

const NOW = new Date("2026-12-12T15:00:00Z"); // a Saturday

test("daily buckets cover the last 14 UTC days, oldest first, ending today", () => {
  const buckets = agentMetrics.buildBuckets(NOW, "daily");
  assert.equal(buckets.length, 14);
  assert.equal(buckets[13].key, "2026-12-12");
  assert.equal(buckets[0].key, "2026-11-29");
});

test("weekly buckets start on Monday and end on the current week", () => {
  const buckets = agentMetrics.buildBuckets(NOW, "weekly");
  assert.equal(buckets.length, 8);
  assert.equal(buckets[7].key, "2026-12-07");
  assert.equal(new Date(buckets[7].key).getUTCDay(), 1);
});

test("the chart adds delivered profit and sales, and ignores pending orders for profit", () => {
  const series = agentMetrics.buildSeries({
    now: NOW,
    period: "daily",
    storeOrders: [
      { status: "delivered", sale_price: 10, profit_amount: 3, created_at: "2026-12-12T09:00:00Z" },
      { status: "paid_awaiting_delivery", sale_price: 20, profit_amount: 5, created_at: "2026-12-12T10:00:00Z" },
      { status: "awaiting_payment", sale_price: 99, profit_amount: 40, created_at: "2026-12-12T11:00:00Z" }
    ],
    uplineOrders: [
      { status: "delivered", upline_commission: 2, created_at: "2026-12-12T08:00:00Z" },
      { status: "paid_awaiting_delivery", upline_commission: 7, created_at: "2026-12-12T08:00:00Z" }
    ]
  });
  const today = series.points[13];
  assert.equal(today.date, "2026-12-12");
  assert.equal(today.sales, 30, "unpaid orders are not sales");
  assert.equal(today.profit, 5, "delivered profit plus delivered upline commission");
  assert.equal(today.orders, 2);
});

test("orders outside the chart window are ignored", () => {
  const series = agentMetrics.buildSeries({
    now: NOW,
    period: "daily",
    storeOrders: [{ status: "delivered", sale_price: 50, profit_amount: 9, created_at: "2025-01-01T00:00:00Z" }]
  });
  assert.equal(series.points.reduce((total, point) => total + point.sales, 0), 0);
});

test("headline metrics count today's paid orders and both profit streams", () => {
  const summary = agentMetrics.summarize({
    now: NOW,
    storeOrders: [
      { status: "delivered", sale_price: 10, profit_amount: 3, created_at: "2026-12-12T01:00:00Z" },
      { status: "delivery_review", sale_price: 30, profit_amount: 6, created_at: "2026-12-11T20:00:00Z" },
      { status: "payment_failed", sale_price: 50, profit_amount: 9, created_at: "2026-12-12T02:00:00Z" }
    ],
    ledgerRows: [
      { entry_type: "sale_profit", amount: 3 },
      { entry_type: "downline_commission", amount: 2.5 },
      { entry_type: "recruit_fee", amount: 30 },
      { entry_type: "withdrawal", amount: -20 }
    ]
  });
  assert.equal(summary.todayOrders, 1);
  assert.equal(summary.salesVolume, 40);
  assert.equal(summary.netProfit, 5.5, "recruit fees and withdrawals are not profit");
  assert.equal(summary.pendingProfit, 6);
});
