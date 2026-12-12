const express = require("express");
const checkoutController = require("../controllers/checkoutController");
const agentController = require("../controllers/agentController");
const webhookController = require("../controllers/webhookController");
const adminController = require("../controllers/adminController");
const customerController = require("../controllers/customerController");
const trackingController = require("../controllers/trackingController");
const siteUpdatesController = require("../controllers/siteUpdatesController");
const analyticsController = require("../controllers/analyticsController");
const blogController = require("../controllers/blogController");
const adminFeaturesController = require("../controllers/adminFeaturesController");
const adminStoreController = require("../controllers/adminStoreController");
const deliverySpeedService = require("../services/deliverySpeedService");

const router = express.Router();

function safeRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      const statusCode = Number(error?.statusCode || 500);
      if (res.headersSent) return;
      console.error("API route failed:", error?.message || error);
      res.status(statusCode >= 500 ? 503 : statusCode).json({
        error: error?.message || "Request failed."
      });
    }
  };
}

router.get("/health", (_req, res) => {
  res.json({ ok: true, service: "nimpatech-data-bundles" });
});

router.get("/catalog", safeRoute(async (_req, res) => {
  res.json(await checkoutController.catalog());
}));
router.get("/delivery-speed", safeRoute(async (_req, res) => {
  res.json({ networks: await deliverySpeedService.getDeliverySpeeds(), refreshedAt: new Date().toISOString() });
}));
router.get("/site-settings", safeRoute(adminController.siteSettings));
router.get("/site-updates", safeRoute(siteUpdatesController.getSiteUpdates));
router.post("/analytics/visit", safeRoute(analyticsController.recordVisit));
router.get("/blog", safeRoute(blogController.listPublished));
router.get("/site-banners", safeRoute(adminFeaturesController.publicBanners));
router.get("/site-notifications", safeRoute(adminFeaturesController.publicNotifications));
router.get("/store-status", safeRoute(adminStoreController.publicStoreStatus));

router.post("/checkout", safeRoute(checkoutController.createCheckout));
router.post("/orders/track", safeRoute(checkoutController.trackOrders));
router.get("/orders/:id", safeRoute(checkoutController.getOrder));
router.post("/payments/confirm", safeRoute(checkoutController.confirmPayment));

router.post("/agents/enroll", safeRoute(agentController.enroll));
router.get("/agents/status", safeRoute(agentController.getStatus));
router.post("/agents/membership/confirm", safeRoute(agentController.confirmMembership));
router.post("/agents/login", safeRoute(agentController.login));
router.post("/agents/membership/retry", safeRoute(agentController.retryMembership));
router.get("/agents/catalog", safeRoute(agentController.getCatalog));
router.get("/agents/dashboard", safeRoute(agentController.getDashboard));
router.put("/agents/prices", safeRoute(agentController.savePrice));
router.post("/agents/orders", safeRoute(agentController.createOrder));
router.post("/agents/orders/confirm", safeRoute(agentController.confirmOrder));

router.post("/customers/signup", safeRoute(customerController.signup));
router.post("/customers/login", safeRoute(customerController.login));
router.post("/customers/refresh", safeRoute(customerController.refresh));
router.post("/customers/forgot-password", safeRoute(customerController.forgotPassword));
router.post("/customers/verify-recovery", safeRoute(customerController.verifyRecovery));
router.post("/customers/reset-password", safeRoute(customerController.resetPassword));
router.get("/customers/me", safeRoute(customerController.me));
router.get("/customers/orders", safeRoute(customerController.listOrders));
router.get("/customers/spin", safeRoute(customerController.spinStatus));
router.post("/customers/spin", safeRoute(customerController.spin));

router.post("/webhooks/payment", safeRoute(webhookController.handlePaymentWebhook));
router.post("/webhooks/vtu", safeRoute(webhookController.handleVtuWebhook));

