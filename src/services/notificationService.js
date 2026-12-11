const crypto = require("crypto");
const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");

const CONFIG_KEY = "notifications";
const MAX_NOTIFICATIONS = 20;
const LEVELS = new Set(["info", "success", "warning", "urgent"]);
const AUDIENCES = new Set(["all", "customers", "resellers"]);

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

function normalizeNotification(input, existing = null) {
  const title = cleanText(input?.title, 120);
  const message = cleanText(input?.message, 400);
  if (!title) throw httpError("Give the announcement a title.", 400);
  const level = LEVELS.has(input?.level) ? input.level : "info";
  const audience = AUDIENCES.has(input?.audience) ? input.audience : "all";
  const now = new Date().toISOString();
  return {
    id: existing?.id || crypto.randomUUID(),
    title,
    message,
    level,
    audience,
    active: input?.active !== false,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
}

async function listNotifications() {
  const settings = await readSiteSettings();
  const items = Array.isArray(settings?.site_settings?.[CONFIG_KEY]) ? settings.site_settings[CONFIG_KEY] : [];
  return items.slice(0, MAX_NOTIFICATIONS);
}

// Public feed: only active items. The client filters by audience (customers / resellers / everyone).
async function listActiveNotifications() {
  return (await listNotifications()).filter((item) => item.active);
}

async function saveNotification(input) {
  const items = await listNotifications();
  const existing = input?.id ? items.find((item) => item.id === String(input.id)) : null;
  if (!existing && items.length >= MAX_NOTIFICATIONS) throw httpError(`You can keep up to ${MAX_NOTIFICATIONS} announcements.`, 400);
  const saved = normalizeNotification(input, existing);
  const next = existing
    ? items.map((item) => (item.id === saved.id ? saved : item))
    : [saved, ...items];
  await writeSiteSettingsKey(CONFIG_KEY, next);
  return saved;
}

async function deleteNotification(id) {
  const items = await listNotifications();
  const next = items.filter((item) => item.id !== String(id));
  if (next.length === items.length) throw httpError("That announcement was not found.", 404);
  await writeSiteSettingsKey(CONFIG_KEY, next);
  return next;
}

module.exports = {
  MAX_NOTIFICATIONS,
  normalizeNotification,
  listNotifications,
  listActiveNotifications,
  saveNotification,
  deleteNotification
};
