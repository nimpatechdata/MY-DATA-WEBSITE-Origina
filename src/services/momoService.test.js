const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

process.env.PAYSTACK_SECRET_KEY = "sk_test_momo_unit_only";
const paymentService = require("./paymentService");
const momoService = require("./momoService");

const originalIsConfigured = paymentService.isConfigured;
afterEach(() => {
  paymentService.isConfigured = originalIsConfigured;
  momoService.resetProviderCache();
});

const PROVIDERS = [
  { name: "MTN Mobile Money", code: "MTN" },
  { name: "Telecel Cash", code: "VOD" },
  { name: "AirtelTigo Money", code: "ATL" }
];

function fakePaystack({ accountName = "  KOFI   MENSAH ", providers = PROVIDERS, resolveOk = true } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes("/bank?")) return { ok: true, json: async () => ({ status: true, data: providers }) };
    return {
      ok: resolveOk,
      json: async () => (accountName === null ? { status: true, data: { account_name: null } } : { status: true, data: { account_name: accountName } })
    };
  };
  return { fetchImpl, calls };
}

test("returns the verified name, tidied, for the matching MoMo provider", async () => {
  const { fetchImpl, calls } = fakePaystack();
  const result = await momoService.resolveMomoAccount({ network: "mtn", phone: "0241234567" }, { fetchImpl });
  assert.deepEqual(result, { verified: true, accountName: "KOFI MENSAH", providerName: "MTN Mobile Money" });
  assert.match(calls[1], /bank\/resolve\?account_number=0241234567&bank_code=MTN$/);
});

test("Telecel Cash is matched through its Vodafone-coded provider entry", async () => {
  const { fetchImpl, calls } = fakePaystack({ accountName: "AMA BOATENG" });
  const result = await momoService.resolveMomoAccount({ network: "telecel", phone: "0201234567" }, { fetchImpl });
  assert.equal(result.verified, true);
  assert.match(calls[1], /bank_code=VOD$/);
});

test("fails closed when Paystack returns no name", async () => {
  const { fetchImpl } = fakePaystack({ accountName: null });
  const result = await momoService.resolveMomoAccount({ network: "mtn", phone: "0241234567" }, { fetchImpl });
  assert.equal(result.verified, false);
  assert.equal(result.accountName, null);
});

test("fails closed when Paystack rejects the lookup", async () => {
  const { fetchImpl } = fakePaystack({ resolveOk: false });
  const result = await momoService.resolveMomoAccount({ network: "mtn", phone: "0241234567" }, { fetchImpl });
  assert.equal(result.verified, false);
});

test("refuses to verify when Paystack is not configured", async () => {
  paymentService.isConfigured = () => false;
  await assert.rejects(
    momoService.resolveMomoAccount({ network: "mtn", phone: "0241234567" }, { fetchImpl: fakePaystack().fetchImpl }),
    (error) => error.statusCode === 503
  );
});

test("unknown networks are refused before any network call", async () => {
  const { fetchImpl, calls } = fakePaystack();
  await assert.rejects(
    momoService.resolveMomoAccount({ network: "glo", phone: "0241234567" }, { fetchImpl }),
    (error) => error.statusCode === 400
  );
  assert.equal(calls.length, 0);
});

test("reports unavailable when the provider list has no match for the network", async () => {
  const { fetchImpl } = fakePaystack({ providers: [{ name: "GCB", code: "GCB" }] });
  await assert.rejects(
    momoService.resolveMomoAccount({ network: "airteltigo", phone: "0271234567" }, { fetchImpl }),
    (error) => error.statusCode === 503
  );
});
