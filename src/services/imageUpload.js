// Shared image upload checks. Used by banners and sub-agent store logos.
// The declared MIME type is never trusted on its own: the file's magic bytes must match.

const IMAGE_TYPES = {
  "image/png": { ext: "png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  "image/jpeg": { ext: "jpg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/webp": { ext: "webp", test: (b) => b.length > 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP" },
  "image/gif": { ext: "gif", test: (b) => b.length > 6 && ["GIF87a", "GIF89a"].includes(b.subarray(0, 6).toString("ascii")) },
  "image/heic": { ext: "heic", test: (b) => isIsoBrand(b, ["heic", "heix", "heim", "heis", "mif1", "msf1"]) },
  "image/heif": { ext: "heif", test: (b) => isIsoBrand(b, ["heif", "mif1", "msf1"]) },
  "image/avif": { ext: "avif", test: (b) => isIsoBrand(b, ["avif", "avis"]) }
};

// HEIC/HEIF/AVIF are ISO-BMFF containers: bytes 4-8 read "ftyp" and the brand follows.
function isIsoBrand(buffer, brands) {
  return buffer.length > 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp" && brands.includes(buffer.subarray(8, 12).toString("ascii"));
}

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Accepts a base64 data URL and returns the decoded bytes plus the verified type.
// Throws a 400 error for anything that is not a real image within the size limit.
function parseImageDataUrl(dataUrl, { maxBytes, unsupportedMessage, tooLargeMessage, invalidMessage }) {
  const match = String(dataUrl || "").match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  const declared = match ? match[1].toLowerCase() : "";
  if (!match || !IMAGE_TYPES[declared]) throw httpError(unsupportedMessage, 400);
  const type = IMAGE_TYPES[declared];
  const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!buffer.length) throw httpError("The image is empty.", 400);
  if (buffer.length > maxBytes) throw httpError(tooLargeMessage, 400);
  if (!type.test(buffer)) throw httpError(invalidMessage, 400);
  return { buffer, contentType: declared, ext: type.ext };
}

module.exports = { parseImageDataUrl, httpError };
