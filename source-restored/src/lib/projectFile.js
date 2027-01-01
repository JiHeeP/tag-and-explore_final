// 작품 파일(JSON) 내보내기·불러오기의 검사와 변환. 화면·네트워크를 쓰지 않아 tests/에서 바로 시험한다.
// 형식 설명은 docs/PROJECT_FORMAT.md. 여기 규칙이나 상한을 바꾸면 그 문서도 함께 바꾼다.
import { STREETVIEW_BACKGROUND_TYPE, STREETVIEW_DYNAMIC_PROVIDER } from "./streetview.js";

export const FORMAT_VERSION = 1;
export const LIMITS = { scenes: 50, hotspotsPerScene: 200, galleryImages: 50, jsonBytes: 5 * 1024 * 1024 };

const BACKGROUND_TYPES = ["image", "360", "glb", STREETVIEW_BACKGROUND_TYPE];
const CONTENT_TYPES = ["text", "video", "embed", "gallery", "scene"];
const ICONS = ["info", "link", "sparkle", "target", "door", "key"];
const STREETVIEW_URL_PREFIX = "google-streetview:";

const SOURCE_TEXT_FIELDS = ["sourceProvider", "sourceQuery", "sourcePanoId", "sourceImageUrl", "sourceCopyright"];
const SOURCE_NUMBER_FIELDS = ["sourceLat", "sourceLng", "sourceHeading", "sourcePitch", "sourceFov"];
const SCENE_FIELDS = ["id", "name", "backgroundType", "imageUrl", "hotspots", "settings", ...SOURCE_TEXT_FIELDS, ...SOURCE_NUMBER_FIELDS];
const SETTING_FIELDS = ["sequential", "intro"];
const WORLD_FIELDS = ["worldX", "worldY", "worldZ"];
const STREET_FIELDS = ["streetHeading", "streetPitch"];
const HOTSPOT_TEXT_FIELDS = ["title", "description", "icon", "markerColor", "markerMode", "mediaType", "mediaUrl", "link", "embedCode", "streetPanoId"];
const HOTSPOT_FIELDS = [
  "id", "x", "y", ...WORLD_FIELDS, ...STREET_FIELDS, ...HOTSPOT_TEXT_FIELDS,
  "markerNumber", "contentType", "targetSceneId", "mediaItems", "quiz",
];
const MEDIA_FIELDS = ["id", "type", "url", "caption"];
const QUIZ_FIELDS = ["enabled", "type", "question", "answers", "choices", "correctIndex", "hint"];

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isBlank = (value) => value == null || (typeof value === "string" && !value.trim());
const isScalar = (value) => typeof value === "string" || typeof value === "number";
const listOf = (value) => (Array.isArray(value) ? value : []);

function pick(source, fields) {
  const result = {};
  fields.forEach((field) => {
    if (source[field] !== undefined) result[field] = source[field];
  });
  return result;
}

// ---------- 내보내기 ----------

// Google 지도 주소에 붙은 API 키를 지운다. iframe 코드 안의 주소(&amp;)도 처리한다.
export function stripApiKeys(text) {
  if (typeof text !== "string") return text;
  return text
    .replace(/https?:\/\/[^\s"'<>]+/gi, (url) => {
      const isGoogleMaps = /^https?:\/\/(?:maps\.googleapis\.com|(?:www\.|maps\.)?google\.[a-z.]+\/maps|maps\.google\.)/i.test(url);
      if (!isGoogleMaps && !/=AIza/.test(url)) return url;
      const secret = isGoogleMaps ? /([?&])(?:amp;)?(?:key|signature)=[^&#]*/gi : /([?&])(?:amp;)?[^=&?#]+=AIza[^&#]*/g;
      return url
        .replace(secret, (_match, separator) => (separator === "?" ? "?" : ""))
        .replace(/\?&(?:amp;)?/, "?")
        .replace(/\?(?=#|$)/, "");
    })
    .replace(/AIza[0-9A-Za-z_-]{30,}/g, "");
}

function stripKeysDeep(value) {
  if (typeof value === "string") return stripApiKeys(value);
  if (Array.isArray(value)) return value.map(stripKeysDeep);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripKeysDeep(item)]));
  return value;
}

