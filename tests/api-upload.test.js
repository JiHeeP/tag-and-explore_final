// 실행: node --test tests/*.test.js
// 네트워크 없이 업로드 API와 360° 이미지 프록시의 접근 제한을 확인한다.
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { beforeEach, test } = require("node:test");

Object.assign(process.env, {
  R2_ACCOUNT_ID: "acct",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET: "bucket",
  R2_PUBLIC_BASE_URL: "https://files.example.com",
});

const upload = require("../api/upload");
const uploadUrl = require("../api/upload-url");
const panoImage = require("../api/pano-image");

const USER_ID = "11111111-2222-3333-4444-555555555555";
let r2Puts;
let upstreamType;

beforeEach(() => {
  r2Puts = [];
  upstreamType = "image/jpeg";
  global.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/auth/v1/user")) {
      const ok = init.headers.Authorization === "Bearer good";
      return new Response(JSON.stringify(ok ? { id: USER_ID } : {}), { status: ok ? 200 : 401 });
    }
    if (url.includes("r2.cloudflarestorage.com")) {
      r2Puts.push(url);
      return new Response("");
    }
    return new Response("image-bytes", { headers: { "content-type": upstreamType } });
  };
});

async function call(handler, { method = "POST", token, body, query }) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  Object.assign(req, { method, query, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const headers = {};
  let sent = "";
  const res = { statusCode: 200, setHeader: (name, value) => (headers[name.toLowerCase()] = value), end: (data) => (sent = data) };
  await handler(req, res);
  return { status: res.statusCode, headers, json: () => JSON.parse(sent) };
}

const png = { contentType: "image/png", base64: Buffer.from("png").toString("base64") };

test("로그인하지 않았거나 토큰이 틀리면 업로드할 수 없다", async () => {
  for (const token of [undefined, "bad"]) {
    assert.equal((await call(upload, { token, body: png })).status, 401);
    assert.equal((await call(uploadUrl, { token, body: { contentType: "image/png", size: 10 } })).status, 401);
  }
  assert.equal(r2Puts.length, 0);
});

test("로그인하면 사용자 폴더에 올라가고 확장자는 파일 이름이 아니라 형식을 따른다", async () => {
  const result = await call(upload, { token: "good", body: { ...png, fileName: "evil.html" } });
  assert.equal(result.status, 200);
  assert.match(result.json().url, new RegExp(`^https://files\\.example\\.com/uploads/${USER_ID}/\\d{4}-\\d\\d-\\d\\d/[0-9a-f-]+\\.png$`));
  assert.equal(r2Puts.length, 1);
});

test("SVG와 알 수 없는 형식은 거절한다", async () => {
  for (const contentType of ["image/svg+xml", "application/octet-stream", "text/html", ""]) {
    assert.equal((await call(upload, { token: "good", body: { ...png, contentType } })).status, 400);
    assert.equal((await call(uploadUrl, { token: "good", body: { contentType, size: 10 } })).status, 400);
  }
});

test("직접 업로드 주소는 파일 크기를 서명에 포함하고 100MB를 넘으면 거절한다", async () => {
  const ok = await call(uploadUrl, { token: "good", body: { contentType: "model/gltf-binary", size: 5000000 } });
  assert.equal(ok.status, 200);
  assert.equal(new URL(ok.json().uploadUrl).searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");
  const tooBig = await call(uploadUrl, { token: "good", body: { contentType: "image/png", size: 101 * 1024 * 1024 } });
  assert.equal(tooBig.status, 413);
});

test("360° 프록시는 사진만 내보내고 SVG는 막는다", async () => {
  const query = { url: "https://files.example.com/uploads/a.jpg" };
  const ok = await call(panoImage, { method: "GET", query });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  upstreamType = "image/svg+xml; charset=utf-8";
  assert.equal((await call(panoImage, { method: "GET", query })).status, 415);
});
