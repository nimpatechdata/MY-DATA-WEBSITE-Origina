const supabase = require("../services/supabaseClient");

const SETTINGS_TABLE = "storefront_admin_settings";

// Reads/writes the JSON blob that already holds the site settings (brand, theme, etc.).
// Feature config (spin & win, banners) lives in that same blob under its own keys.
async function readSiteSettings() {
  const { data, error } = await supabase
    .getAdminClient()
    .from(SETTINGS_TABLE)
    .select("site_settings")
    .eq("id", "singleton")
    .maybeSingle();
  if (error) {
    // Table not created yet: behave as "no saved settings" so features use their defaults.
    if (["42P01", "PGRST205"].includes(error.code)) return {};
    throw error;
  }
  return data?.site_settings || {};
}

async function writeSiteSettingsKey(key, value) {
  const current = await readSiteSettings();
  const next = { ...current, [key]: value };
  const { error } = await supabase
    .getAdminClient()
    .from(SETTINGS_TABLE)
    .update({ site_settings: next, updated_at: new Date().toISOString() })
    .eq("id", "singleton");
  if (error) throw error;
  return value;
}

module.exports = { readSiteSettings, writeSiteSettingsKey };
