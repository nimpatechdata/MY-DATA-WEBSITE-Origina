const supabase = require("../services/supabaseClient");
const orders = require("../store/orders");
const spinService = require("../services/spinService");
const bannerService = require("../services/bannerService");
const notificationService = require("../services/notificationService");

const AUDIT_TABLE = "storefront_order_audit";

// Statuses an admin may override to Delivered. Unpaid orders are never marked delivered.
const MARKABLE_STATUSES = new Set(["processing", "paid", "paid_awaiting_delivery", "delivery_review", "delivery_failed"]);

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function errorResponse(res, error, fallback) {
  const statusCode = Number(error?.statusCode || 500);
  if (statusCode >= 500) console.error(fallback, error?.message || error);
  return res.status(statusCode >= 500 ? 503 : statusCode).json({
    error: statusCode >= 500 ? fallback : error.message
  });
}

// Pure check, exported for tests. Returns an error message, or null when the override is allowed.
function markDeliveredBlocker(order) {
  if (!order) return "Order not found.";
  if (order.status === "delivered") return "This order is already delivered.";
  if (!MARKABLE_STATUSES.has(order.status)) {
    return `A ${order.status.replace(/_/g, " ")} order cannot be marked delivered. Only paid orders can be.`;
  }
  return null;
}

async function recordAudit(entry) {
  const { error } = await supabase.getAdminClient().from(AUDIT_TABLE).insert({
    order_id: entry.orderId,
    action: entry.action,
    admin_email: entry.adminEmail,
    previous_status: entry.previousStatus,
    new_status: entry.newStatus,
    note: entry.note,
    created_at: entry.at
  });
  // The override itself is also kept on the order (delivery.manualOverrides), so a failed audit insert is logged, not fatal.
  if (error) console.error("Order audit insert failed:", error.message);
}

// Marks an order delivered without dispatching anything to the data provider.
// Duplicate dispatch is impossible here: this path never calls the VTU service,
// and the status change is conditional on the status the admin saw.
async function markDelivered(req, res) {
  try {
    const id = String(req.params.id || "");
    const order = await orders.getOrder(id);
    const blocker = markDeliveredBlocker(order);
    if (blocker) return res.status(blocker === "Order not found." ? 404 : 409).json({ error: blocker });

    const previousStatus = order.status;
    const at = new Date().toISOString();
    const adminEmail = req.admin?.email || null;
    const note = String(req.body?.note || "").trim().slice(0, 240) || null;
    const override = { action: "mark_delivered", adminEmail, previousStatus, at, note };

    const updated = await orders.updateOrderIfStatus(id, previousStatus, {
      status: "delivered",
      delivery: {
        ...(order.delivery || {}),
        delivered: true,
        failed: false,
        providerStatus: "MANUAL_DELIVERED",
        message: "Marked delivered by an admin.",
        deliveredAt: at,
        manualOverrides: [...(order.delivery?.manualOverrides || []), override]
      }
    });
    if (!updated) {
      return res.status(409).json({ error: "The order changed while you were updating it. Refresh and try again." });
    }

    await recordAudit({ orderId: id, action: "mark_delivered", adminEmail, previousStatus, newStatus: "delivered", note, at });
    return res.json({ order: { id: updated.id, status: updated.status, previousStatus, deliveredAt: at } });
  } catch (error) {
    return errorResponse(res, error, "Could not mark the order as delivered.");
  }
}

async function listOrderAudit(req, res) {
  try {
    const orderId = req.query?.orderId ? String(req.query.orderId) : null;
    let query = supabase.getAdminClient().from(AUDIT_TABLE).select("*").order("created_at", { ascending: false }).limit(200);
    if (orderId) query = query.eq("order_id", orderId);
    const { data, error } = await query;
    if (error) throw error;
    return res.json({ entries: data || [] });
  } catch (error) {
    return errorResponse(res, error, "Could not load the audit trail.");
  }
}

async function getSpin(_req, res) {
  try {
    return res.json(await spinService.getAdminSpinData());
  } catch (error) {
    return errorResponse(res, error, "Could not load Spin & Win data.");
  }
}

async function saveSpin(req, res) {
  try {
    return res.json({ config: await spinService.saveAdminSpinConfig(req.body || {}) });
  } catch (error) {
    return errorResponse(res, error, "Could not save Spin & Win settings.");
  }
}

async function claimSpin(req, res) {
  try {
    const result = await spinService.setSpinClaimed(String(req.params.id), req.body?.claimed !== false);
    if (!result) return res.status(404).json({ error: "Spin not found." });
    return res.json(result);
  } catch (error) {
    return errorResponse(res, error, "Could not update the spin.");
  }
}

async function getBanners(_req, res) {
  try {
    return res.json({ banners: await bannerService.listBanners(), max: bannerService.MAX_BANNERS });
  } catch (error) {
    return errorResponse(res, error, "Could not load banners.");
  }
}

async function saveBanner(req, res) {
  try {
    return res.json({ banner: await bannerService.saveBanner(req.body || {}) });
  } catch (error) {
    return errorResponse(res, error, "Could not save the banner.");
  }
}

async function uploadBanner(req, res) {
  try {
    return res.json({ imageUrl: await bannerService.uploadBannerImage(req.body?.dataUrl) });
  } catch (error) {
    return errorResponse(res, error, "Could not upload the banner image.");
  }
}

async function removeBanner(req, res) {
  try {
    return res.json(await bannerService.deleteBanner(String(req.params.id)));
  } catch (error) {
    return errorResponse(res, error, "Could not delete the banner.");
  }
}

async function reorderBanners(req, res) {
  try {
    return res.json({ banners: await bannerService.reorderBanners(req.body?.ids) });
  } catch (error) {
    return errorResponse(res, error, "Could not reorder banners.");
  }
}

// Public: only banners that are enabled and inside their schedule.
async function publicBanners(_req, res) {
  try {
    const banners = await bannerService.listLiveBanners();
    return res.json({ banners: banners.map(({ id, title, caption, promoLabel, imageUrl, linkUrl }) => ({ id, title, caption, promoLabel, imageUrl, linkUrl })) });
  } catch (error) {
    console.error("Banner listing failed:", error.message);
    return res.json({ banners: [] });
  }
}

async function listNotifications(_req, res) {
  try {
    return res.json({ notifications: await notificationService.listNotifications() });
  } catch (error) {
    return errorResponse(res, error, "Could not load announcements.");
  }
}

async function saveNotification(req, res) {
  try {
    return res.json({ notification: await notificationService.saveNotification(req.body || {}) });
  } catch (error) {
    return errorResponse(res, error, "Could not save the announcement.");
  }
}

async function removeNotification(req, res) {
  try {
    return res.json({ notifications: await notificationService.deleteNotification(String(req.params.id)) });
  } catch (error) {
    return errorResponse(res, error, "Could not delete the announcement.");
  }
}

async function publicNotifications(_req, res) {
  try {
    const items = await notificationService.listActiveNotifications();
    return res.json({ notifications: items.map(({ id, title, message, level, audience }) => ({ id, title, message, level, audience })) });
  } catch (error) {
    console.error("Notification listing failed:", error.message);
    return res.json({ notifications: [] });
  }
}

module.exports = {
  listNotifications,
  saveNotification,
  removeNotification,
  publicNotifications,
  MARKABLE_STATUSES,
  markDeliveredBlocker,
  markDelivered,
  listOrderAudit,
  getSpin,
  saveSpin,
  claimSpin,
  getBanners,
  saveBanner,
  uploadBanner,
  removeBanner,
  reorderBanners,
  publicBanners
};
