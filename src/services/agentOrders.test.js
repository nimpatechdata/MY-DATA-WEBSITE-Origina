const assert = require("node:assert/strict");
const { test } = require("node:test");

const agentOrders = require("./agentOrders");

test("a Tier 1 direct sale keeps the whole margin and pays no upline commission", () => {
  const split = agentOrders.splitSale({ salePrice: 10, baseCost: 7, adminCost: 7, tier: 1 });
  assert.deepEqual(split, { profit: 3, uplineCommission: 0 });
});

test("a Tier 2 sale pays the seller sale minus wholesale, and the Tier 1 upline wholesale minus admin cost", () => {
  const split = agentOrders.splitSale({ salePrice: 12, baseCost: 9, adminCost: 7, tier: 2 });
  assert.deepEqual(split, { profit: 3, uplineCommission: 2 });
});

test("a sale below the base cost is refused with a clear message", () => {
  assert.throws(
    () => agentOrders.splitSale({ salePrice: 8, baseCost: 9, adminCost: 7, tier: 2 }),
    (error) => error.statusCode === 400 && /cannot be below the GHS 9\.00/.test(error.message)
  );
});

test("a sale exactly at cost is allowed and earns nothing", () => {
  const split = agentOrders.splitSale({ salePrice: 9, baseCost: 9, adminCost: 7, tier: 2 });
  assert.deepEqual(split, { profit: 0, uplineCommission: 2 });
});

test("Tier 2 cost falls back to the admin cost when no wholesale price is set", () => {
  assert.equal(agentOrders.baseCostFromWholesale(7, null), 7);
  assert.equal(agentOrders.baseCostFromWholesale(7, undefined), 7);
});

test("a wholesale price below the admin cost cannot push the upline into a loss", () => {
  assert.equal(agentOrders.baseCostFromWholesale(7, 5), 7);
  assert.equal(agentOrders.baseCostFromWholesale(7, 8.5), 8.5);
});

test("money values are rounded to pesewas, avoiding float drift", () => {
  const split = agentOrders.splitSale({ salePrice: 4.9, baseCost: 4.3, adminCost: 4.1, tier: 2 });
  assert.equal(split.profit, 0.6);
  assert.equal(split.uplineCommission, 0.2);
});

test("MTN numbers are accepted for MTN products and rejected for other networks", () => {
  const mtn = { network: "mtn", networkName: "MTN" };
  assert.equal(agentOrders.validateRecipient(mtn, "0241234567"), "0241234567");
  assert.throws(() => agentOrders.validateRecipient(mtn, "0201234567"), /does not look like a MTN line/);
});

test("mashup and always-instant products deliver to MTN numbers", () => {
  const mashup = { network: "mtn", networkName: "MTN Mashup" };
  assert.equal(agentOrders.validateRecipient(mashup, "0551234567"), "0551234567");
  assert.throws(() => agentOrders.validateRecipient(mashup, "0271234567"), /does not look like a MTN line/);
});

test("result checkers accept any valid Ghana mobile number", () => {
  const checker = { network: "checker", networkName: "Result checker" };
  assert.equal(agentOrders.validateRecipient(checker, "0271234567"), "0271234567");
  assert.throws(() => agentOrders.validateRecipient(checker, "12345"), /valid Ghana mobile number/);
});

test("every sale amount ends in a positive base cost", () => {
  assert.throws(() => agentOrders.splitSale({ salePrice: 5, baseCost: 0, adminCost: 0, tier: 1 }), /positive/);
});
