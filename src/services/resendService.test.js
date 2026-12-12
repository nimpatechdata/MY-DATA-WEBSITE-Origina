const test = require("node:test");
const assert = require("node:assert/strict");
const { sendEmail, escapeHtml } = require("./resendService");

function withEnv(values, fn) {
  const previous = {};
  for (const key of Object.keys(values)) {
    previous[key] = process.env[key];
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const key of Object.keys(values)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, options) => {
    calls.push({ url, options });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fn, calls };
}

test("sendEmail posts to Resend with the API key and sender", async () => {
  await withEnv({ RESEND_API_KEY: "re_test", RESEND_FROM: "NImpatech <hello@example.com>" }, async () => {
    const { fn, calls } = fakeFetch(200, { id: "email_1" });
    const result = await sendEmail({ to: "buyer@example.com", subject: "Hi", text: "t", html: "<p>h</p>" }, fn);
    assert.equal(result.id, "email_1");
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[0].options.headers.Authorization, "Bearer re_test");
    const sent = JSON.parse(calls[0].options.body);
    assert.deepEqual(sent.to, ["buyer@example.com"]);
    assert.equal(sent.from, "NImpatech <hello@example.com>");
  });
});

test("sendEmail surfaces Resend errors with their status code", async () => {
  await withEnv({ RESEND_API_KEY: "re_test", RESEND_FROM: "hello@example.com" }, async () => {
    const { fn } = fakeFetch(429, { name: "rate_limit_exceeded", message: "Too many requests" });
    await assert.rejects(
      () => sendEmail({ to: "a@example.com", subject: "s", text: "t", html: "h" }, fn),
      (error) => error.statusCode === 429 && error.message === "Too many requests"
    );
  });
});

test("sendEmail refuses to run without configuration", async () => {
  await withEnv({ RESEND_API_KEY: undefined, RESEND_FROM: undefined }, async () => {
    const { fn, calls } = fakeFetch(200, {});
    await assert.rejects(
      () => sendEmail({ to: "a@example.com", subject: "s", text: "t", html: "h" }, fn),
      (error) => error.statusCode === 503
    );
    assert.equal(calls.length, 0);
  });
});

test("escapeHtml protects reset links in attributes", () => {
  assert.equal(escapeHtml('a"b&c'), "a&quot;b&amp;c");
});
