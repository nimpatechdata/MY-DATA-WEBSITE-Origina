// Admin panels for: manual "Mark as delivered", Spin & Win controls/history, and scrolling banners.
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const PRIZES = [["1gb", "1GB"], ["2gb", "2GB"], ["3gb", "3GB"]];
  const dashboard = document.getElementById("dashboard");

  async function api(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  // ---- 1. Mark as delivered (admin override) -------------------------------
  document.getElementById("orders-body").addEventListener("click", async (event) => {
    const button = event.target.closest(".mark-delivered-btn");
    if (!button || button.disabled) return;
    if (!window.confirm("Mark this order as delivered? This only changes the status. No data is sent to the provider.")) return;
    const note = window.prompt("Optional note for the audit trail (leave blank to skip):", "") || "";
    button.disabled = true;
    try {
      await api(`/api/admin/orders/${encodeURIComponent(button.dataset.orderId)}/mark-delivered`, { method: "POST", body: JSON.stringify({ note }) });
      document.getElementById("refresh").click();
    } catch (error) {
      window.alert(error.message);
      button.disabled = false;
    }
  });

  // ---- 2. Spin & Win controls ----------------------------------------------
  const spinPanel = document.createElement("div");
  spinPanel.className = "panel spin-admin-panel";
  spinPanel.innerHTML = `
    <div class="admin-table-tools"><h2>Spin &amp; Win controls</h2><button class="btn btn-ghost" type="button" data-spin-refresh>Refresh</button></div>
    <p class="lead">Customers unlock a spin after 5 paid orders in a calendar day (Accra time). Any prize that is closed, or over its cap, lands on “Try Again Later”.</p>
    <form id="spin-config-form" class="spin-config-form">
      <label class="check"><input type="checkbox" name="enabled"> Spin &amp; Win is open</label>
      <label>Daily win cap, all prizes (blank = no limit)<input name="dailyWinCap" type="number" min="0" step="1" inputmode="numeric"></label>
      ${PRIZES.map(([id, label]) => `<fieldset><legend>${label}</legend><label class="check"><input type="checkbox" name="${id}Enabled"> Open ${label}</label><label>Daily cap (blank = no limit)<input name="${id}Cap" type="number" min="0" step="1" inputmode="numeric"></label></fieldset>`).join("")}
      <p class="error" id="spin-config-error" role="status"></p>
      <button class="primary" type="submit">Save Spin &amp; Win settings</button>
    </form>
    <p class="lead" id="spin-today"></p>
    <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Customer</th><th>Paid orders</th><th>Prize</th><th>Bonus claimed</th></tr></thead><tbody id="spin-history-body"></tbody></table></div>
    <p class="error" id="spin-error" role="status"></p>`;
  dashboard.appendChild(spinPanel);

  async function loadSpin() {
    const data = await api("/api/admin/spin");
    const form = document.getElementById("spin-config-form");
    form.elements.enabled.checked = Boolean(data.config.enabled);
    form.elements.dailyWinCap.value = data.config.dailyWinCap ?? "";
    PRIZES.forEach(([id]) => {
      form.elements[`${id}Enabled`].checked = Boolean(data.config.prizes[id]?.enabled);
      form.elements[`${id}Cap`].value = data.config.prizes[id]?.dailyCap ?? "";
    });
    document.getElementById("spin-today").textContent = `Today (${data.today.day}): ${data.today.totalWins} win(s) — ${PRIZES.map(([id, label]) => `${label}: ${data.today.wins[id] || 0}`).join(" · ")}`;
    document.getElementById("spin-history-body").innerHTML = data.history.map((spin) => `<tr><td>${esc(new Date(spin.createdAt).toLocaleString("en-GH"))}</td><td><strong>${esc(spin.customerName || "Customer")}</strong><small>${esc(spin.customerEmail || "")}</small></td><td>${Number(spin.paidOrderCount) || 0}</td><td>${esc(spin.prizeLabel)}</td><td><button class="btn btn-ghost" type="button" data-spin-claim="${esc(spin.id)}" data-claimed="${spin.claimed ? "1" : "0"}">${spin.claimed ? "Claimed ✓" : "Mark claimed"}</button></td></tr>`).join("") || '<tr><td colspan="5">No spins yet.</td></tr>';
  }

  document.getElementById("spin-config-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const message = document.getElementById("spin-config-error");
    const body = {
      enabled: form.elements.enabled.checked,
      dailyWinCap: form.elements.dailyWinCap.value,
      prizes: Object.fromEntries(PRIZES.map(([id]) => [id, { enabled: form.elements[`${id}Enabled`].checked, dailyCap: form.elements[`${id}Cap`].value }]))
    };
    try {
      await api("/api/admin/spin", { method: "PUT", body: JSON.stringify(body) });
      message.textContent = "Saved.";
      await loadSpin();
    } catch (error) {
      message.textContent = error.message;
    }
  });

  spinPanel.addEventListener("click", async (event) => {
    if (event.target.matches("[data-spin-refresh]")) return loadSpin().catch((error) => { document.getElementById("spin-error").textContent = error.message; });
    const claim = event.target.closest("[data-spin-claim]");
    if (!claim) return;
    try {
      await api(`/api/admin/spin/${encodeURIComponent(claim.dataset.spinClaim)}/claimed`, { method: "PUT", body: JSON.stringify({ claimed: claim.dataset.claimed !== "1" }) });
      await loadSpin();
    } catch (error) {
      document.getElementById("spin-error").textContent = error.message;
    }
  });

  // ---- 3. Scrolling banners -------------------------------------------------
  const bannerPanel = document.createElement("div");
  bannerPanel.className = "panel banner-admin-panel";
  bannerPanel.innerHTML = `
    <div class="admin-table-tools"><h2>Top scrolling banner</h2><button class="btn btn-ghost" type="button" data-banner-new>New banner</button></div>
    <p class="lead">Shown in a scrolling bar at the top of the storefront. Images: PNG, JPEG or WebP, up to 2 MB. Scheduling and pausing are per banner.</p>
    <div id="banner-list"></div>
    <form id="banner-form" class="banner-form">
      <input type="hidden" name="id">
      <label>Title<input name="title" maxlength="120"></label>
      <label>Caption<input name="caption" maxlength="240"></label>
      <label>Product promo label (e.g. “890MB · Always Instant”)<input name="promoLabel" maxlength="60"></label>
      <label>Click link (https:// or a page like /checkout.html)<input name="linkUrl" maxlength="400"></label>
      <label>Image<input name="image" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <label>Starts (optional)<input name="startsAt" type="datetime-local"></label>
      <label>Ends (optional)<input name="endsAt" type="datetime-local"></label>
      <label class="check"><input name="enabled" type="checkbox" checked> Enabled</label>
      <p class="error" id="banner-error" role="status"></p>
      <button class="primary" type="submit">Save banner</button>
    </form>`;
  dashboard.appendChild(bannerPanel);

  let banners = [];
  const toLocal = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");
  const fromLocal = (value) => (value ? new Date(value).toISOString() : null);

  function renderBanners() {
    const list = document.getElementById("banner-list");
    list.innerHTML = banners.map((banner, index) => `<article class="banner-admin-row ${banner.enabled ? "" : "is-paused"}">
      ${banner.imageUrl ? `<img src="${esc(banner.imageUrl)}" alt="" loading="lazy">` : ""}
      <div><strong>${esc(banner.title || "(image only)")}</strong><small>${esc(banner.caption || "")}</small><small>${banner.linkUrl ? esc(banner.linkUrl) : "No link"}${banner.startsAt ? ` · starts ${esc(new Date(banner.startsAt).toLocaleString("en-GH"))}` : ""}${banner.endsAt ? ` · ends ${esc(new Date(banner.endsAt).toLocaleString("en-GH"))}` : ""}</small></div>
      <div class="banner-admin-actions">
        <button class="btn btn-ghost" type="button" data-banner-up="${index}" ${index === 0 ? "disabled" : ""}>↑</button>
        <button class="btn btn-ghost" type="button" data-banner-down="${index}" ${index === banners.length - 1 ? "disabled" : ""}>↓</button>
        <button class="btn btn-ghost" type="button" data-banner-edit="${index}">Edit</button>
        <button class="btn btn-ghost" type="button" data-banner-toggle="${index}">${banner.enabled ? "Pause" : "Enable"}</button>
        <button class="btn btn-ghost" type="button" data-banner-delete="${index}">Delete</button>
      </div></article>`).join("") || "<p>No banners yet. The top bar stays hidden until you add one.</p>";
  }

  async function loadBanners() {
    banners = (await api("/api/admin/banners")).banners || [];
    renderBanners();
  }

  function fillForm(banner) {
    const form = document.getElementById("banner-form");
    form.reset();
    form.elements.id.value = banner?.id || "";
    form.elements.title.value = banner?.title || "";
    form.elements.caption.value = banner?.caption || "";
    form.elements.promoLabel.value = banner?.promoLabel || "";
    form.elements.linkUrl.value = banner?.linkUrl || "";
    form.elements.startsAt.value = toLocal(banner?.startsAt);
    form.elements.endsAt.value = toLocal(banner?.endsAt);
    form.elements.enabled.checked = banner ? banner.enabled : true;
    form.elements.title.focus();
  }

  bannerPanel.addEventListener("click", async (event) => {
    const target = event.target;
    if (target.matches("[data-banner-new]")) return fillForm(null);
    const index = (name) => Number(target.dataset[name]);
    const reorder = async (from, to) => {
      const ids = banners.map((banner) => banner.id);
      [ids[from], ids[to]] = [ids[to], ids[from]];
      await api("/api/admin/banners/order", { method: "PUT", body: JSON.stringify({ ids }) });
      await loadBanners();
    };
    try {
      if (target.dataset.bannerUp !== undefined) await reorder(index("bannerUp"), index("bannerUp") - 1);
      else if (target.dataset.bannerDown !== undefined) await reorder(index("bannerDown"), index("bannerDown") + 1);
      else if (target.dataset.bannerEdit !== undefined) fillForm(banners[index("bannerEdit")]);
      else if (target.dataset.bannerToggle !== undefined) {
        const banner = banners[index("bannerToggle")];
        await api("/api/admin/banners", { method: "POST", body: JSON.stringify({ ...banner, enabled: !banner.enabled }) });
        await loadBanners();
      } else if (target.dataset.bannerDelete !== undefined) {
        const banner = banners[index("bannerDelete")];
        if (!window.confirm(`Delete “${banner.title || "this banner"}”?`)) return;
        await api(`/api/admin/banners/${encodeURIComponent(banner.id)}`, { method: "DELETE" });
        await loadBanners();
      }
    } catch (error) {
      document.getElementById("banner-error").textContent = error.message;
    }
  });

  document.getElementById("banner-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const message = document.getElementById("banner-error");
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message.textContent = "Saving…";
    try {
      let imageUrl;
      const file = form.elements.image.files[0];
      if (file) {
        if (file.size > 2 * 1024 * 1024) throw new Error("Banner images must be 2 MB or smaller.");
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Could not read that image."));
          reader.readAsDataURL(file);
        });
        imageUrl = (await api("/api/admin/banners/upload", { method: "POST", body: JSON.stringify({ dataUrl }) })).imageUrl;
      }
      const body = {
        id: form.elements.id.value || undefined,
        title: form.elements.title.value,
        caption: form.elements.caption.value,
        promoLabel: form.elements.promoLabel.value,
        linkUrl: form.elements.linkUrl.value,
        startsAt: fromLocal(form.elements.startsAt.value),
        endsAt: fromLocal(form.elements.endsAt.value),
        enabled: form.elements.enabled.checked,
        ...(imageUrl ? { imageUrl } : {})
      };
      await api("/api/admin/banners", { method: "POST", body: JSON.stringify(body) });
      message.textContent = "Banner saved. It appears on the storefront within a minute of reload.";
      fillForm(null);
      await loadBanners();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  // ---- 4. Store open / closed + resellers ---------------------------------------
  const storePanel = document.createElement("div");
  storePanel.className = "panel store-control-panel";
  storePanel.innerHTML = `
    <div class="admin-table-tools"><h2>Store status</h2><button class="btn btn-ghost" type="button" data-store-refresh>Refresh</button></div>
    <p class="lead">Closing the main store blocks new checkouts and shows a “Store Temporarily Closed” notice. Customers can still sign in and track existing orders.</p>
    <div class="store-toggle-grid">
      <label class="store-toggle"><input type="checkbox" id="store-main-open"> <span><strong>Main store</strong><small id="store-main-state"></small></span></label>
      <label class="store-toggle"><input type="checkbox" id="store-agents-open"> <span><strong>All sub-agent stores</strong><small id="store-agents-state"></small></span></label>
    </div>
    <p class="error" id="store-error" role="status"></p>
    <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Reseller</th><th>Phone</th><th>Account</th><th>Status</th><th>Store</th></tr></thead><tbody id="reseller-body"></tbody></table></div>`;
  dashboard.appendChild(storePanel);

  const resellerPanel = document.createElement("div");
  resellerPanel.className = "panel free-reseller-panel";
  resellerPanel.innerHTML = `
    <h2>Create free reseller</h2>
    <p class="lead">Creates a confirmed reseller account with the GH₵ 50 membership fee waived. Existing emails are refused so no password is overwritten.</p>
    <form id="free-reseller-form" class="spin-config-form">
      <label>Full name<input name="fullName" maxlength="90" required autocomplete="off"></label>
      <label>Email address<input name="email" type="email" required autocomplete="off" placeholder="reseller@example.com"></label>
      <label>Phone number<input name="phone" inputmode="tel" required autocomplete="off" placeholder="0241234567"></label>
      <label>Password (at least 8 characters)<input name="password" type="password" minlength="8" required autocomplete="new-password" placeholder="Set a password"></label>
      <p class="error" id="free-reseller-error" role="status"></p>
      <button class="primary" type="submit">Create free reseller</button>
    </form>`;
  dashboard.appendChild(resellerPanel);
  window.NimpatechPasswordToggle?.enhance(resellerPanel);

  async function loadStore() {
    const [state, resellers] = await Promise.all([api("/api/admin/store"), api("/api/admin/resellers")]);
    const main = document.getElementById("store-main-open");
    const agents = document.getElementById("store-agents-open");
    main.checked = state.mainOpen;
    agents.checked = state.agentStoresOpen;
    document.getElementById("store-main-state").textContent = state.mainOpen ? "Open to customers" : "Closed — checkout disabled";
    document.getElementById("store-agents-state").textContent = state.agentStoresOpen ? "All reseller stores open" : "All reseller stores closed";
    document.getElementById("reseller-body").innerHTML = resellers.resellers.map((r) => `<tr><td><strong>${esc(r.fullName || "Reseller")}</strong><small>${esc(r.email || "")}</small></td><td>${esc(r.phone || "")}</td><td>${esc(r.source === "admin_grant" ? "Free (admin)" : "Paid membership")}</td><td>${esc(r.status)}</td><td><button class="btn btn-ghost" type="button" data-reseller-store="${esc(r.userId)}" data-open="${r.storeOpen ? "1" : "0"}" ${resellers.agentStoresOpen ? "" : "disabled title=\"Master switch is closed\""}>${r.storeOpen ? "Open · close" : "Closed · open"}</button></td></tr>`).join("") || '<tr><td colspan="5">No resellers yet.</td></tr>';
  }

  storePanel.addEventListener("change", async (event) => {
    const target = event.target;
    if (!["store-main-open", "store-agents-open"].includes(target.id)) return;
    const body = target.id === "store-main-open" ? { mainOpen: target.checked } : { agentStoresOpen: target.checked };
    try {
      await api("/api/admin/store", { method: "PUT", body: JSON.stringify(body) });
      await loadStore();
    } catch (error) {
      document.getElementById("store-error").textContent = error.message;
      target.checked = !target.checked;
    }
  });

  storePanel.addEventListener("click", async (event) => {
    if (event.target.matches("[data-store-refresh]")) return loadStore().catch((error) => { document.getElementById("store-error").textContent = error.message; });
    const button = event.target.closest("[data-reseller-store]");
    if (!button || button.disabled) return;
    try {
      await api(`/api/admin/resellers/${encodeURIComponent(button.dataset.resellerStore)}/store`, { method: "PUT", body: JSON.stringify({ open: button.dataset.open !== "1" }) });
      await loadStore();
    } catch (error) {
      document.getElementById("store-error").textContent = error.message;
    }
  });

  document.getElementById("free-reseller-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const message = document.getElementById("free-reseller-error");
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    message.textContent = "Creating account…";
    try {
      const result = await api("/api/admin/create-reseller", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      message.textContent = `Free reseller created for ${result.email}. They can sign in at /agents.html now.`;
      form.reset();
      await loadStore();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  // The dashboard is hidden until admin login, so load these panels once it is shown.
  let loaded = false;
  const loadWhenVisible = () => {
    if (loaded || dashboard.hidden) return;
    loaded = true;
    loadSpin().catch((error) => { document.getElementById("spin-error").textContent = error.message; });
    loadBanners().catch((error) => { document.getElementById("banner-error").textContent = error.message; });
    loadStore().catch((error) => { document.getElementById("store-error").textContent = error.message; });
  };
  new MutationObserver(loadWhenVisible).observe(dashboard, { attributes: true, attributeFilter: ["hidden"] });
  loadWhenVisible();
})();
