// Storefront rules shared by the dashboard, the public store page, and the checkout API.
const crypto = require("crypto");
const { normalizeGhanaNumber } = require("../utils/phone");

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const RESERVED_SLUGS = new Set([
  "admin", "api", "store", "stores", "agent", "agents", "dashboard", "account", "accounts", "login",
  "signin", "signup", "register", "checkout", "track", "support", "help", "blog", "www", "mail", "static"
]);
const STORE_NAME_MAX = 60;
const ANNOUNCEMENT_MAX = 240;
const CLOSED_MESSAGE_MAX = 160;
const CUSTOM_BIO_MAX = 400;

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

function slugBase(name) {
  const base = String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : "store";
}

function isValidSlug(slug) {
  return SLUG_PATTERN.test(String(slug || "")) && !RESERVED_SLUGS.has(slug);
}

// Returns a free slug for a store name. Tries the plain name first, then adds a short suffix.
async function reserveStoreSlug(admin, storeName, ownerId) {
  const base = slugBase(storeName);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base.slice(0, 30 - 5).replace(/-+$/g, "")}-${crypto.randomBytes(2).toString("hex")}`;
    if (!isValidSlug(candidate)) continue;
    const { data, error } = await admin.from("agent_profiles")
      .select("user_id")
      .eq("store_slug", candidate)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.user_id === ownerId) return candidate;
  }
  throw new Error("Could not reserve a store address. Try a different store name.");
}

// Ghana WhatsApp numbers: accepts 0XXXXXXXXX or 233XXXXXXXXX and returns 233XXXXXXXXX.
function normalizeWhatsapp(input) {
  const value = String(input ?? "").trim();
  if (!value) return null;
  const digits = normalizeGhanaNumber(value);
  if (/^0\d{9}$/.test(digits)) return `233${digits.slice(1)}`;
  if (/^233\d{9}$/.test(String(value).replace(/\D/g, ""))) return String(value).replace(/\D/g, "");
  return undefined;
}

function normalizeWhatsappGroupUrl(input) {
  const value = String(input ?? "").trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["chat.whatsapp.com", "www.whatsapp.com"].includes(url.hostname.toLowerCase())) return undefined;
    return url.toString();
  } catch (_error) {
    return undefined;
  }
}

// Store-open decision. The admin switches win over the agent's own switch.
// Order: account status, network master switch, admin per-store switch, owner switch, upline status.
function storeStatus({ profile, adminState, uplineActive = true }) {
  if (profile.membership_status !== "active") {
    return { open: false, reason: "inactive", message: "This store is not available right now." };
  }
  if (adminState && adminState.agentStoresOpen === false) {
    return { open: false, reason: "network_closed", message: "Sub-agent stores are temporarily closed." };
  }
  if (adminState?.closedResellers?.[profile.user_id]) {
    return { open: false, reason: "admin_closed", message: "This store is temporarily closed." };
  }
  if (profile.store_open === false) {
    return {
      open: false,
      reason: "owner_closed",
      message: profile.store_closed_message || "This store is closed right now. Please check back soon."
    };
  }
  if (profile.tier === 2 && !uplineActive) {
    return { open: false, reason: "upline_inactive", message: "This store is temporarily unavailable." };
  }
  return { open: true, reason: null, message: "" };
}

function storeUrl(siteUrl, slug) {
  return `${String(siteUrl).replace(/\/$/, "")}/store/${encodeURIComponent(slug)}`;
}

// Public view of a store. Never includes customer data, emails, balances, or the upline's identity.
function publicStore(profile, status, siteUrl) {
  return {
    slug: profile.store_slug,
    name: profile.store_name || profile.full_name,
    logoUrl: profile.store_logo_url || null,
    whatsapp: profile.store_whatsapp || null,
    announcement: profile.store_announcement || "",
    customBio: profile.custom_bio || "",
    whatsappGroupUrl: profile.tier === 1 ? profile.whatsapp_group_url || null : null,
    tier: Number(profile.tier) || 1,
    recruitFeeGhs: profile.tier === 1 ? Number(profile.recruit_fee_ghs || 0) : 0,
    open: status.open,
    statusReason: status.reason,
    closedMessage: status.open ? "" : status.message,
    url: storeUrl(siteUrl, profile.store_slug)
  };
}

module.exports = {
  STORE_NAME_MAX,
  ANNOUNCEMENT_MAX,
  CLOSED_MESSAGE_MAX,
  CUSTOM_BIO_MAX,
  RESERVED_SLUGS,
  cleanText,
  slugBase,
  isValidSlug,
  reserveStoreSlug,
  normalizeWhatsapp,
  normalizeWhatsappGroupUrl,
  storeStatus,
  storeUrl,
  publicStore
};
