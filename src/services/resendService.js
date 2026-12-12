// Sends transactional email through Resend's HTTP API.
const RESEND_ENDPOINT = "https://api.resend.com/emails";

function isConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

async function sendEmail({ to, subject, text, html }, fetchImpl = fetch) {
  if (!isConfigured()) {
    const error = new Error("Email is not configured. Add RESEND_API_KEY and RESEND_FROM in Vercel.");
    error.statusCode = 503;
    throw error;
  }

  const response = await fetchImpl(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM,
      to: [to],
      subject,
      text,
      html
    })
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.message || `Resend responded with status ${response.status}.`);
    error.statusCode = response.status;
    error.resendName = body.name || null;
    throw error;
  }
  return { id: body.id || null };
}

module.exports = { isConfigured, sendEmail, escapeHtml };