router.post("/admin/login", safeRoute(adminController.login));
router.get("/admin/session", adminController.requireAdmin, safeRoute(adminController.session));
router.post("/admin/forgot-password", safeRoute(adminController.forgotPassword));
router.post("/admin/reset-password", safeRoute(adminController.resetPassword));
router.post("/admin/logout", safeRoute(adminController.logout));
router.get("/admin/activity", adminController.requireAdmin, safeRoute(adminController.list));
router.get("/admin/tracking", adminController.requireAdmin, safeRoute(trackingController.getTracking));
router.get("/admin/prices", adminController.requireAdmin, safeRoute(adminController.prices));
router.put("/admin/prices", adminController.requireAdmin, safeRoute(adminController.updatePrice));
router.put("/admin/password", adminController.requireAdmin, safeRoute(adminController.changePassword));
router.get("/admin/settings", adminController.requireAdmin, safeRoute(adminController.siteSettings));
router.put("/admin/settings", adminController.requireAdmin, safeRoute(adminController.updateSiteSettings));
router.post("/admin/reseller-access", adminController.requireAdmin, safeRoute(adminController.enableAdminReseller));
router.get("/admin/agent-preview", adminController.requireAdmin, safeRoute(adminController.agentPreview));
router.get("/admin/analytics", adminController.requireAdmin, safeRoute(analyticsController.getAnalytics));
router.get("/admin/blog", adminController.requireAdmin, safeRoute(blogController.listAdmin));
router.post("/admin/blog", adminController.requireAdmin, safeRoute(blogController.create));
router.put("/admin/blog/:id", adminController.requireAdmin, safeRoute(blogController.update));
router.delete("/admin/blog/:id", adminController.requireAdmin, safeRoute(blogController.remove));
router.post("/admin/orders/:id/mark-delivered", adminController.requireAdmin, safeRoute(adminFeaturesController.markDelivered));
router.get("/admin/orders/audit", adminController.requireAdmin, safeRoute(adminFeaturesController.listOrderAudit));
router.get("/admin/spin", adminController.requireAdmin, safeRoute(adminFeaturesController.getSpin));
router.put("/admin/spin", adminController.requireAdmin, safeRoute(adminFeaturesController.saveSpin));
router.put("/admin/spin/:id/claimed", adminController.requireAdmin, safeRoute(adminFeaturesController.claimSpin));
router.get("/admin/banners", adminController.requireAdmin, safeRoute(adminFeaturesController.getBanners));
router.post("/admin/banners", adminController.requireAdmin, safeRoute(adminFeaturesController.saveBanner));
router.post("/admin/banners/upload", adminController.requireAdmin, safeRoute(adminFeaturesController.uploadBanner));
router.put("/admin/banners/order", adminController.requireAdmin, safeRoute(adminFeaturesController.reorderBanners));
router.delete("/admin/banners/:id", adminController.requireAdmin, safeRoute(adminFeaturesController.removeBanner));
router.get("/admin/notifications", adminController.requireAdmin, safeRoute(adminFeaturesController.listNotifications));
router.post("/admin/notifications", adminController.requireAdmin, safeRoute(adminFeaturesController.saveNotification));
router.delete("/admin/notifications/:id", adminController.requireAdmin, safeRoute(adminFeaturesController.removeNotification));
router.get("/admin/store", adminController.requireAdmin, safeRoute(adminStoreController.getStoreControl));
router.put("/admin/store", adminController.requireAdmin, safeRoute(adminStoreController.saveStoreControl));
router.put("/admin/bundles/:id/availability", adminController.requireAdmin, safeRoute(adminStoreController.setBundleAvailability));
router.get("/admin/resellers", adminController.requireAdmin, safeRoute(adminStoreController.listResellers));
router.put("/admin/resellers/:userId/store", adminController.requireAdmin, safeRoute(adminStoreController.setResellerStore));
router.post("/admin/create-reseller", adminController.requireAdmin, safeRoute(adminStoreController.createFreeReseller));

module.exports = router;
