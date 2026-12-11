const supabase = require("./supabaseClient");

function getBearerToken(req) {
  const authorization = req.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

// Returns the signed-in customer, or null when there is no valid session.
// Never throws for a bad token: callers decide whether a guest is allowed.
async function resolveCustomer(req) {
  const token = getBearerToken(req);
  if (!token) return null;
  try {
    const { data, error } = await supabase.getAdminClient().auth.getUser(token);
    if (error || !data?.user) return null;
    return {
      id: data.user.id,
      email: String(data.user.email || "").toLowerCase(),
      name: String(data.user.user_metadata?.full_name || "Customer").trim() || "Customer"
    };
  } catch {
    return null;
  }
}

module.exports = { resolveCustomer, getBearerToken };
