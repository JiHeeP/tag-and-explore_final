const {
  MAX_PROXY_UPLOAD_BYTES,
  createObjectKey,
  getPublicUrl,
  isAllowedMimeType,
  putObjectToR2,
} = require("./r2");
const { requireAuthenticatedUser } = require("./maps-auth");

function json(res, statusCode, body) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_PROXY_UPLOAD_BYTES * 1.4) throw new Error("Upload is too large");
  }
  return JSON.parse(raw || "{}");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { error: "Method not allowed" });
  }

  try {
    const user = await requireAuthenticatedUser(req);
    const body = await readJsonBody(req);
    const contentType = typeof body.contentType === "string" ? body.contentType : "";
    const base64 = typeof body.base64 === "string" ? body.base64 : "";

    if (!base64) return json(res, 400, { error: "Missing file data" });
    if (!isAllowedMimeType(contentType)) return json(res, 400, { error: "Unsupported file type" });

    const fileBuffer = Buffer.from(base64, "base64");
    if (!fileBuffer.length) return json(res, 400, { error: "Empty file" });
    if (fileBuffer.length > MAX_PROXY_UPLOAD_BYTES) return json(res, 413, { error: "Upload is too large" });

    const key = createObjectKey(user.id, contentType);

    await putObjectToR2({ key, body: fileBuffer, contentType });

    return json(res, 200, {
      key,
      url: getPublicUrl(key),
    });
  } catch (error) {
    return json(res, error.statusCode || 500, { error: error instanceof Error ? error.message : "Upload failed" });
  }
};
