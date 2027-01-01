// 작품 내보내기·불러오기의 검사와 변환. 네트워크와 DB를 쓰지 않는다.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { before, test } = require("node:test");
const { isAllowedMimeType, MAX_DIRECT_UPLOAD_BYTES } = require("../api/r2");

let lib;
before(async () => {
  lib = await import("../source-restored/src/lib/projectFile.js");
});

const rules = {
  isUploadable: (file) => isAllowedMimeType(file.type),
  isModel: (file) => file.type.startsWith("model/"),
  minBytes: 1024,
  maxBytes: MAX_DIRECT_UPLOAD_BYTES,
};
const photo = (name, extra = {}) => ({ name, type: "image/jpeg", size: 50_000, ...extra });
const hotspot = (extra = {}) => ({ contentType: "text", title: "점", x: 10, y: 20, ...extra });
const scene = (id, extra = {}) => ({ id, name: id, backgroundType: "image", imageUrl: `https://files.example.com/${id}.jpg`, hotspots: [], ...extra });
const project = (scenes, extra = {}) => ({ formatVersion: 1, name: "시험 작품", scenes, ...extra });
const withHotspot = (extra) => project([scene("a", { hotspots: [hotspot(extra)] })]);
const check = (data, files = []) => lib.checkProjectFile(data, files, rules);

function assertError(data, pattern, files) {
  const { errors } = check(data, files);
  assert.ok(errors.some((message) => pattern.test(message)), `${pattern} 오류가 없음: ${JSON.stringify(errors)}`);
}

// ID는 새로 만들어지므로, 비교할 때는 장면 순서로 바꾼다.
function comparable({ name, scenes }) {
  const order = new Map(scenes.map((item, index) => [item.id, index]));
  return {
    name,
    scenes: scenes.map(({ id, ...item }) => ({
      ...item,
      hotspots: item.hotspots.map(({ id: _id, ...spot }) => ({
        ...spot,
        targetSceneId: spot.targetSceneId ? order.get(spot.targetSceneId) : null,
        mediaItems: spot.mediaItems.map(({ id: _mediaId, ...media }) => media),
      })),
    })),
  };
}

