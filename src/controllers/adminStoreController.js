const supabase = require("../services/supabaseClient");
const storeControl = require("../services/storeControl");
const catalogService = require("../services/catalogService");
const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");
const { normalizeGhanaNumber, isValidGhanaMobile } = require("../utils/phone");

function errorResponse(res, error, fallback) {
  const statusCode = Number(error?.statusCode || 500);
  if (statusCode >= 500) console.error(fallback, error?.message || error);
  return res.status(statusCode >= 500 ? 503 : statusCode).json({
    error: statusCode >= 500 ? fallback : error.message
  });
}

// ---- Store open / closed ----------------------------------------------------
async function getStoreControl(_req, res) {
  try {
    return res.json(await storeControl.getStoreState());
  } catch (error) {
    return errorResponse(res, error, "Could not load store status.");
  }
}

async function saveStoreControl(req, res) {
  try {
    const patch = {};
    if (req.body?.mainOpen !== undefined) patch.mainOpen = Boolean(req.body.mainOpen);
    if (req.body?.agentStoresOpen !== undefined) patch.agentStoresOpen = Boolean(req.body.agentStoresOpen);
    return res.json(await storeControl.saveStoreState(patch));
  } catch (error) {
    return errorResponse(res, error, "Could not save store status.");
  }
}

// Public read used by the storefront to show the "temporarily closed" notice.
async function publicStoreStatus(_req, res) {
  try {
    const state = await storeControl.getStoreState();
    return res.json({ mainOpen: state.mainOpen, agentStoresOpen: state.agentStoresOpen });
  } catch (error) {
    console.error("Store status failed:", error.message);
    return res.json({ mainOpen: true, agentStoresOpen: true });
  }
}

// ---- Package availability ---------------------------------------------------
async function listCustomMashups(_req, res) {
  try {
    const settings = await readSiteSettings();
    return res.json({ mashups: Array.isArray(settings.customMashups) ? settings.customMashups : [] });
  } catch (error) {
    return errorResponse(res, error, "Could not load custom Mashup packages.");
  }
}

async function saveCustomMashup(req, res) {
  try {
    const size = String(req.body?.size || "").trim().slice(0, 20);
    const priceGhs = Number(req.body?.priceGhs);
    if (!size) return res.status(400).json({ error: "Enter the Mashup package size." });
    if (!Number.isFinite(priceGhs) || priceGhs <= 0) return res.status(400).json({ error: "Enter a valid positive Mashup price." });
    const settings = await readSiteSettings();
    const mashups = Array.isArray(settings.customMashups) ? settings.customMashups : [];
    const id = String(req.body?.id || `mtn-mashup-${size.toLowerCase().replace(/[^a-z0-9]+/g,"-")}`).slice(0,64);
    const existing = mashups.find((item) => item.id === id);
    const next = existing
      ? mashups.map((item) => item.id === id ? { ...item, size, priceGhs } : item)
      : [...mashups, { id, size, priceGhs }];
    await writeSiteSettingsKey("customMashups", next);
    const saved = next.find((item) => item.id === id);
    return res.status(existing ? 200 : 201).json({ mashup: saved });
  } catch (error) {
    return errorResponse(res, error, "Could not save the Mashup package.");
  }
}

async function deleteCustomMashup(req, res) {
  try {
    const id = String(req.params.id || "");
    const settings = await readSiteSettings();
    const mashups = Array.isArray(settings.customMashups) ? settings.customMashups : [];
    await writeSiteSettingsKey("customMashups", mashups.filter((item) => item.id !== id));
    return res.json({ deleted: true, id });
  } catch (error) {
    return errorResponse(res, error, "Could not delete the Mashup package.");
  }
}

async function setBundleAvailability(req, res) {
  try {
    const id = String(req.params.id || "");
    const all = await catalogService.getBundles();
    const exists = Object.values(all).some((items) => items.some((item) => item.id === id));
    if (!exists) return res.status(404).json({ error: "Package not found." });
    const current = (await readSiteSettings()).bundleAvailability || {};
    const next = { ...current, [id]: Boolean(req.body?.available) };
    await writeSiteSettingsKey("bundleAvailability", next);
    return res.json({ id, available: next[id] });
  } catch (error) {
    return errorResponse(res, error, "Could not update package availability.");
  }
}

