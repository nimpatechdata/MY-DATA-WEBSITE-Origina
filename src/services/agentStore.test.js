const assert = require("node:assert/strict");
const { test } = require("node:test");

const agentStore = require("./agentStore");

test("store addresses must be 3 to 40 lowercase letters, digits, or dashes", () => {
  assert.equal(agentStore.isValidSlug("kofi-data"), true);
  assert.equal(agentStore.isValidSlug("ab"), false);
  assert.equal(agentStore.isValidSlug("Kofi"), false);
  assert.equal(agentStore.isValidSlug("-kofi"), false);
  assert.equal(agentStore.isValidSlug("kofi-"), false);
  assert.equal(agentStore.isValidSlug("kofi data"), false);
});

test("reserved words cannot become store addresses", () => {
  for (const slug of ["admin", "api", "checkout", "agents"]) {
    assert.equal(agentStore.isValidSlug(slug), false, slug);
  }
});

test("store names become tidy slugs, with a fallback for empty names", () => {
  assert.equal(agentStore.slugBase("Kofi's Data Hub!"), "kofi-s-data-hub");
  assert.equal(agentStore.slugBase("  --  "), "store");
  assert.equal(agentStore.slugBase("A".repeat(80)).length <= 30, true);
});

test("WhatsApp numbers normalise to the 233 format and reject junk", () => {
  assert.equal(agentStore.normalizeWhatsapp("0241234567"), "233241234567");
  assert.equal(agentStore.normalizeWhatsapp("+233 24 123 4567"), "233241234567");
  assert.equal(agentStore.normalizeWhatsapp(""), null);
  assert.equal(agentStore.normalizeWhatsapp("12345"), undefined);
});

const active = { user_id: "agent-1", membership_status: "active", tier: 1, store_open: true };

test("a store opens only when every switch allows it", () => {
  assert.equal(agentStore.storeStatus({ profile: active, adminState: { agentStoresOpen: true, closedResellers: {} } }).open, true);
});

test("the admin master switch overrides the agent's own store switch", () => {
  const status = agentStore.storeStatus({ profile: active, adminState: { agentStoresOpen: false, closedResellers: {} } });
  assert.equal(status.open, false);
  assert.equal(status.reason, "network_closed");
});

test("an admin close on one store is reported as an admin close", () => {
  const status = agentStore.storeStatus({ profile: active, adminState: { agentStoresOpen: true, closedResellers: { "agent-1": true } } });
  assert.equal(status.reason, "admin_closed");
});

test("the owner's closed message reaches customers", () => {
  const profile = { ...active, store_open: false, store_closed_message: "Back on Monday" };
  const status = agentStore.storeStatus({ profile, adminState: { agentStoresOpen: true, closedResellers: {} } });
  assert.equal(status.open, false);
  assert.equal(status.reason, "owner_closed");
  assert.equal(status.message, "Back on Monday");
});

test("a Tier 2 store stops when its Tier 1 upline is suspended", () => {
  const profile = { ...active, tier: 2, referred_by: "upline" };
  const status = agentStore.storeStatus({ profile, adminState: { agentStoresOpen: true, closedResellers: {} }, uplineActive: false });
  assert.equal(status.reason, "upline_inactive");
});

test("suspended or unpaid accounts never show an open store", () => {
  const status = agentStore.storeStatus({ profile: { ...active, membership_status: "suspended" }, adminState: { agentStoresOpen: true, closedResellers: {} } });
  assert.equal(status.open, false);
  assert.equal(status.reason, "inactive");
});

test("the public store view never exposes balances, emails, or upline details", () => {
  const profile = {
    user_id: "agent-1",
    store_slug: "kofi-data",
    store_name: "Kofi Data",
    full_name: "Kofi Mensah",
    wallet_balance: 540,
    referred_by: "upline-secret",
    store_whatsapp: "233241234567",
    store_announcement: "Fast delivery",
    store_logo_url: null
  };
  const view = agentStore.publicStore(profile, { open: true, reason: null, message: "" }, "https://nimpatechdata.com/");
  const serialised = JSON.stringify(view);
  assert.equal(view.url, "https://nimpatechdata.com/store/kofi-data");
  assert.equal(serialised.includes("540"), false);
  assert.equal(serialised.includes("upline-secret"), false);
  assert.equal(view.name, "Kofi Data");
});