test("형식 설명서의 예시가 검사를 통과하고 작품이 된다", () => {
  const doc = readFileSync(path.join(__dirname, "../docs/PROJECT_FORMAT.md"), "utf8");
  const { data, errors: parseErrors } = lib.parseProjectJson(doc.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(parseErrors, []);
  const result = check(data, ["gate.jpg", "yard.jpg", "roof.jpg"].map((name) => photo(name)));
  assert.deepEqual(result.errors, []);
  const built = lib.buildProject(data, new Map(result.uploads.map(({ key, file }) => [key, `https://files.example.com/${file.name}`])));
  assert.equal(built.scenes[0].imageUrl, "https://files.example.com/gate.jpg");
  assert.equal(built.scenes[1].hotspots[0].mediaItems[0].url, "https://files.example.com/roof.jpg");
  assert.equal(built.scenes[0].hotspots[1].targetSceneId, built.scenes[1].id);
  assert.equal(built.scenes[0].hotspots[0].quiz.enabled, true);
  assert.notEqual(built.scenes[0].id, "gate");
});

test("설명서에 적은 상한이 코드와 같다", () => {
  const doc = readFileSync(path.join(__dirname, "../docs/PROJECT_FORMAT.md"), "utf8");
  assert.ok(doc.includes(`1~${lib.LIMITS.scenes}개`));
  assert.ok(doc.includes(`0~${lib.LIMITS.hotspotsPerScene}개`));
  assert.ok(doc.includes(`${lib.LIMITS.galleryImages}장까지`));
});

const savedScenes = () => {
  const base = { title: "점", description: "", icon: "info", markerColor: "#7c3aed", markerMode: "icon", markerNumber: 1, mediaType: "none", targetSceneId: null, mediaItems: [] };
  const quiz = { enabled: true, type: "choice", question: "?", answers: [], choices: ["가", "", "나"], correctIndex: 2, hint: "힌트" };
  return [
    scene("a", {
      settings: { intro: "안내", sequential: false },
      hotspots: [
        { ...base, id: "1", x: 1.5, y: 2.5, contentType: "text", quiz },
        { ...base, id: "2", x: 3, y: 4, icon: "video", contentType: "scene", targetSceneId: "b" },
        { ...base, id: "3", x: 5, y: 6, contentType: "gallery", mediaItems: [{ id: "m", type: "image", url: "https://files.example.com/g.jpg", caption: "설명" }] },
        { ...base, id: "4", x: 5, y: 60, contentType: "embed", embedCode: '<iframe src="https://example.com/a?b=1&amp;c=2"></iframe>' },
        { ...base, id: "5", x: 9, y: 60, contentType: "text", quiz: { ...quiz, enabled: false, choices: ["", ""], correctIndex: null } },
      ],
    }),
    scene("b", { backgroundType: "360", hotspots: [{ ...base, id: "1", x: 99, y: 50, contentType: "scene", targetSceneId: "a" }] }),
    scene("c", { backgroundType: "glb", hotspots: [{ ...base, id: "1", x: 40, y: 50, worldX: 0.1, worldY: -0.2, worldZ: 1, contentType: "video", mediaUrl: "https://youtu.be/abc" }] }),
    scene("d", {
      backgroundType: "streetview",
      imageUrl: "google-streetview:PANO",
      sourceProvider: "google_streetview_dynamic",
      sourceLat: 37.5, sourceLng: 127, sourceHeading: 10, sourcePitch: 0, sourceFov: 90, sourcePanoId: "PANO",
      hotspots: [{ ...base, id: "1", x: 40, y: 50, streetHeading: 20, streetPitch: -3, streetPanoId: "PANO", contentType: "text" }],
    }),
  ];
};

test("내보낸 파일을 다시 불러오면 내용은 같고 ID는 모두 새것이다", () => {
  const original = { name: "원본", scenes: savedScenes() };
  const file = JSON.parse(JSON.stringify(lib.exportProject(original)));
  const { errors, uploads } = check(file);
  assert.deepEqual(errors, []);
  assert.deepEqual(uploads, []);
  const built = lib.buildProject(file);
  assert.deepEqual(comparable(built), comparable(original));
  const oldIds = new Set(["a", "b", "c", "d", "1", "2", "3", "4", "5", "m"]);
  built.scenes.forEach((item) => [item, ...item.hotspots].forEach(({ id }) => assert.ok(!oldIds.has(id))));
});

test("쓰다 만 작품도 내보내고 다시 불러올 수 있다", () => {
  const scenes = [
    scene("a", { hotspots: [{ contentType: "video", x: 1, y: 1 }, { contentType: "embed", x: 1, y: 9 }, { contentType: "gallery", x: 1, y: 20 }, { contentType: "scene", x: 1, y: 40 }] }),
    scene("b", { imageUrl: null }),
  ];
  const result = check(JSON.parse(JSON.stringify(lib.exportProject({ name: "", scenes }))));
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 5);
});

test("내보낸 파일에 주인·조회 수·API 키가 없다", () => {
  const key = `AIza${"x".repeat(35)}`;
  const photoUrl = `https://maps.googleapis.com/maps/api/streetview?size=640x360&pano=P&key=${key}`;
  const text = JSON.stringify(
    lib.exportProject({
      name: "지도",
      ownerId: "owner-1",
      viewCount: 7,
      email: "teacher@example.com",
      scenes: [
        scene("a", {
          ownerId: "owner-1",
          imageUrl: photoUrl,
          sourceImageUrl: photoUrl,
          hotspots: [
            hotspot({ contentType: "embed", userId: "owner-1", embedCode: `<iframe src="https://www.google.com/maps/embed/v1/place?key=${key}&amp;q=Seoul"></iframe>` }),
            hotspot({ description: `키 ${key} 메모`, link: "https://example.com/?key=keep&a=1" }),
          ],
        }),
      ],
    }),
  );
  for (const secret of ["AIza", "owner-1", "viewCount", "teacher@example.com"]) assert.ok(!text.includes(secret), secret);
  const exported = JSON.parse(text);
  assert.equal(exported.scenes[0].imageUrl, "https://maps.googleapis.com/maps/api/streetview?size=640x360&pano=P");
  assert.equal(exported.scenes[0].hotspots[0].embedCode, '<iframe src="https://www.google.com/maps/embed/v1/place?q=Seoul"></iframe>');
  assert.equal(exported.scenes[0].hotspots[1].link, "https://example.com/?key=keep&a=1");
  assert.ok(check(exported).warnings.some((message) => /정지 사진/.test(message)));
});

