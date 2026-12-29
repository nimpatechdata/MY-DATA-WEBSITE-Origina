require("dotenv").config();

const path = require("path");
const express = require("express");
const cors = require("cors");
const api = require("./routes/api");
const deliveryRefreshService = require("./services/deliveryRefreshService");

const app = express();
const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, "..", "public");

app.use(cors());
const jsonBody = express.json({
  verify(req, _res, buffer) {
    req.rawBody = buffer.toString("utf8");
  }
});
// Banner uploads arrive as base64 data URLs. The browser compresses them to under 3 MB first,
// which keeps the JSON body under Vercel's ~4.5 MB request limit.
const bannerUploadBody = express.json({ limit: "4mb" });
app.use((req, res, next) => (req.path === "/api/admin/banners/upload" ? bannerUploadBody(req, res, next) : jsonBody(req, res, next)));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(publicDir));

app.use("/api", api);

app.get("/checkout", (_req, res) => {
  res.sendFile(path.join(publicDir, "checkout.html"));
});

app.get("/agents", (_req, res) => {
  res.sendFile(path.join(publicDir, "agents.html"));
});

app.get("/agents/dashboard", (_req, res) => {
  res.sendFile(path.join(publicDir, "agent-dashboard.html"));
});

app.get("/store/:slug", (_req, res) => {
  res.sendFile(path.join(publicDir, "store.html"));
});

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(publicDir, "admin.html"));
});

// Friendly auth URLs. The sign-in and register forms live on the account page.
app.get(["/signin", "/login"], (_req, res) => res.redirect(302, "/account.html"));
app.get(["/register", "/signup"], (_req, res) => res.redirect(302, "/account.html#signup"));
app.get("/forgot-password", (_req, res) => res.sendFile(path.join(publicDir, "forgot-password.html")));
app.get("/reset-password", (_req, res) => res.sendFile(path.join(publicDir, "reset-password.html")));

app.get("/success", (_req, res) => {
  res.sendFile(path.join(publicDir, "success.html"));
});

app.use((req, res) => {
  if (req.path.startsWith("/api")) {
    return res.status(404).json({ error: "API route not found." });
  }
  return res.status(404).sendFile(path.join(publicDir, "index.html"));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`NImpatech data bundles running at http://localhost:${PORT}`);
    deliveryRefreshService.startDeliveryRefresh();
  });
}

module.exports = app;
