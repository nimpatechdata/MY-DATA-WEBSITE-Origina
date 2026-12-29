const assert = require("node:assert/strict");
const { test } = require("node:test");

const agentSession = require("./agentSession");
const supabase = require("./supabaseClient");

function fakeResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

test("a Tier 2 sub-agent is refused by the tier 1 guard and the handler never runs", () => {
  let reached = false;
  const req = { agent: { profile: { tier: 2, membership_status: "active" } } };
  const res = fakeResponse();
  agentSession.requireTier1(req, res, () => { reached = true; });
  assert.equal(reached, false);
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /Tier 2 sub-agents cannot recruit/);
});

test("a Tier 1 sub-agent passes the tier 1 guard", () => {
  let reached = false;
  agentSession.requireTier1({ agent: { profile: { tier: 1 } } }, fakeResponse(), () => { reached = true; });
  assert.equal(reached, true);
});

test("the tier guard refuses requests that were never authenticated", () => {
  const res = fakeResponse();
  agentSession.requireTier1({}, res, () => assert.fail("should not run"));
  assert.equal(res.statusCode, 403);
});

test("requests without a bearer token are refused before any database call", async () => {
  const originalClient = supabase.getAdminClient;
  supabase.getAdminClient = () => { throw new Error("database must not be touched"); };
  try {
    const res = fakeResponse();
    const req = { get: () => "" };
    await agentSession.requireActiveAgent(req, res, () => assert.fail("should not run"));
    assert.equal(res.statusCode, 401);
  } finally {
    supabase.getAdminClient = originalClient;
  }
});

test("suspended and unpaid accounts are blocked by the active check", () => {
  assert.throws(() => agentSession.assertActive({ membership_status: "suspended" }), (error) => error.statusCode === 403 && /suspended/.test(error.message));
  assert.throws(() => agentSession.assertActive({ membership_status: "pending" }), (error) => error.statusCode === 403);
  assert.doesNotThrow(() => agentSession.assertActive({ membership_status: "active" }));
});