test("형식 버전이 없거나 모르는 버전이면 거절한다", () => {
  assertError({ name: "a", scenes: [scene("a")] }, /형식 버전.*없어요/);
  assertError(project([scene("a")], { formatVersion: 2 }), /모르는 형식 버전.*2/);
  assertError(project([scene("a")], { formatVersion: "1" }), /모르는 형식 버전/);
  assertError([], /모양이 아니에요/);
  assert.equal(lib.parseProjectJson("{ 깨짐").errors.length, 1);
  assert.deepEqual(lib.parseProjectJson("\uFEFF{}").errors, []);
});

test("필수 항목이 빠지면 어느 장면인지 알려 준다", () => {
  assertError(project([scene("a")], { name: " " }), /작품 이름/);
  assertError(project([]), /장면\(scenes\)이 하나도/);
  const without = (field) => project([scene("a"), { ...scene("b"), [field]: undefined }]);
  assertError(without("id"), /^2번 장면: 장면 ID/);
  assertError(without("backgroundType"), /^2번 장면: 배경 종류/);
  assertError(without("imageUrl"), /^2번 장면: 배경 사진/);
  assertError(without("hotspots"), /^2번 장면: 핫스팟 목록/);
  assertError(project([scene("a", { imageUrl: null })]), /첫 장면에는 배경/);
  assertError(project([scene("a"), scene("a")]), /^2번 장면: 장면 ID "a"/);
  assertError(withHotspot({ contentType: undefined }), /^1번 장면 1번 핫스팟\(점\): 핫스팟 종류/);
  assertError(withHotspot({ contentType: "video" }), /mediaUrl/);
  assertError(withHotspot({ contentType: "embed" }), /embedCode/);
  assertError(withHotspot({ contentType: "gallery" }), /mediaItems/);
  assertError(withHotspot({ contentType: "gallery", mediaItems: [{}] }), /1번 사진: .*url/);
  assertError(project([scene("a", { backgroundType: "streetview", imageUrl: undefined })]), /Street View 위치/);
});

test("모르는 배경 종류와 핫스팟 종류를 거절한다", () => {
  assertError(project([scene("a", { backgroundType: "video" })]), /모르는 배경 종류/);
  assertError(project([scene("a", { backgroundType: 360 })]), /모르는 배경 종류/);
  assertError(withHotspot({ contentType: "quiz" }), /모르는 핫스팟 종류/);
});

test("없는 장면으로 가는 문을 거절한다", () => {
  assertError(withHotspot({ contentType: "scene", targetSceneId: "nowhere" }), /없는 장면으로 가는 문/);
  assertError(withHotspot({ contentType: "scene" }), /이동할 장면\(targetSceneId\)이 없어요/);
});

test("잘못된 문제를 거절한다", () => {
  const choice = (extra) => withHotspot({ quiz: { type: "choice", choices: ["가", "나"], correctIndex: 0, ...extra } });
  assert.deepEqual(check(choice()).errors, []);
  assert.deepEqual(check(choice({ choices: ["1", "2", "3", "4", "5"], correctIndex: 4 })).errors, []);
  assertError(choice({ choices: ["가"] }), /보기는 2~5개.*1개/);
  assertError(choice({ choices: ["가", " "] }), /보기는 2~5개/);
  assertError(choice({ choices: ["1", "2", "3", "4", "5", "6"] }), /보기는 2~5개.*6개/);
  assertError(choice({ correctIndex: 2 }), /정답이 보기에 없어요/);
  assertError(choice({ correctIndex: undefined }), /정답이 보기에 없어요/);
  assertError(choice({ choices: ["가", "나", ""], correctIndex: 2 }), /정답이 보기에 없어요/);
  assertError(withHotspot({ quiz: { type: "short", answers: [" "] } }), /단답형 정답.*비어/);
  assertError(withHotspot({ quiz: { question: "?" } }), /단답형 정답.*비어/);
  assertError(withHotspot({ quiz: { type: "essay" } }), /모르는 문제 유형/);
  assert.deepEqual(check(withHotspot({ quiz: { type: "short", answers: [7] } })).errors, []);
});