// 아는 항목만 옮겨 담는다. 주인 ID·조회 수 같은 값은 여기 이름이 없으므로 나가지 않는다.
export function exportProject({ name, scenes }) {
  return stripKeysDeep({
    formatVersion: FORMAT_VERSION,
    name: isBlank(name) ? "제목 없는 작품" : name,
    scenes: scenes.map((scene) => {
      const source = pick(scene, [...SOURCE_TEXT_FIELDS, ...SOURCE_NUMBER_FIELDS]);
      Object.keys(source).forEach((field) => source[field] == null && delete source[field]);
      return {
        ...pick(scene, ["id", "name", "backgroundType"]),
        imageUrl: scene.imageUrl || null,
        ...source,
        ...(isObject(scene.settings) && { settings: pick(scene.settings, SETTING_FIELDS) }),
        hotspots: listOf(scene.hotspots).map((hotspot) => {
          const item = pick(hotspot, HOTSPOT_FIELDS);
          item.mediaItems = listOf(hotspot.mediaItems).map((media) => pick(media, MEDIA_FIELDS));
          if (isObject(hotspot.quiz)) item.quiz = pick(hotspot.quiz, QUIZ_FIELDS);
          else delete item.quiz;
          // 비워 둔 칸도 "일부러 비움"으로 남겨, 다시 불러올 때 항목 누락으로 걸리지 않게 한다.
          if (item.contentType === "video") item.mediaUrl ??= "";
          if (item.contentType === "embed") item.embedCode ??= "";
          if (item.contentType === "scene") item.targetSceneId ??= null;
          return item;
        }),
      };
    }),
  });
}

