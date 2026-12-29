const assert = require("node:assert/strict");
const { test } = require("node:test");

const api = require("./api");
const adminController = require("../controllers/adminController");

test("does not expose a global order listing endpoint", () => {
  const exposesGlobalOrders = api.stack.some((layer) =>
    layer.route?.path === "/admin/orders" || layer.route?.path === "/orders"
  );
  assert.equal(exposesGlobalOrders, false);
});

test("protects complimentary reseller access with admin authentication", () => {
  const route = api.stack.find((layer) => layer.route?.path === "/admin/reseller-access")?.route;
  assert.ok(route);
  assert.equal(route.stack[0].handle, adminController.requireAdmin);
});
const agentSession = require("../services/agentSession");

function routeFor(method, path) {
  return api.stack.find((layer) => layer.route?.path === path && layer.route.methods[method])?.route;
}

test("every downline and wholesale route is locked to Tier 1 sub-agents", () => {
  const tier1Routes = [
    ["get", "/agents/downlines"],
    ["post", "/agents/downlines"],
    ["put", "/agents/downlines/:userId/status"],
    ["get", "/agents/wholesale"],
    ["put", "/agents/wholesale"]
  ];
  for (const [method, path] of tier1Routes) {
    const route = routeFor(method, path);
    assert.ok(route, `${method} ${path} exists`);
    const handlers = route.stack.map((layer) => layer.handle);
    assert.ok(handlers.includes(agentSession.requireTier1), `${method} ${path} carries requireTier1`);
    assert.ok(handlers.indexOf(agentSession.requireTier1) > handlers.indexOf(agentSession.requireActiveAgent), `${method} ${path} checks membership before tier`);
  }
});

test("signed-in sub-agent routes require an active account", () => {
  for (const [method, path] of [["get", "/agents/dashboard"], ["put", "/agents/prices"], ["post", "/agents/withdrawals"], ["put", "/agents/store"]]) {
    const route = routeFor(method, path);
    assert.ok(route, `${method} ${path} exists`);
    assert.equal(route.stack[0].handle, agentSession.requireActiveAgent, `${method} ${path} requires an active agent`);
  }
});

test("public storefront endpoints are mounted under /stores/:slug", () => {
  assert.ok(routeFor("get", "/stores/:slug"));
  assert.ok(routeFor("post", "/stores/:slug/checkout"));
  assert.ok(routeFor("post", "/stores/:slug/orders/confirm"));
  assert.ok(routeFor("post", "/stores/:slug/track"));
});

test("admin network controls sit behind admin authentication", () => {
  for (const [method, path] of [
    ["get", "/admin/withdrawals"],
    ["put", "/admin/withdrawals/:id"],
    ["put", "/admin/resellers/:userId/status"],
    ["post", "/admin/agent-orders/:id/mark-delivered"],
    ["put", "/admin/result-checkers"]
  ]) {
    const route = routeFor(method, path);
    assert.ok(route, `${method} ${path} exists`);
    assert.equal(route.stack[0].handle, adminController.requireAdmin, `${method} ${path} requires admin`);
  }
});
