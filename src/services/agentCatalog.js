const catalogService = require("./catalogService");
const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");

// Storefront tabs, in display order. Every product maps to exactly one group.
const GROUPS = [
  { id: "mtn", label: "MTN", deliveryNetwork: "mtn", networkName: "MTN" },
  { id: "telecel", label: "Telecel", deliveryNetwork: "telecel", networkName: "Telecel" },
  { id: "airteltigo", label: "AirtelTigo", deliveryNetwork: "airteltigo", networkName: "AirtelTigo" },
  { id: "mashup", label: "Mashup Bundles", deliveryNetwork: "mtn", networkName: "MTN Mashup" },
  { id: "instant", label: "890MB Always Instant", deliveryNetwork: "mtn", networkName: "MTN Always Instant" },
  { id: "checkers", label: "WAEC Result Checkers", deliveryNetwork: "checker", networkName: "Result checker" }
];
const GROUP_IDS = new Set(GROUPS.map((group) => group.id));
const RESULT_CHECKERS_KEY = "resultCheckers";

// "890MB" -> 0.89, "1.5GB" -> 1.5. Stored as GB so the provider and the database agree.
function sizeToGb(size) {
  const text = String(size || "").trim();
  const megabytes = text.match(/^(\d+(?:\.\d+)?)\s*MB$/i);
  if (megabytes) return Number((Number(megabytes[1]) / 1000).toFixed(3));
  const gigabytes = Number.parseFloat(text.replace(/\s*GB$/i, ""));
  return Number.isFinite(gigabytes) ? gigabytes : 0;
}

function groupFor(item, network) {
  if (item.alwaysInstant) return "instant";
  if (item.category === "mashup") return "mashup";
  return network;
}

function groupMeta(groupId) {
  return GROUPS.find((group) => group.id === groupId) || GROUPS[0];
}

function clampAmount(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(2)) : 0;
}

async function getResultCheckers() {
  const settings = await readSiteSettings();
  return sanitizeResultCheckers(settings[RESULT_CHECKERS_KEY]);
}

// Admin-managed checkers. cost = the reseller floor; resellers set their own price above it.
function sanitizeResultCheckers(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => ({
      id: String(item?.id || "").trim().slice(0, 64),
      name: String(item?.name || "").trim().slice(0, 80),
      costGhs: clampAmount(item?.costGhs),
      available: item?.available !== false
    }))
    .filter((item) => item.id && item.name && item.costGhs > 0);
}

async function saveResultCheckers(list) {
  const clean = sanitizeResultCheckers(list);
  await writeSiteSettingsKey(RESULT_CHECKERS_KEY, clean);
  return clean;
}

// Every product a sub-agent can sell, with the admin cost (basePrice) as the floor.
async function getAgentCatalog() {
  const bundles = await catalogService.getBundles();
  const items = Object.entries(bundles).flatMap(([network, list]) => list.map((item) => {
    const group = groupFor(item, network);
    const meta = groupMeta(group);
    return {
      bundleId: item.id,
      group,
      network: meta.deliveryNetwork,
      networkName: meta.networkName,
      size: item.size,
      sizeGb: sizeToGb(item.size),
      sizeLabel: item.size,
      basePrice: clampAmount(item.resellerMinPriceGhs ?? item.priceGhs),
      validity: item.validity || "Unlimited",
      badge: item.badge || null,
      available: item.available !== false,
      manualFulfilment: false
    };
  }));

  const checkers = await getResultCheckers();
  for (const checker of checkers) {
    items.push({
      bundleId: checker.id,
      group: "checkers",
      network: "checker",
      networkName: "Result checker",
      size: checker.name,
      sizeGb: 0,
      sizeLabel: checker.name,
      basePrice: checker.costGhs,
      validity: "Per checker",
      badge: "Manual",
      available: checker.available,
      manualFulfilment: true
    });
  }
  return items;
}

async function findBundle(bundleId) {
  const id = String(bundleId || "");
  return (await getAgentCatalog()).find((item) => item.bundleId === id) || null;
}

module.exports = {
  GROUPS,
  GROUP_IDS,
  sizeToGb,
  groupFor,
  sanitizeResultCheckers,
  saveResultCheckers,
  getResultCheckers,
  getAgentCatalog,
  findBundle
};