export function exportFileName(name) {
  const safe = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${safe || "작품"}.json`;
}

// ---------- 불러오기: 검사 ----------

export function parseProjectJson(text) {
  try {
    return { data: JSON.parse(String(text).replace(/^\uFEFF/, "")), errors: [] };
  } catch {
    return { data: null, errors: ["JSON 파일을 읽을 수 없어요. 파일이 중간에 잘렸거나 쉼표·따옴표가 빠졌는지 확인해 주세요."] };
  }
}

// 맥에서 만든 한글 파일 이름은 자모가 풀려 있어(NFD) 그대로 비교하면 어긋난다. 폴더 이름과 대소문자는 무시한다.
function fileKey(name) {
  return String(name).trim().split(/[\\/]/).pop().normalize("NFC").toLowerCase();
}

const hasScheme = (value) => /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) || value.trim().startsWith("//");

function isHttpUrl(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) return false;
  try {
    return Boolean(new URL(value.trim()).hostname);
  } catch {
    return false;
  }
}

// 임베드 칸은 <iframe> 코드나 주소를 받는다. 코드이면 src 주소를 모두 꺼낸다.
function embedUrls(code) {
  const value = code.trim();
  if (!value.includes("<")) return [value];
  return [...value.matchAll(/<iframe\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map((match) => match[1] ?? match[2] ?? match[3]);
}

const uploadKey = (use, name) => `${use}:${fileKey(name)}`;
const isMissingPair = (item, fields) => fields.every((field) => item[field] == null);
const hasNumbers = (item, fields) => fields.every((field) => Number.isFinite(item[field]));
const anchorFields = (backgroundType) =>
  backgroundType === "glb" ? WORLD_FIELDS : backgroundType === STREETVIEW_BACKGROUND_TYPE ? STREET_FIELDS : null;

function isUnplaced(hotspot, backgroundType) {
  const anchor = anchorFields(backgroundType);
  return isMissingPair(hotspot, ["x", "y"]) && !(anchor && hasNumbers(hotspot, anchor));
}

// files: 함께 고른 파일(name, size, type). rules: 기존 업로드 규칙 { isUploadable(file), isModel(file), minBytes, maxBytes }.
// errors가 하나라도 있으면 아무것도 만들지 않아야 한다. uploads는 올릴 파일 목록이다.
export function checkProjectFile(data, files = [], rules = null) {
  const errors = [];
  const warnings = [];
  const uploads = new Map();
  const usedFiles = new Set();
  const unknownFields = new Set();
  const result = () => ({
    errors,
    warnings,
    uploads: [...uploads.values()],
    summary: {
      name: isObject(data) && !isBlank(data.name) ? String(data.name) : "",
      scenes: isObject(data) ? listOf(data.scenes).length : 0,
      hotspots: isObject(data) ? listOf(data.scenes).reduce((total, scene) => total + listOf(scene?.hotspots).length, 0) : 0,
    },
  });

  if (!isObject(data)) {
    errors.push("작품 파일의 모양이 아니에요. 형식 설명서의 예시처럼 { }로 시작해야 해요.");
    return result();
  }
  if (data.formatVersion == null) {
    errors.push(`형식 버전(formatVersion)이 없어요. 맨 위에 "formatVersion": ${FORMAT_VERSION} 을 넣어 주세요.`);
    return result();
  }
  if (data.formatVersion !== FORMAT_VERSION) {
    errors.push(`모르는 형식 버전이에요: ${JSON.stringify(data.formatVersion)}. 지금 읽을 수 있는 버전은 숫자 ${FORMAT_VERSION}이에요.`);
    return result();
  }

  const noteUnknown = (item, fields) => Object.keys(item).forEach((key) => !fields.includes(key) && unknownFields.add(key));
  const checkText = (item, fields, where) =>
    fields.forEach((field) => {
      if (item[field] != null && typeof item[field] !== "string") errors.push(`${where}: ${field} 값은 따옴표로 감싼 글자여야 해요.`);
    });
  const checkNumber = (item, field, min, max, where) => {
    const value = item[field];
    if (value != null && !(Number.isFinite(value) && value >= min && value <= max)) {
      errors.push(`${where}: ${field} 값은 ${min}부터 ${max} 사이 숫자여야 해요.`);
    }
  };
  const checkLink = (value, label, where) => {
    if (isBlank(value) || typeof value !== "string") return;
    if (!isHttpUrl(value)) errors.push(`${where}: ${label} 주소는 https:// 또는 http://로 시작해야 해요. (지금: ${value.slice(0, 60)})`);
  };
  // 그림·모델 칸: http(s) 주소이거나, 함께 고른 파일의 이름.
  const checkFileOrUrl = (value, use, where) => {
    if (typeof value !== "string") {
      errors.push(`${where}: 사진·모델은 주소나 파일 이름을 글자로 적어야 해요.`);
      return;
    }
    if (hasScheme(value)) {
      checkLink(value, use === "glb" ? "모델" : "사진", where);
      return;
    }
    const label = `${use === "glb" ? "모델" : "사진"} ${value}`;
    const matches = files.filter((file) => fileKey(file.name) === fileKey(value));
    matches.forEach((file) => usedFiles.add(file));
    if (!matches.length) {
      errors.push(`${where}: ${label} 파일이 없어요. JSON과 함께 골라 주세요.`);
      return;
    }
    if (matches.length > 1) {
      errors.push(`${where}: 이름이 ${value}인 파일을 여러 개 골랐어요. 하나만 골라 주세요.`);
      return;
    }
    const [file] = matches;
    if (!rules.isUploadable(file)) {
      errors.push(`${where}: ${label} 파일은 올릴 수 없는 형식이에요. 사진은 JPG·PNG·WebP·GIF·AVIF·BMP, 모델은 GLB·GLTF만 돼요.`);
    } else if (rules.isModel(file) !== (use === "glb")) {
      errors.push(`${where}: ${label} 파일은 여기에 쓸 수 없어요. ${use === "glb" ? "3D 모델(GLB·GLTF)" : "사진 파일"}이 필요해요.`);
    } else if (file.size > rules.maxBytes) {
      errors.push(`${where}: ${label} 파일이 너무 커요. 최대 ${Math.round(rules.maxBytes / 1024 / 1024)}MB까지 올릴 수 있어요.`);
    } else if (file.size < rules.minBytes) {
      errors.push(`${where}: ${label} 파일이 비었거나 너무 작아요. 1KB 이상이어야 해요.`);
    } else {
      uploads.set(uploadKey(use, value), { key: uploadKey(use, value), use, file });
    }
  };

  function checkQuiz(quiz, isDoor, where) {
    if (quiz == null) return;
    if (!isObject(quiz)) {
      errors.push(`${where}: 문제(quiz)의 모양이 잘못됐어요.`);
      return;
    }
    noteUnknown(quiz, QUIZ_FIELDS);
    checkText(quiz, ["question", "hint"], where);
    if (quiz.enabled != null && typeof quiz.enabled !== "boolean") errors.push(`${where}: 문제의 enabled는 true 또는 false여야 해요.`);
    if (quiz.type != null && !["short", "choice"].includes(quiz.type)) {
      errors.push(`${where}: 모르는 문제 유형이에요: ${JSON.stringify(quiz.type)}. short(단답형)나 choice(객관식)만 돼요.`);
      return;
    }
    for (const [field, label] of [["answers", "정답"], ["choices", "보기"]]) {
      if (quiz[field] != null && !(Array.isArray(quiz[field]) && quiz[field].every(isScalar))) {
        errors.push(`${where}: ${label}(${field})은 ["하나", "둘"]처럼 글자 목록이어야 해요.`);
        return;
      }
    }
    if (quiz.enabled === false) return; // 꺼 둔 문제는 쓰다 만 내용이 있어도 학생에게 나오지 않는다.
    if (isDoor) {
      warnings.push(`${where}: 장면 이동(문)에는 문제를 붙일 수 없어서 이 문제는 나오지 않아요.`);
      return;
    }
    if (quiz.type === "choice") {
      const choices = listOf(quiz.choices);
      const filled = choices.filter((choice) => !isBlank(choice)).length;
      if (filled < 2 || choices.length > 5) errors.push(`${where}: 객관식 보기는 2~5개여야 해요. (지금 ${choices.length > 5 ? choices.length : filled}개)`);
      if (!Number.isInteger(quiz.correctIndex) || isBlank(choices[quiz.correctIndex])) {
        errors.push(`${where}: 객관식 정답이 보기에 없어요. correctIndex는 첫 보기가 0, 둘째 보기가 1이에요.`);
      }
    } else if (!listOf(quiz.answers).some((answer) => !isBlank(answer))) {
      errors.push(`${where}: 단답형 정답(answers)이 비어 있어요.`);
    }
  }

  function checkPosition(hotspot, backgroundType, where) {
    if ((hotspot.x == null) !== (hotspot.y == null)) errors.push(`${where}: 위치는 x와 y를 둘 다 적거나 둘 다 빼야 해요.`);
    checkNumber(hotspot, "x", 0, 100, where);
    checkNumber(hotspot, "y", 0, 100, where);
    for (const fields of [WORLD_FIELDS, STREET_FIELDS]) {
      if (!isMissingPair(hotspot, fields) && !hasNumbers(hotspot, fields)) errors.push(`${where}: ${fields.join(", ")}는 모두 숫자로 적거나 모두 빼야 해요.`);
    }
    const anchor = anchorFields(backgroundType);
    return Boolean(anchor) && !isMissingPair(hotspot, ["x", "y"]) && isMissingPair(hotspot, anchor);
  }

  function checkHotspot(hotspot, scene, sceneIds, where) {
    noteUnknown(hotspot, HOTSPOT_FIELDS);
    checkText(hotspot, HOTSPOT_TEXT_FIELDS, where);
    if (hotspot.markerNumber != null && !Number.isFinite(hotspot.markerNumber)) errors.push(`${where}: markerNumber는 숫자여야 해요.`);
    if (!isBlank(hotspot.icon) && !ICONS.includes(hotspot.icon)) warnings.push(`${where}: 모르는 아이콘(${hotspot.icon})이라 기본 아이콘으로 보여요.`);

    const type = hotspot.contentType;
    if (isBlank(type)) errors.push(`${where}: 핫스팟 종류(contentType)가 없어요.`);
    else if (!CONTENT_TYPES.includes(type)) errors.push(`${where}: 모르는 핫스팟 종류예요: ${JSON.stringify(type)}. ${CONTENT_TYPES.join(", ")} 중 하나여야 해요.`);

    checkLink(hotspot.link, "링크", where);
    checkLink(hotspot.mediaUrl, "영상", where);
    if (typeof hotspot.embedCode === "string" && !isBlank(hotspot.embedCode)) {
      const urls = embedUrls(hotspot.embedCode);
      if (!urls.length) errors.push(`${where}: 임베드 코드에서 <iframe src="..."> 주소를 찾지 못했어요.`);
      urls.forEach((url) => checkLink(url || "(빈 주소)", "임베드", where));
      if (urls.some((url) => /^http:\/\//i.test(url))) warnings.push(`${where}: 임베드는 https:// 주소만 화면에 나와요.`);
    }
    if (type === "video") {
      if (hotspot.mediaUrl === undefined) errors.push(`${where}: 영상 주소(mediaUrl)가 없어요.`);
      else if (isBlank(hotspot.mediaUrl) && isBlank(hotspot.link)) warnings.push(`${where}: 영상 주소가 비어 있어요.`);
    }
    if (type === "embed") {
      if (hotspot.embedCode === undefined) errors.push(`${where}: 임베드 주소(embedCode)가 없어요.`);
      else if (isBlank(hotspot.embedCode)) warnings.push(`${where}: 임베드 주소가 비어 있어요.`);
    }

    if (hotspot.mediaItems != null && !Array.isArray(hotspot.mediaItems)) errors.push(`${where}: 갤러리 사진(mediaItems)은 [ ] 목록이어야 해요.`);
    else if (type === "gallery" && hotspot.mediaItems == null) errors.push(`${where}: 갤러리 사진(mediaItems)이 없어요.`);
    else if (type === "gallery" && !hotspot.mediaItems.length) warnings.push(`${where}: 갤러리에 사진이 없어요.`);
    const mediaItems = listOf(hotspot.mediaItems);
    if (mediaItems.length > LIMITS.galleryImages) errors.push(`${where}: 갤러리 사진은 ${LIMITS.galleryImages}장까지 넣을 수 있어요. (지금 ${mediaItems.length}장)`);
    else {
      mediaItems.forEach((media, index) => {
        const mediaWhere = `${where} ${index + 1}번 사진`;
        if (!isObject(media) || isBlank(media.url)) {
          errors.push(`${mediaWhere}: 사진 주소나 파일 이름(url)이 없어요.`);
          return;
        }
        noteUnknown(media, MEDIA_FIELDS);
        checkText(media, ["caption"], mediaWhere);
        checkFileOrUrl(media.url, "gallery", mediaWhere);
      });
    }

    if (type === "scene") {
      const target = hotspot.targetSceneId;
      if (target === undefined) errors.push(`${where}: 이동할 장면(targetSceneId)이 없어요.`);
      else if (isBlank(target)) warnings.push(`${where}: 이동할 장면을 아직 정하지 않은 문이에요.`);
      else if (!sceneIds.has(String(target))) errors.push(`${where}: 없는 장면으로 가는 문이에요. (targetSceneId: ${String(target).slice(0, 60)})`);
    }
    checkQuiz(hotspot.quiz, type === "scene", where);
    return checkPosition(hotspot, scene.backgroundType, where);
  }

  function checkBackground(scene, index, where) {
    const type = scene.backgroundType;
    if (isBlank(type)) {
      errors.push(`${where}: 배경 종류(backgroundType)가 없어요.`);
      return;
    }
    if (!BACKGROUND_TYPES.includes(type)) {
      errors.push(`${where}: 모르는 배경 종류예요: ${JSON.stringify(type)}. ${BACKGROUND_TYPES.map((item) => `"${item}"`).join(", ")} 중 하나여야 해요.`);
      return;
    }
    if (type === STREETVIEW_BACKGROUND_TYPE) {
      if (!isBlank(scene.imageUrl) && !String(scene.imageUrl).startsWith(STREETVIEW_URL_PREFIX)) {
        errors.push(`${where}: Street View 장면의 imageUrl은 빼 주세요. 위치는 sourceLat과 sourceLng로 적어요.`);
      }
      if (isBlank(scene.sourcePanoId) && !hasNumbers(scene, ["sourceLat", "sourceLng"])) {
        errors.push(`${where}: Street View 위치가 없어요. sourceLat(위도)과 sourceLng(경도)를 숫자로 적어 주세요.`);
      }
      return;
    }
    if (isBlank(scene.imageUrl)) {
      if (index === 0) errors.push(`${where}: 첫 장면에는 배경(imageUrl)이 꼭 있어야 해요.`);
      else if (scene.imageUrl === undefined) errors.push(`${where}: 배경 사진이나 모델(imageUrl)이 없어요.`);
      else warnings.push(`${where}: 배경이 비어 있어요. 편집 화면에서 올려 주세요.`);
      return;
    }
    checkFileOrUrl(scene.imageUrl, type, where);
    if (/^https?:\/\/maps\.googleapis\.com\/maps\/api\/streetview\?/i.test(scene.imageUrl) && !/[?&]key=/.test(scene.imageUrl)) {
      warnings.push(`${where}: Street View 정지 사진 배경은 보안 키를 빼고 내보내서 보이지 않아요. 배경을 다시 넣어야 하고, 그러면 이 장면의 핫스팟은 지워져요.`);
    }
  }

  noteUnknown(data, ["formatVersion", "name", "scenes"]);
  if (isBlank(data.name) || typeof data.name !== "string") errors.push("작품 이름(name)이 없어요.");
  if (!Array.isArray(data.scenes) || !data.scenes.length) {
    errors.push("장면(scenes)이 하나도 없어요.");
    return result();
  }
  if (data.scenes.length > LIMITS.scenes) {
    errors.push(`장면은 ${LIMITS.scenes}개까지 넣을 수 있어요. (지금 ${data.scenes.length}개)`);
    return result();
  }

  const sceneIds = new Set();
  data.scenes.forEach((scene, index) => {
    if (!isObject(scene)) return;
    if (!isScalar(scene.id) || isBlank(scene.id)) errors.push(`${index + 1}번 장면: 장면 ID(id)가 없어요.`);
    else if (sceneIds.has(String(scene.id))) errors.push(`${index + 1}번 장면: 장면 ID "${scene.id}"를 다른 장면도 쓰고 있어요. 서로 다르게 적어 주세요.`);
    else sceneIds.add(String(scene.id));
  });

  data.scenes.forEach((scene, index) => {
    const where = `${index + 1}번 장면`;
    if (!isObject(scene)) {
      errors.push(`${where}: 장면의 모양이 잘못됐어요.`);
      return;
    }
    noteUnknown(scene, SCENE_FIELDS);
    checkText(scene, ["name", ...SOURCE_TEXT_FIELDS], where);
    checkLink(scene.sourceImageUrl, "원본 사진", where);
    checkNumber(scene, "sourceLat", -90, 90, where);
    checkNumber(scene, "sourceLng", -180, 180, where);
    checkNumber(scene, "sourceHeading", 0, 360, where);
    checkNumber(scene, "sourcePitch", -90, 90, where);
    checkNumber(scene, "sourceFov", 10, 120, where);
    if (scene.settings != null) {
      if (!isObject(scene.settings)) errors.push(`${where}: settings의 모양이 잘못됐어요.`);
      else {
        noteUnknown(scene.settings, SETTING_FIELDS);
        checkText(scene.settings, ["intro"], where);
        if (scene.settings.sequential != null && typeof scene.settings.sequential !== "boolean") errors.push(`${where}: sequential은 true 또는 false여야 해요.`);
      }
    }
    checkBackground(scene, index, where);

    if (!Array.isArray(scene.hotspots)) {
      errors.push(`${where}: 핫스팟 목록(hotspots)이 없어요. 핫스팟이 없으면 []로 적어 주세요.`);
      return;
    }
    if (scene.hotspots.length > LIMITS.hotspotsPerScene) {
      errors.push(`${where}: 핫스팟은 장면마다 ${LIMITS.hotspotsPerScene}개까지 넣을 수 있어요. (지금 ${scene.hotspots.length}개)`);
      return;
    }
    let screenFixed = 0;
    scene.hotspots.forEach((hotspot, hotspotIndex) => {
      const title = isObject(hotspot) && typeof hotspot.title === "string" && hotspot.title.trim() ? `(${hotspot.title.trim().slice(0, 20)})` : "";
      const hotspotWhere = `${where} ${hotspotIndex + 1}번 핫스팟${title}`;
      if (!isObject(hotspot)) errors.push(`${hotspotWhere}: 핫스팟의 모양이 잘못됐어요.`);
      else if (checkHotspot(hotspot, scene, sceneIds, hotspotWhere)) screenFixed += 1;
    });

    const hotspots = scene.hotspots.filter(isObject);
    const unplaced = hotspots.filter((hotspot) => isUnplaced(hotspot, scene.backgroundType)).length;
    if (unplaced) warnings.push(`${where}: 위치가 없는 핫스팟 ${unplaced}개를 한쪽에 줄지어 놓아요. 편집 화면에서 옮겨 주세요.`);
    if (screenFixed) warnings.push(`${where}: 핫스팟 ${screenFixed}개는 화면에 붙어 있어서 배경을 돌려도 따라가지 않아요. 편집 화면에서 '위치 다시 찍기'로 옮겨 주세요.`);
    const placed = hotspots.filter((hotspot) => hasNumbers(hotspot, ["x", "y"]));
    if (placed.length > 1 && placed.every((hotspot) => hotspot.x <= 1 && hotspot.y <= 1)) {
      warnings.push(`${where}: 핫스팟이 모두 왼쪽 위 구석에 몰려 있어요. x, y는 0~1이 아니라 0~100으로 적어야 해요.`);
    }
  });

  if (unknownFields.size) warnings.push(`모르는 항목은 빼고 불러와요: ${[...unknownFields].slice(0, 10).join(", ")}${unknownFields.size > 10 ? " 등" : ""}`);
  const unused = files.filter((file) => !usedFiles.has(file));
  if (unused.length) warnings.push(`작품에서 쓰지 않는 파일은 올리지 않아요: ${unused.slice(0, 10).map((file) => file.name).join(", ")}${unused.length > 10 ? " 등" : ""}`);
  return result();
}

// ---------- 불러오기: 변환 ----------

const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, index) => from + index * step);