test("파일 이름으로 가리킨 사진이 없으면 거절한다", () => {
  const data = project([scene("a"), scene("b"), scene("c", { imageUrl: "sungnyemun.jpg" })]);
  assertError(data, /^3번 장면: 사진 sungnyemun\.jpg 파일이 없어요/);
  assert.deepEqual(check(data, [photo("Sungnyemun.JPG")]).errors, []);
  assertError(data, /여러 개 골랐어요/, [photo("sungnyemun.jpg"), photo("SUNGNYEMUN.jpg")]);
  assert.deepEqual(check(project([scene("a", { imageUrl: "숭례문.jpg" })]), [photo("숭례문.jpg".normalize("NFD"))]).errors, []);
});

test("http(s)가 아닌 주소를 거절한다", () => {
  const bad = ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "ftp://a.com/x", "blob:https://a.com/1", "//a.com/x", "https:a.com"];
  for (const url of bad) {
    assertError(project([scene("a", { imageUrl: url })]), /https:\/\//);
    assertError(withHotspot({ contentType: "gallery", mediaItems: [{ url }] }), /https:\/\//);
    assertError(withHotspot({ contentType: "video", mediaUrl: url }), /영상 주소/);
    assertError(withHotspot({ contentType: "embed", embedCode: url }), /임베드 주소/);
    assertError(withHotspot({ contentType: "embed", embedCode: `<iframe src="${url}"></iframe>` }), /임베드 주소/);
    assertError(withHotspot({ link: url }), /링크 주소/);
  }
  assertError(withHotspot({ contentType: "embed", embedCode: '<iframe src="https://a.com"></iframe><iframe src=javascript:1></iframe>' }), /임베드 주소/);
  assertError(withHotspot({ contentType: "embed", embedCode: "<script>1</script>" }), /찾지 못했어요/);
  assert.deepEqual(check(withHotspot({ contentType: "embed", embedCode: "https://a.com/x" })).errors, []);
});

test("파일 형식과 크기는 기존 업로드 규칙을 따른다", () => {
  const data = (name, backgroundType = "image") => project([scene("a", { imageUrl: name, backgroundType })]);
  assertError(data("a.svg"), /올릴 수 없는 형식/, [photo("a.svg", { type: "image/svg+xml" })]);
  assertError(data("a.heic"), /올릴 수 없는 형식/, [photo("a.heic", { type: "image/heic" })]);
  assertError(data("a.heic"), /올릴 수 없는 형식/, [photo("a.heic", { type: "" })]);
  assertError(data("a.jpg"), /너무 커요.*100MB/, [photo("a.jpg", { size: 100 * 1024 * 1024 + 1 })]);
  assert.deepEqual(check(data("a.jpg"), [photo("a.jpg", { size: 100 * 1024 * 1024 })]).errors, []);
  assertError(data("a.jpg"), /너무 작아요/, [photo("a.jpg", { size: 10 })]);
  assertError(data("a.jpg", "glb"), /3D 모델.*필요/, [photo("a.jpg")]);
  assertError(data("a.glb"), /사진 파일이 필요/, [photo("a.glb", { type: "model/gltf-binary" })]);
  assert.deepEqual(check(data("a.glb", "glb"), [photo("a.glb", { type: "model/gltf-binary" })]).errors, []);
});

test("main.jsx의 허용 형식이 api/r2.js와 같다", () => {
  const source = readFileSync(path.join(__dirname, "../source-restored/src/main.jsx"), "utf8");
  const types = source.match(/UPLOADABLE_TYPES = new Set\(\[([\s\S]*?)\]\)/)[1].match(/"[^"]+"/g).map((item) => item.slice(1, -1));
  assert.equal(types.length, 8);
  types.forEach((type) => assert.ok(isAllowedMimeType(type), type));
});

test("장면·핫스팟·갤러리 상한을 넘으면 거절한다", () => {
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  const { scenes, hotspotsPerScene, galleryImages } = lib.LIMITS;
  assert.deepEqual(check(project(many(scenes, (index) => scene(`s${index}`)))).errors, []);
  assertError(project(many(scenes + 1, (index) => scene(`s${index}`))), /장면은 50개까지/);
  assertError(project([scene("a", { hotspots: many(hotspotsPerScene + 1, () => hotspot()) })]), /200개까지/);
  const media = many(galleryImages + 1, (index) => ({ url: `https://a.com/${index}.jpg` }));
  assertError(withHotspot({ contentType: "gallery", mediaItems: media }), /50장까지/);
});

test("잘못된 위치를 거절한다", () => {
  assertError(withHotspot({ x: 101 }), /x 값은 0부터 100/);
  assertError(withHotspot({ x: "10" }), /x 값은/);
  assertError(withHotspot({ y: undefined }), /둘 다/);
  assertError(withHotspot({ worldX: 1 }), /worldX, worldY, worldZ/);
  assertError(withHotspot({ streetHeading: 1 }), /streetHeading, streetPitch/);
  assert.ok(check(project([scene("a", { hotspots: [hotspot({ x: 0.2, y: 0.3 }), hotspot({ x: 0.5, y: 0.9 })] })])).warnings.some((message) => /0~1이 아니라/.test(message)));
});

test("위치 없는 핫스팟을 서로 겹치지 않게 놓는다", () => {
  for (const backgroundType of ["image", "360", "glb", "streetview"]) {
    for (const count of [3, lib.LIMITS.hotspotsPerScene - 1]) {
      const loose = Array.from({ length: count }, () => ({ contentType: "text" }));
      const data = project([scene("a", { backgroundType, imageUrl: backgroundType === "streetview" ? undefined : "https://a.com/x", sourceLat: 1, sourceLng: 1, hotspots: [hotspot({ x: 5, y: 6 }), ...loose] })]);
      const { errors, warnings } = check(data);
      assert.deepEqual(errors, []);
      assert.ok(warnings.some((message) => message.includes(`위치가 없는 핫스팟 ${count}개`)));
      const spots = lib.buildProject(data).scenes[0].hotspots;
      assert.deepEqual([spots[0].x, spots[0].y], [5, 6]);
      assert.equal(new Set(spots.map(({ x, y }) => `${x},${y}`)).size, count + 1);
      spots.forEach(({ x, y }) => assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100));
      if (count === 3) {
        spots.forEach((a, i) => spots.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= 3 || Math.abs(a.y - b.y) >= 4)));
      }
    }
  }
});