// ---- Resellers --------------------------------------------------------------
async function listResellers(_req, res) {
  try {
    const admin = supabase.getAdminClient();
    const [profilesResult, usersResult, state] = await Promise.all([
      admin.from("agent_profiles")
        .select("user_id, full_name, phone, membership_status, membership_source, created_at, tier, referred_by, store_slug, store_name, wallet_balance")
        .order("created_at", { ascending: false })
        .limit(500),
      admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      storeControl.getStoreState()
    ]);
    if (profilesResult.error) throw profilesResult.error;
    if (usersResult.error) throw usersResult.error;
    const profiles = profilesResult.data || [];
    const emails = new Map((usersResult.data?.users || []).map((user) => [user.id, user.email]));
    const names = new Map(profiles.map((profile) => [profile.user_id, profile.full_name]));
    const downlines = new Map();
    for (const profile of profiles) {
      if (profile.referred_by) downlines.set(profile.referred_by, (downlines.get(profile.referred_by) || 0) + 1);
    }
    return res.json({
      agentStoresOpen: state.agentStoresOpen,
      resellers: profiles.map((profile) => ({
        userId: profile.user_id,
        fullName: profile.full_name,
        phone: profile.phone,
        email: emails.get(profile.user_id) || null,
        status: profile.membership_status,
        source: profile.membership_source,
        tier: profile.tier || 1,
        uplineName: profile.referred_by ? (names.get(profile.referred_by) || "Upline") : null,
        downlineCount: downlines.get(profile.user_id) || 0,
        storeSlug: profile.store_slug || null,
        storeName: profile.store_name || null,
        walletBalance: Number(profile.wallet_balance || 0),
        storeOpen: !state.closedResellers[profile.user_id]
      }))
    });
  } catch (error) {
    return errorResponse(res, error, "Could not load resellers.");
  }
}

async function setResellerStore(req, res) {
  try {
    const userId = String(req.params.userId || "");
    const state = await storeControl.getStoreState();
    const closed = { ...state.closedResellers };
    if (req.body?.open === false) closed[userId] = true;
    else delete closed[userId];
    const next = await storeControl.saveStoreState({ closedResellers: closed });
    return res.json({ userId, storeOpen: !next.closedResellers[userId] });
  } catch (error) {
    return errorResponse(res, error, "Could not update that reseller store.");
  }
}

// Creates a confirmed reseller with no GHS 50 membership fee. It refuses emails that
// already have an account, so it can never overwrite someone else's password.
async function createFreeReseller(req, res) {
  try {
    const fullName = String(req.body?.fullName || "").trim().slice(0, 90);
    const email = String(req.body?.email || "").trim().toLowerCase();
    const phone = normalizeGhanaNumber(req.body?.phone);
    const password = String(req.body?.password || "");
    if (fullName.length < 2) return res.status(400).json({ error: "Enter the reseller's full name." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (!isValidGhanaMobile(phone)) return res.status(400).json({ error: "Enter a valid Ghana mobile number." });
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });

    const admin = supabase.getAdminClient();
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, phone, account_type: "reseller" }
    });
    if (createError) {
      const duplicate = /already|registered|exists/i.test(createError.message || "");
      return res.status(duplicate ? 409 : 400).json({
        error: duplicate ? "An account already exists for this email." : createError.message
      });
    }

    const { error: profileError } = await admin.from("agent_profiles").insert({
      user_id: created.user.id,
      full_name: fullName,
      phone,
      membership_status: "active",
      membership_source: "admin_grant",
      membership_granted_by: req.admin?.email || null,
      membership_granted_at: new Date().toISOString()
    });
    if (profileError) {
      // Roll back the auth user so a retry starts clean.
      await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
      throw profileError;
    }
    return res.status(201).json({ userId: created.user.id, email, status: "active", feePaid: false, loginUrl: "/agents.html" });
  } catch (error) {
    return errorResponse(res, error, "Could not create the reseller account.");
  }
}

module.exports = {
  getStoreControl,
  saveStoreControl,
  publicStoreStatus,
  setBundleAvailability,
  listCustomMashups,
  saveCustomMashup,
  deleteCustomMashup,
  listResellers,
  setResellerStore,
  createFreeReseller
};