// 위치 없는 핫스팟을 놓을 빈자리. 사진·3D·Street View는 왼쪽 세로줄부터,
// 360°는 처음 보이는 방향(x 50%)의 아래쪽부터 채운다. 이미 놓인 핫스팟 가까이는 건너뛴다.
function freeSlots(backgroundType, taken, count) {
  const is360 = backgroundType === "360";
  for (const scale of [1, 0.5, 0.25]) {
    const dx = (is360 ? 3 : 5) * scale;
    const dy = (is360 ? 4 : 9) * scale;
    const columns = (from, to, rows) => range(from, to, dx).flatMap((x) => rows.map((y) => ({ x, y })));
    const rowsFirst = (from, to, rows) => rows.flatMap((y) => range(from, to, dx).map((x) => ({ x, y })));
    const slots = is360
      ? [...rowsFirst(38, 62, range(60, 72, dy)), ...rowsFirst(2, 35, range(40, 72, dy)), ...rowsFirst(65, 98, range(40, 72, dy))]
      : columns(5, 95, range(6, 96, dy));
    const free = slots.filter((slot) => !taken.some((item) => Math.abs(item.x - slot.x) < dx * 0.9 && Math.abs(item.y - slot.y) < dy * 0.9));
    if (free.length >= count) return free;
  }
  return range(1, count, 1).map((index) => ({ x: 5, y: (index * 7) % 100 }));
}

