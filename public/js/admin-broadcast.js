// Admin panels for site announcements, editable site content (hero, closed-store message, reseller fee),
// and the shared image preparation used by the scrolling banner uploader.
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dashboard = document.getElementById("dashboard");
  if (!dashboard) return;

  async function api(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  // ---- Image preparation ------------------------------------------------------
  // Any photo up to 10 MB is accepted. The browser converts anything that is not already a small
  // PNG/JPEG/WebP/GIF to WebP, because Vercel caps request bodies near 4.5 MB.
  const NATIVE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
  const TARGET_BYTES = 2.5 * 1024 * 1024;

  function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read that image."));
      reader.readAsDataURL(blob);
    });
  }

  function openImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("This browser cannot open that image. Export it as JPEG or PNG and try again."));
      };
      img.src = url;
    });
  }

  function encode(canvas, quality) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/webp", quality);
    });
  }

  async function prepareImage(file) {
    if (!file) throw new Error("Choose an image first.");
    if (file.size > MAX_SOURCE_BYTES) throw new Error("Images must be 10 MB or smaller.");
    const looksLikeImage = file.type.startsWith("image/") || /\.(heic|heif|avif|svg)$/i.test(file.name);
    if (!looksLikeImage) throw new Error("Choose an image file (JPEG, PNG, WebP, GIF, HEIC, or SVG).");
    if (NATIVE_TYPES.has(file.type) && file.size <= TARGET_BYTES) return readAsDataUrl(file);

    const { img, url } = await openImage(file);
    try {
      // SVGs may report no intrinsic size, so fall back to a banner-friendly canvas.
      const sourceWidth = img.naturalWidth || 1200;
      const sourceHeight = img.naturalHeight || 400;
      let scale = Math.min(1, 1800 / Math.max(sourceWidth, sourceHeight));
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(sourceWidth * scale));
        canvas.height = Math.max(1, Math.round(sourceHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.86, 0.72]) {
          const blob = await encode(canvas, quality);
          if (blob && blob.type === "image/webp" && blob.size <= TARGET_BYTES) return readAsDataUrl(blob);
        }
        scale *= 0.75;
      }
      throw new Error("That image is too detailed to compress under 2.5 MB. Try a smaller photo.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  window.NimpatechPrepareImage = prepareImage;

  // ---- Site announcements -----------------------------------------------------
  const notePanel = document.createElement("div");
  notePanel.className = "panel announcements-panel";
  notePanel.innerHTML = `
    <div class="admin-table-tools"><h2>Site announcements</h2><button class="btn btn-ghost" type="button" data-note-new>New announcement</button></div>
    <p class="lead">Shown in a bar at the top of the storefront. Choose the alert colour and who sees it. Up to 20 announcements.</p>
    <div id="note-list"></div>
    <form id="note-form" class="spin-config-form">
      <input type="hidden" name="id">
      <label>Title<input name="title" maxlength="120" required></label>
      <label>Message (optional)<input name="message" maxlength="400"></label>
      <label>Alert colour
        <select name="level"><option value="info">Info (blue)</option><option value="success">Success (green)</option><option value="warning">Warning (amber)</option><option value="urgent">Urgent (red)</option></select>
      </label>
      <label>Show to
        <select name="audience"><option value="all">All users</option><option value="customers">Customers only</option><option value="resellers">Resellers only</option></select>
      </label>
      <label class="check"><input name="active" type="checkbox" checked> Active</label>
      <p class="error" id="note-error" role="status"></p>
      <button class="primary" type="submit">Save announcement</button>
    </form>`;
  dashboard.appendChild(notePanel);

  let notes = [];
  const AUDIENCE_LABEL = { all: "All users", customers: "Customers only", resellers: "Resellers only" };

  function renderNotes() {
    document.getElementById("note-list").innerHTML = notes.map((note, index) => `<article class="banner-admin-row ${note.active ? "" : "is-paused"}">
      <span class="notice-chip notice-chip--${esc(note.level)}">${esc(note.level)}</span>
      <div><strong>${esc(note.title)}</strong><small>${esc(note.message || "")}</small><small>${esc(AUDIENCE_LABEL[note.audience] || "All users")} · ${note.active ? "Active" : "Inactive"}</small></div>
      <div class="banner-admin-actions">
        <button class="btn btn-ghost" type="button" data-note-edit="${index}">Edit</button>
        <button class="btn btn-ghost" type="button" data-note-toggle="${index}">${note.active ? "Deactivate" : "Activate"}</button>
        <button class="btn btn-ghost" type="button" data-note-delete="${index}">Delete</button>
      </div></article>`).join("") || "<p>No announcements. The top bar stays hidden until you add one.</p>";
  }

  async function loadNotes() {
    notes = (await api("/api/admin/notifications")).notifications || [];
    renderNotes();
  }

  function fillNoteForm(note) {
    const form = document.getElementById("note-form");
    form.reset();
    form.elements.id.value = note?.id || "";
    form.elements.title.value = note?.title || "";
    form.elements.message.value = note?.message || "";
    form.elements.level.value = note?.level || "info";
    form.elements.audience.value = note?.audience || "all";
    form.elements.active.checked = note ? note.active : true;
    form.elements.title.focus();
  }

  async function saveNote(body) {
    await api("/api/admin/notifications", { method: "POST", body: JSON.stringify(body) });
    await loadNotes();
  }

  notePanel.addEventListener("click", async (event) => {
    const target = event.target;
    if (target.matches("[data-note-new]")) return fillNoteForm(null);
    const note = notes[Number(target.dataset.noteEdit ?? target.dataset.noteToggle ?? target.dataset.noteDelete)];
    const errorBox = document.getElementById("note-error");
    try {
      if (target.dataset.noteEdit !== undefined) fillNoteForm(note);
      else if (target.dataset.noteToggle !== undefined) await saveNote({ ...note, active: !note.active });
      else if (target.dataset.noteDelete !== undefined) {
        if (!window.confirm(`Delete “${note.title}”?`)) return;
        await api(`/api/admin/notifications/${encodeURIComponent(note.id)}`, { method: "DELETE" });
        await loadNotes();
      }
    } catch (error) {
      errorBox.textContent = error.message;
    }
  });

  document.getElementById("note-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const errorBox = document.getElementById("note-error");
    try {
      await saveNote({
        id: form.elements.id.value || undefined,
        title: form.elements.title.value,
        message: form.elements.message.value,
        level: form.elements.level.value,
        audience: form.elements.audience.value,
        active: form.elements.active.checked
      });
      errorBox.textContent = "Saved.";
      fillNoteForm(null);
    } catch (error) {
      errorBox.textContent = error.message;
    }
  });

  // ---- Site content & branding -------------------------------------------------
  const contentPanel = document.createElement("div");
  contentPanel.className = "panel site-content-panel";
  contentPanel.innerHTML = `
    <div class="admin-table-tools"><h2>Site content &amp; branding</h2><button class="btn btn-ghost" type="button" data-content-refresh>Reload</button></div>
    <p class="lead">Edit the public wording. Changes appear on the storefront after a page reload.</p>
    <form id="content-form" class="spin-config-form">
      <label>Site name<input name="siteName" maxlength="80" required></label>
      <label>Tagline<input name="siteTagline" maxlength="160"></label>
      <label>Hero headline (leave blank for the default greeting)<input name="heroHeadline" maxlength="120"></label>
      <label>Hero subtext<textarea name="heroSubtext" maxlength="240" rows="2"></textarea></label>
      <label>Store closed message<textarea name="closedStoreMessage" maxlength="240" rows="2" placeholder="New bundle purchases are paused right now."></textarea></label>
      <label>Support WhatsApp number (digits, with country code)<input name="whatsappNumber" inputmode="tel" required></label>
      <label>Support phone<input name="supportPhone" inputmode="tel" required></label>
      <label>Number under MTN verification (optional)<input name="verificationNumber" inputmode="tel" placeholder="0241234567"></label>
      <label>Reseller registration fee (GH₵)<input name="membershipFeeGhs" type="number" min="0" max="50" step="0.01" required></label>
      <p class="error" id="content-error" role="status"></p>
      <button class="primary" type="submit">Save site content</button>
    </form>`;
  dashboard.appendChild(contentPanel);

  // ---- Drag-and-drop interface editor ---------------------------------------
  const interfacePanel = document.createElement("div");
  interfacePanel.className = "panel interface-editor-panel";
  interfacePanel.innerHTML = `
    <div class="admin-table-tools"><h2>Homepage drag &amp; drop editor</h2><button class="btn btn-ghost" type="button" data-interface-open>Open editor</button></div>
    <p class="lead">Edit homepage text and images, show or hide sections, and drag major sections into a new order. Save inside the editor to publish.</p>
    <iframe id="interface-editor-preview" title="Live homepage interface editor" style="display:none;width:100%;height:min(720px,75vh);border:1px solid #dfe5ec;border-radius:8px;background:white"></iframe>
    <p class="error" id="interface-editor-error" role="status"></p>`;
  dashboard.appendChild(interfacePanel);

  interfacePanel.querySelector("[data-interface-open]").addEventListener("click", () => {
    const iframe = document.getElementById("interface-editor-preview");
    iframe.src = "/?ui-editor=1&editor-preview=" + Date.now();
    iframe.style.display = "block";
  });

  let currentSettings = null;

  async function loadContent() {
    currentSettings = await api("/api/admin/settings");
    const form = document.getElementById("content-form");
    ["siteName", "siteTagline", "heroHeadline", "heroSubtext", "closedStoreMessage", "whatsappNumber", "supportPhone", "verificationNumber", "membershipFeeGhs"].forEach((key) => {
      if (form.elements[key]) form.elements[key].value = currentSettings[key] ?? (key === "membershipFeeGhs" ? 50 : "");
    });
  }

  contentPanel.addEventListener("click", (event) => {
    if (event.target.matches("[data-content-refresh]")) loadContent().catch((error) => { document.getElementById("content-error").textContent = error.message; });
  });

  document.getElementById("content-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const message = document.getElementById("content-error");
    const values = Object.fromEntries(new FormData(form));
    try {
      // Send the full settings object so untouched fields (theme, description) are preserved.
      const saved = await api("/api/admin/settings", { method: "PUT", body: JSON.stringify({ ...currentSettings, ...values, membershipFeeGhs: Number(values.membershipFeeGhs) }) });
      currentSettings = saved;
      message.textContent = "Saved. Reload the storefront to see the changes.";
    } catch (error) {
      message.textContent = error.message;
    }
  });

  // ---- Load when the dashboard is shown --------------------------------------
  let loaded = false;
  const loadWhenVisible = () => {
    if (loaded || dashboard.hidden) return;
    loaded = true;
    loadNotes().catch((error) => { document.getElementById("note-error").textContent = error.message; });
    loadContent().catch((error) => { document.getElementById("content-error").textContent = error.message; });
  };
  new MutationObserver(loadWhenVisible).observe(dashboard, { attributes: true, attributeFilter: ["hidden"] });
  loadWhenVisible();
})();
