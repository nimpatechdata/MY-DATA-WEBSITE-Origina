const crypto = require("crypto");
const supabase = require("./supabaseClient");
const { parseImageDataUrl } = require("./imageUpload");
const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");

const CONFIG_KEY = "banners";
const BUCKET = process.env.BANNER_STORAGE_BUCKET || "storefront-banners";
const MAX_BANNERS = 20;
// Vercel caps request bodies near 4.5 MB, so the browser compresses uploads to fit under this limit.
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function cleanText(value, max) {
  return String(value ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

// Only http(s) links and same-site paths are allowed, so banners cannot inject javascript: URLs.
function cleanLink(value) {
  const link = cleanText(value, 400);
  if (!link) return "";
  if (link.startsWith("/") && !link.startsWith("//")) return link;
  try {
    const url = new URL(link);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function cleanDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanImageUrl(value) {
  const url = cleanText(value, 400);
  if (!url) return "";
  return /^https:\/\//.test(url) ? url : "";
}

function normalizeBanner(input, existing = null) {
  const id = existing?.id || cleanText(input?.id, 64) || crypto.randomUUID();
  const banner = {
    id,
    title: cleanText(input?.title, 120),
    caption: cleanText(input?.caption, 240),
    promoLabel: cleanText(input?.promoLabel, 60),
    imageUrl: cleanImageUrl(input?.imageUrl) || existing?.imageUrl || "",
    linkUrl: cleanLink(input?.linkUrl),
    enabled: input?.enabled !== false,
    heightPx: Math.min(900, Math.max(40, Math.round(Number(input?.heightPx) || 64))),
    startsAt: cleanDate(input?.startsAt),
    endsAt: cleanDate(input?.endsAt),
    sortOrder: Number.isFinite(Number(input?.sortOrder)) ? Math.floor(Number(input.sortOrder)) : 0,
    updatedAt: new Date().toISOString()
  };
  if (!banner.title && !banner.caption && !banner.imageUrl) {
    throw httpError("A banner needs a title, a caption, or an image.", 400);
  }
  if (banner.startsAt && banner.endsAt && banner.endsAt <= banner.startsAt) {
    throw httpError("The banner end time must be after its start time.", 400);
  }
  return banner;
}

function isLive(banner, now = new Date()) {
  if (!banner.enabled) return false;
  if (banner.startsAt && new Date(banner.startsAt) > now) return false;
  if (banner.endsAt && new Date(banner.endsAt) <= now) return false;
  return true;
}

function sortBanners(banners) {
  return [...banners].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

async function listBanners() {
  const settings = await readSiteSettings();
  return sortBanners(Array.isArray(settings[CONFIG_KEY]) ? settings[CONFIG_KEY] : []);
}

async function listLiveBanners() {
  return (await listBanners()).filter((banner) => isLive(banner));
}

async function saveBanner(input) {
  const banners = await listBanners();
  const existing = input?.id ? banners.find((item) => item.id === String(input.id)) : null;
  if (!existing && banners.length >= MAX_BANNERS) throw httpError(`You can keep up to ${MAX_BANNERS} banners.`, 400);
  if (!existing && !input?.imageUrl && !input?.title && !input?.caption) {
    throw httpError("A banner needs a title, a caption, or an image.", 400);
  }
  const banner = normalizeBanner(input, existing);
  const next = existing
    ? banners.map((item) => (item.id === banner.id ? banner : item))
    : [...banners, { ...banner, sortOrder: banners.length ? Math.max(...banners.map((b) => b.sortOrder)) + 1 : 0 }];
  await writeSiteSettingsKey(CONFIG_KEY, sortBanners(next));
  return banner;
}

async function deleteBanner(id) {
  const banners = await listBanners();
  const next = banners.filter((item) => item.id !== id);
  if (next.length === banners.length) throw httpError("Banner not found.", 404);
  await writeSiteSettingsKey(CONFIG_KEY, next);
  return { deleted: true };
}

async function reorderBanners(ids) {
  const banners = await listBanners();
  const order = new Map((Array.isArray(ids) ? ids : []).map((id, index) => [String(id), index]));
  const next = banners.map((banner) => ({
    ...banner,
    sortOrder: order.has(banner.id) ? order.get(banner.id) : banners.length + banner.sortOrder
  }));
  await writeSiteSettingsKey(CONFIG_KEY, sortBanners(next));
  return sortBanners(next);
}

// Accepts a data URL, checks size and real image signature, then stores it in Supabase Storage.
async function uploadBannerImage(dataUrl) {
  const { buffer, contentType, ext } = parseImageDataUrl(dataUrl, {
    maxBytes: MAX_IMAGE_BYTES,
    unsupportedMessage: "Upload a photo (JPEG, PNG, WebP, GIF, HEIC, or AVIF).",
    tooLargeMessage: "Banner images must be 3 MB or smaller after compression.",
    invalidMessage: "That file is not a valid image."
  });

  const path = `banners/${crypto.randomUUID()}.${ext}`;
  const storage = supabase.getAdminClient().storage.from(BUCKET);
  const { error } = await storage.upload(path, buffer, { contentType, cacheControl: "31536000", upsert: false });
  if (error) throw httpError("Could not store the banner image. Check the storefront-banners storage bucket.", 503);
  return storage.getPublicUrl(path).data.publicUrl;
}

module.exports = {
  MAX_BANNERS,
  normalizeBanner,
  isLive,
  sortBanners,
  listBanners,
  listLiveBanners,
  saveBanner,
  deleteBanner,
  reorderBanners,
  uploadBannerImage,
  cleanLink
};
