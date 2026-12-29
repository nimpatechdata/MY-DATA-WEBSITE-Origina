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
const agentNetworkController = require("../controllers/agentNetworkController");
const storefrontController = require("../controllers/storefrontController");
const adminNetworkController = require("../controllers/adminNetworkController");
const { requireActiveAgent, requireTier1 } = require("../services/agentSession");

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

// Signed-in sub-agent routes. requireActiveAgent blocks suspended or unpaid accounts.
// Tier 1-only routes also carry requireTier1, so a Tier 2 token is refused before the handler runs.
router.get("/agents/dashboard", requireActiveAgent, safeRoute(agentController.getDashboard));
router.get("/agents/analytics", requireActiveAgent, safeRoute(agentController.getAnalytics));
router.post("/agents/wallet/topups", requireActiveAgent, safeRoute(agentController.createWalletTopup));
router.post("/agents/wallet/topups/confirm", requireActiveAgent, safeRoute(agentController.confirmWalletTopup));
router.get("/agents/orders", requireActiveAgent, safeRoute(agentController.listOrders));
router.put("/agents/prices", requireActiveAgent, safeRoute(agentController.savePrice));
router.post("/agents/orders", requireActiveAgent, safeRoute(agentController.createOrder));
router.post("/agents/orders/confirm", requireActiveAgent, safeRoute(agentController.confirmOrder));
router.put("/agents/store", requireActiveAgent, safeRoute(agentNetworkController.saveStore));
router.post("/agents/store/logo", requireActiveAgent, safeRoute(agentNetworkController.saveStoreLogo));
router.get("/agents/withdrawals", requireActiveAgent, safeRoute(agentNetworkController.listWithdrawals));
router.post("/agents/withdrawals", requireActiveAgent, safeRoute(agentNetworkController.requestWithdrawal));
router.get("/agents/momo/verify", requireActiveAgent, safeRoute(agentNetworkController.verifyMomo));
router.get("/agents/downlines", requireActiveAgent, requireTier1, safeRoute(agentNetworkController.listDownlines));
router.post("/agents/downlines", requireActiveAgent, requireTier1, safeRoute(agentNetworkController.createDownline));
router.put("/agents/downlines/:userId/status", requireActiveAgent, requireTier1, safeRoute(agentNetworkController.setDownlineStatus));
router.get("/agents/wholesale", requireActiveAgent, requireTier1, safeRoute(agentNetworkController.listWholesale));
router.put("/agents/wholesale", requireActiveAgent, requireTier1, safeRoute(agentNetworkController.saveWholesale));

// Public storefronts (/store/:slug). Scoped to one store per request.
router.get("/stores/:slug", safeRoute(storefrontController.getStore));
router.post("/stores/:slug/checkout", safeRoute(storefrontController.checkout));
router.post("/stores/:slug/orders/confirm", safeRoute(storefrontController.confirm));
router.post("/stores/:slug/track", safeRoute(storefrontController.track));

router.post("/customers/signup", safeRoute(customerController.signup));
router.post("/customers/login", safeRoute(customerController.login));
router.post("/customers/refresh", safeRoute(customerController.refresh));
router.post("/customers/forgot-password", safeRoute(customerController.forgotPassword));
router.post("/customers/verify-recovery", safeRoute(customerController.verifyRecovery));
router.post("/customers/reset-password", safeRoute(customerController.resetPassword));
router.get("/customers/me", safeRoute(customerController.me));
router.put("/customers/me", safeRoute(customerController.updateProfile));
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
router.post("/admin/orders/:id/resend", adminController.requireAdmin, safeRoute(adminFeaturesController.resendFailedOrder));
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
router.get("/admin/mashups", adminController.requireAdmin, safeRoute(adminStoreController.listCustomMashups));
router.post("/admin/mashups", adminController.requireAdmin, safeRoute(adminStoreController.saveCustomMashup));
router.delete("/admin/mashups/:id", adminController.requireAdmin, safeRoute(adminStoreController.deleteCustomMashup));
router.get("/admin/resellers", adminController.requireAdmin, safeRoute(adminStoreController.listResellers));
router.put("/admin/resellers/:userId/store", adminController.requireAdmin, safeRoute(adminStoreController.setResellerStore));
router.post("/admin/create-reseller", adminController.requireAdmin, safeRoute(adminStoreController.createFreeReseller));
router.put("/admin/resellers/:userId/status", adminController.requireAdmin, safeRoute(adminNetworkController.setAccountStatus));
router.get("/admin/withdrawals", adminController.requireAdmin, safeRoute(adminNetworkController.listWithdrawals));
router.get("/admin/recruitment-earnings", adminController.requireAdmin, safeRoute(adminNetworkController.listRecruitmentEarnings));
router.put("/admin/withdrawals/:id", adminController.requireAdmin, safeRoute(adminNetworkController.reviewWithdrawal));
router.get("/admin/agent-orders/manual", adminController.requireAdmin, safeRoute(adminNetworkController.listManualOrders));
router.post("/admin/agent-orders/:id/mark-delivered", adminController.requireAdmin, safeRoute(adminNetworkController.markOrderDelivered));
router.post("/admin/agent-orders/:id/confirm-paid", adminController.requireAdmin, safeRoute(adminNetworkController.confirmPaidAgentOrder));
router.post("/admin/agent-orders/:id/resend", adminController.requireAdmin, safeRoute(adminNetworkController.resendFailedAgentOrder));
router.get("/admin/result-checkers", adminController.requireAdmin, safeRoute(adminNetworkController.getResultCheckers));
router.put("/admin/result-checkers", adminController.requireAdmin, safeRoute(adminNetworkController.saveResultCheckers));

module.exports = router;
