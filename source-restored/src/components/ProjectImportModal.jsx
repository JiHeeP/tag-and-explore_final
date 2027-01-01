import React, { useRef, useState } from "react";
import { FileJson, Upload, X } from "lucide-react";
import { LIMITS, buildProject, checkProjectFile, parseProjectJson } from "../lib/projectFile";

// JSON 1개와 사진·모델 파일을 함께 골라 새 작품을 만든다. 검사를 모두 통과해야 올리기를 시작한다.
// rules: 기존 업로드 규칙, uploadFile(file, use): 기존 업로드 경로, onCreate(project): 새 작품 저장 후 화면 이동.
export default function ProjectImportModal({ rules, uploadFile, onCreate, onClose }) {
  const inputRef = useRef(null);
  const [checked, setChecked] = useState(null);
  const [progress, setProgress] = useState("");
  const [failure, setFailure] = useState("");
  const busy = Boolean(progress);

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setFailure("");
    const jsonFiles = files.filter((file) => /\.json$/i.test(file.name));
    const others = files.filter((file) => !jsonFiles.includes(file));
    const reject = (message) => setChecked({ errors: [message], warnings: [], uploads: [] });
    if (jsonFiles.length !== 1) {
      reject(jsonFiles.length ? "JSON 파일은 1개만 골라 주세요." : "작품 JSON 파일이 없어요. JSON 파일과 사진을 한 번에 함께 골라 주세요.");
      return;
    }
    if (jsonFiles[0].size > LIMITS.jsonBytes) {
      reject("JSON 파일이 너무 커요. 5MB까지 읽을 수 있어요.");
      return;
    }
    try {
      const { data, errors } = parseProjectJson(await jsonFiles[0].text());
      setChecked(errors.length ? { errors, warnings: [], uploads: [] } : { ...checkProjectFile(data, others, rules), data });
    } catch {
      reject("파일을 읽지 못했어요. 다시 골라 주세요.");
    }
  }

  async function handleCreate() {
    if (busy || !checked?.data || checked.errors.length) return;
    setFailure("");
    try {
      const urls = new Map();
      for (const [index, { key, use, file }] of checked.uploads.entries()) {
        setProgress(`파일 올리는 중... ${index + 1}/${checked.uploads.length}`);
        urls.set(key, await uploadFile(file, use));
      }
      setProgress("작품 만드는 중...");
      await onCreate(buildProject(checked.data, urls));
    } catch (error) {
      setFailure(`작품을 만들지 못했어요. ${error instanceof Error ? error.message : ""}`);
      setProgress("");
    }
  }

  const ready = Boolean(checked) && !checked.errors.length;
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <article className="modal import-modal" role="dialog" aria-label="작품 불러오기" onClick={(event) => event.stopPropagation()}>
        <button className="button ghost close" type="button" onClick={onClose} disabled={busy} aria-label="닫기">
          <X size={18} />
        </button>
        <div className="modal-copy">
          <h2>작품 불러오기</h2>
          <p>작품 JSON 파일 1개와, 그 안에 이름이 적힌 사진·모델 파일을 한 번에 함께 고르세요. 항상 새 작품으로 만들어져요.</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept=".json,application/json,image/*,.glb,.gltf"
          onChange={(event) => {
            handleFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <div className="import-actions">
          <button className={`button ${ready ? "secondary" : "primary"}`} type="button" onClick={() => inputRef.current?.click()} disabled={busy}>
            <Upload size={16} /> {checked ? "파일 다시 고르기" : "파일 고르기"}
          </button>
          <a className="button ghost" href="/docs/PROJECT_FORMAT.md" download="작품-형식-설명서.md">
            <FileJson size={16} /> AI에게 줄 형식 설명서 받기
          </a>
        </div>
        {checked?.errors.length > 0 && (
          <div className="import-report error" role="alert">
            <strong>고칠 곳이 {checked.errors.length}개 있어요. 아직 아무것도 만들지 않았어요.</strong>
            <ul>{checked.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
          </div>
        )}
        {ready && (
          <div className="import-report" role="status">
            <strong>{checked.summary.name}</strong>
            <p>
              장면 {checked.summary.scenes}개 · 핫스팟 {checked.summary.hotspots}개 · 올릴 파일 {checked.uploads.length}개
            </p>
          </div>
        )}
        {checked?.warnings.length > 0 && (
          <div className="import-report warning">
            <strong>{ready ? "만들 수 있지만 확인해 주세요" : "함께 확인해 주세요"}</strong>
            <ul>{checked.warnings.map((message, index) => <li key={index}>{message}</li>)}</ul>
          </div>
        )}
        {failure && <p className="import-report error" role="alert">{failure}</p>}
        {ready && (
          <div className="modal-actions">
            <button className="button primary" type="button" onClick={handleCreate} disabled={busy}>
              {progress || "새 작품 만들기"}
            </button>
          </div>
        )}
      </article>
    </div>
  );
}