// 검사를 통과한 data를 새 작품으로 바꾼다. ID는 모두 새로 만들고, 파일 이름은 urls(올린 파일 key → 주소)로 바꿔 넣는다.
export function buildProject(data, urls = new Map(), newId = () => crypto.randomUUID()) {
  const sceneIds = new Map(data.scenes.map((scene) => [String(scene.id), newId()]));
  const resolve = (value, use) => {
    if (isBlank(value)) return null;
    if (hasScheme(value)) return value.trim();
    const url = urls.get(uploadKey(use, value));
    if (!url) throw new Error(`${value} 파일의 주소를 찾지 못했어요.`);
    return url;
  };

  const scenes = data.scenes.map((scene, index) => {
    const isStreetView = scene.backgroundType === STREETVIEW_BACKGROUND_TYPE;
    const unplacedCount = scene.hotspots.filter((hotspot) => isUnplaced(hotspot, scene.backgroundType)).length;
    const taken = scene.hotspots.filter((hotspot) => hasNumbers(hotspot, ["x", "y"]));
    const slots = unplacedCount ? freeSlots(scene.backgroundType, taken, unplacedCount) : [];
    let nextSlot = 0;

    return {
      ...pick(scene, [...SOURCE_TEXT_FIELDS, ...SOURCE_NUMBER_FIELDS]),
      ...(isStreetView && { sourceProvider: scene.sourceProvider || STREETVIEW_DYNAMIC_PROVIDER }),
      id: sceneIds.get(String(scene.id)),
      name: isBlank(scene.name) ? `장면 ${index + 1}` : scene.name,
      backgroundType: scene.backgroundType,
      imageUrl: isStreetView
        ? scene.imageUrl || `${STREETVIEW_URL_PREFIX}${scene.sourcePanoId || `${scene.sourceLat},${scene.sourceLng}`}`
        : resolve(scene.imageUrl, scene.backgroundType),
      ...(isObject(scene.settings) && { settings: pick(scene.settings, SETTING_FIELDS) }),
      hotspots: scene.hotspots.map((hotspot, hotspotIndex) => {
        const isDoor = hotspot.contentType === "scene";
        const hasQuiz = isObject(hotspot.quiz);
        const quizOn = hasQuiz && !isDoor && hotspot.quiz.enabled !== false;
        const position = isUnplaced(hotspot, scene.backgroundType) ? slots[nextSlot++] : { x: hotspot.x ?? 50, y: hotspot.y ?? 50 };
        const item = pick(hotspot, HOTSPOT_FIELDS);
        Object.keys(item).forEach((field) => item[field] === null && delete item[field]);
        return {
          ...item,
          ...position,
          id: newId(),
          icon: !isBlank(hotspot.icon) ? hotspot.icon : isDoor ? "door" : quizOn ? "key" : "info",
          markerNumber: hotspot.markerNumber ?? hotspotIndex + 1,
          mediaType: hotspot.mediaType || (hotspot.contentType === "video" ? "video" : "none"),
          targetSceneId: isBlank(hotspot.targetSceneId) ? null : sceneIds.get(String(hotspot.targetSceneId)) || null,
          mediaItems: listOf(hotspot.mediaItems).map((media) => ({
            id: newId(),
            type: "image",
            url: resolve(media.url, "gallery"),
            caption: media.caption || "",
          })),
          ...(hasQuiz && {
            quiz: {
              enabled: hotspot.quiz.enabled !== false,
              type: hotspot.quiz.type || "short",
              question: hotspot.quiz.question || "",
              answers: listOf(hotspot.quiz.answers).map(String),
              choices: listOf(hotspot.quiz.choices).map(String),
              correctIndex: Number.isInteger(hotspot.quiz.correctIndex) ? hotspot.quiz.correctIndex : null,
              hint: hotspot.quiz.hint || "",
            },
          }),
        };
      }),
    };
  });
  return { name: data.name.trim(), scenes };
}
