const assert = require("node:assert/strict");
const { test } = require("node:test");

const { parseImageDataUrl } = require("./imageUpload");

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const OPTIONS = {
  maxBytes: 1024,
  unsupportedMessage: "unsupported",
  tooLargeMessage: "too large",
  invalidMessage: "invalid"
};

test("a real PNG data URL is accepted and reports its type", () => {
  const dataUrl = `data:image/png;base64,${PNG_BYTES.toString("base64")}`;
  const result = parseImageDataUrl(dataUrl, OPTIONS);
  assert.equal(result.contentType, "image/png");
  assert.equal(result.ext, "png");
  assert.deepEqual(result.buffer, PNG_BYTES);
});

test("a file that claims to be a PNG but is not one is refused", () => {
  const dataUrl = `data:image/png;base64,${Buffer.from("<html>not an image</html>").toString("base64")}`;
  assert.throws(() => parseImageDataUrl(dataUrl, OPTIONS), (error) => error.statusCode === 400 && error.message === "invalid");
});

test("non-image types and malformed URLs are refused as unsupported", () => {
  assert.throws(() => parseImageDataUrl("data:text/html;base64,PGh0bWw=", OPTIONS), (error) => error.message === "unsupported");
  assert.throws(() => parseImageDataUrl("not a data url", OPTIONS), (error) => error.message === "unsupported");
});

test("oversized images are refused", () => {
  const big = Buffer.alloc(2048, 0);
  big.set(PNG_BYTES.subarray(0, 8), 0);
  const dataUrl = `data:image/png;base64,${big.toString("base64")}`;
  assert.throws(() => parseImageDataUrl(dataUrl, OPTIONS), (error) => error.message === "too large");
});
