// Sub-agent session checks. Every agent route goes through these, so the tier lock lives in one place.
const supabase = require("./supabaseClient");

const PROFILE_COLUMNS = [
  "user_id", "full_name", "phone", "membership_status", "membership_source", "wallet_balance", "created_at",
  "referred_by", "tier", "store_slug", "store_name", "store_logo_url", "store_whatsapp",
  "store_announcement", "store_closed_message", "store_open", "recruit_fee_ghs", "custom_bio", "whatsapp_group_url"
].join(", ");

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function portalSetupError(message) {
  const error = httpError(message, 503);
  error.safeResponse = true;
  return error;
}

function bearerToken(req) {
  const authorization = req.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

// Resolves the signed-in user and their profile. Does not check membership status.
async function getAgentIdentity(req) {
  const token = bearerToken(req);
  if (!token) throw httpError("Sign in to your sub-agent account.", 401);
  if (!supabase.isAdminConfigured()) {
    throw portalSetupError("Reseller account verification is temporarily unavailable. Please contact support.");
  }
  const admin = supabase.getAdminClient();
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) throw httpError("Your session expired. Please sign in again.", 401);
  const { data: profile, error: profileError } = await admin
    .from("agent_profiles")
    .select(PROFILE_COLUMNS)
    .eq("user_id", authData.user.id)
    .maybeSingle();
  if (profileError) {
    const message = String(profileError.message || "").toLowerCase();
    const schemaMissing = ["42703", "42p01", "pgrst204"].includes(String(profileError.code || "").toLowerCase()) ||
      message.includes("schema cache") || message.includes("does not exist") || message.includes("could not find the");
    if (schemaMissing) {
      throw portalSetupError("The reseller portal database needs the latest Supabase schema update. Please run supabase-schema.sql in Supabase and try again.");
    }
    throw profileError;
  }
  if (!profile) throw httpError("Sub-agent profile was not found.", 403);
  return { admin, user: authData.user, profile };
}

function assertActive(profile) {
  if (profile.membership_status === "suspended") {
    throw httpError("This sub-agent account is suspended. Contact support.", 403);
  }
  if (profile.membership_status !== "active") {
    throw httpError("Your sub-agent membership must be verified before using the portal.", 403);
  }
}

async function loadActiveAgent(req) {
  const identity = await getAgentIdentity(req);
  assertActive(identity.profile);
  return identity;
}

// Express middleware: attaches req.agent for signed-in, active sub-agents.
async function requireActiveAgent(req, res, next) {
  try {
    req.agent = await loadActiveAgent(req);
    return next();
  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode >= 500) console.error("Reseller account verification failed:", error.code || statusCode, error.message);
    const message = error.safeResponse ? error.message : statusCode >= 500 ? "Could not verify your sub-agent account." : error.message;
    return res.status(statusCode >= 500 ? 503 : statusCode).json({ error: message });
  }
}

// Express middleware: only Tier 1 sub-agents may recruit or manage downlines. Runs after requireActiveAgent.
function requireTier1(req, res, next) {
  if (req.agent?.profile?.tier === 1) return next();
  return res.status(403).json({ error: "Tier 2 sub-agents cannot recruit or manage sub-agents." });
}

module.exports = {
  PROFILE_COLUMNS,
  httpError,
  portalSetupError,
  bearerToken,
  getAgentIdentity,
  assertActive,
  loadActiveAgent,
  requireActiveAgent,
  requireTier1
};
