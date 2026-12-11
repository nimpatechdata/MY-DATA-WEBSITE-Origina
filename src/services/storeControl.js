const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");

const KEY = "storeControl";

// Defaults: everything open. Stored in site settings so no schema change is needed.
function normalize(input = {}) {
  const closed = {};
  for (const [id, value] of Object.entries(input.closedResellers || {})) {
    if (value) closed[String(id).slice(0, 64)] = true;
  }
  return {
    mainOpen: input.mainOpen !== false,
    agentStoresOpen: input.agentStoresOpen !== false,
    closedResellers: closed
  };
}

async function getStoreState() {
  return normalize((await readSiteSettings())[KEY]);
}

async function saveStoreState(patch) {
  const current = await getStoreState();
  const next = normalize({ ...current, ...patch });
  await writeSiteSettingsKey(KEY, next);
  return next;
}

function storeClosedError(message) {
  const error = new Error(message);
  error.statusCode = 403;
  return error;
}

async function assertMainStoreOpen() {
  const state = await getStoreState();
  if (!state.mainOpen) {
    throw storeClosedError("The store is temporarily closed. You can still sign in and track your existing orders.");
  }
}

async function assertResellerStoreOpen(userId) {
  const state = await getStoreState();
  if (!state.agentStoresOpen) throw storeClosedError("Sub-agent stores are temporarily closed.");
  if (state.closedResellers[userId]) throw storeClosedError("This reseller store is temporarily closed.");
}

module.exports = { normalize, getStoreState, saveStoreState, assertMainStoreOpen, assertResellerStoreOpen };