test("같은 사진은 쓰임새마다 한 번만 올리고, 쓰지 않는 파일은 올리지 않는다", () => {
  const data = project([
    scene("a", { imageUrl: "a.jpg", hotspots: [hotspot({ contentType: "gallery", mediaItems: [{ url: "a.jpg" }, { url: "img/a.jpg" }] })] }),
    scene("b", { imageUrl: "a.jpg" }),
  ]);
  const { uploads, warnings } = check(data, [photo("a.jpg"), photo("unused.jpg")]);
  assert.deepEqual(uploads.map(({ use }) => use), ["image", "gallery"]);
  assert.ok(warnings.some((message) => message.includes("unused.jpg")));
});

test("모르는 항목은 알리고 빼며, Street View 배경 주소를 채운다", () => {
  const data = project([scene("a", { backgroundType: "streetview", imageUrl: undefined, sourceLat: 37.5, sourceLng: 127, ownerId: "x", hotspots: [hotspot({ onclick: "x", quiz: { answers: ["1"] } })] })]);
  const { errors, warnings } = check(data);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((message) => /모르는 항목.*ownerId.*onclick/.test(message)));
  const [built] = lib.buildProject(data).scenes;
  assert.equal(built.imageUrl, "google-streetview:37.5,127");
  assert.equal(built.sourceProvider, "google_streetview_dynamic");
  assert.equal(built.ownerId, undefined);
  assert.equal(built.hotspots[0].onclick, undefined);
  assert.equal(built.hotspots[0].icon, "key");
});
