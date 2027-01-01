// 배경 종류와 상관없이 함께 쓰는 마커·이미지 화면. three.js를 가져오지 않는다.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleDot, DoorOpen, Info, KeyRound, Link as LinkIcon, Lock, Sparkles } from "lucide-react";

export const defaultColor = "#7c3aed";

export const icons = [
  { value: "info", label: "Info", icon: Info },
  { value: "link", label: "Link", icon: LinkIcon },
  { value: "sparkle", label: "Sparkle", icon: Sparkles },
  { value: "target", label: "Target", icon: CircleDot },
  { value: "door", label: "장면 이동", icon: DoorOpen },
  { value: "key", label: "열쇠", icon: KeyRound },
];

// ---------- 학생 화면: 마커 겹침 풀기 ----------
// 핫스팟이 서로 겹치면 위에 있는 것만 눌려서 문(장면 이동)을 못 누르는 일이 생긴다.
// 보기 화면에서는 가까운 마커끼리 밀어 띄우고, 화면 끝에 걸린 마커는 안쪽으로 들인다.
// 저장된 좌표는 바꾸지 않고 화면에 그리는 위치만 바꾼다.
const MARKER_MIN_GAP = 46;
const MARKER_EDGE_MARGIN = 24;

export function spreadMarkers(points, width, height) {
  const result = {};
  if (!width || !height) {
    points.forEach((point) => {
      result[point.id] = { x: point.x, y: point.y };
    });
    return result;
  }
  const items = points.map((point) => ({ ...point }));
  const visible = items.filter((item) => !item.hidden);
  for (let pass = 0; pass < 8; pass += 1) {
    let moved = false;
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const a = visible[i];
        const b = visible[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.hypot(dx, dy);
        if (distance >= MARKER_MIN_GAP) continue;
        if (distance < 0.5) {
          // 완전히 같은 자리면 순서에 따라 정해진 방향으로 벌린다.
          const angle = (j * 2.399963) % (Math.PI * 2);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          distance = 1;
        }
        const push = (MARKER_MIN_GAP - distance) / 2;
        const ux = dx / distance;
        const uy = dy / distance;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        moved = true;
      }
    }
    visible.forEach((item) => {
      item.x = Math.max(MARKER_EDGE_MARGIN, Math.min(width - MARKER_EDGE_MARGIN, item.x));
      item.y = Math.max(MARKER_EDGE_MARGIN, Math.min(height - MARKER_EDGE_MARGIN, item.y));
    });
    if (!moved) break;
  }
  items.forEach((item) => {
    result[item.id] = { x: item.x, y: item.y };
  });
  return result;
}

export function useElementSize(ref) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return undefined;
    const update = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export function HotspotMarker({ hotspot, selected, onClick, style, ...props }) {
  const { lockState } = hotspot;
  const isNumber = hotspot.markerMode === "number";
  const Icon =
    lockState === "locked" ? Lock : lockState === "open" ? DoorOpen : icons.find((item) => item.value === hotspot.icon)?.icon || Info;
  const BadgeIcon =
    lockState === "solved"
      ? Check
      : lockState === "key" && (isNumber || hotspot.icon !== "key")
        ? KeyRound
        : lockState === "locked" && isNumber
          ? Lock
          : null;
  const title = hotspot.title || "Hotspot";
  return (
    <button
      className={`marker ${selected ? "selected" : ""} ${lockState ? `marker-${lockState}` : ""}`}
      onClick={onClick}
      style={{ "--marker": hotspot.markerColor || defaultColor, ...style }}
      title={lockState === "locked" ? `${title} (잠김)` : lockState === "solved" ? `${title} (해결)` : title}
      {...props}
    >
      {isNumber ? hotspot.markerNumber : <Icon size={18} />}
      {BadgeIcon && (
        <span className="marker-badge" aria-hidden="true">
          <BadgeIcon size={11} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

export function ImageStage({ imageUrl, hotspots, selectedId, editing, onAdd, onSelect, onMove }) {
  const ref = useRef(null);
  const imageRef = useRef(null);
  const [draggingId, setDraggingId] = useState(null);
  // 틀이 이미지 크기에 맞춰지므로, 이미지를 받기 전에는 자리만 잡아 둔다.
  const [loadedUrl, setLoadedUrl] = useState(null);
  const imageReady = loadedUrl === imageUrl;
  const imageSize = useElementSize(imageRef);
  // 보기 화면에서만 겹친 마커를 벌리고 화면 끝 마커를 안쪽으로 들인다. 편집 화면은 저장 좌표 그대로.
  const displayPositions = useMemo(() => {
    if (editing || !imageSize.width || !imageSize.height) return null;
    const placed = spreadMarkers(
      hotspots.map((hotspot) => ({
        id: hotspot.id,
        x: (hotspot.x / 100) * imageSize.width,
        y: (hotspot.y / 100) * imageSize.height,
      })),
      imageSize.width,
      imageSize.height,
    );
    const percent = {};
    Object.entries(placed).forEach(([id, point]) => {
      percent[id] = { x: (point.x / imageSize.width) * 100, y: (point.y / imageSize.height) * 100 };
    });
    return percent;
  }, [editing, hotspots, imageSize.width, imageSize.height]);

  function positionFromPoint(clientX, clientY) {
    const target = imageRef.current || ref.current;
    const rect = target.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  }

  function handleClick(event) {
    if (!editing || event.target.closest?.(".marker")) return;
    const { x, y } = positionFromPoint(event.clientX, event.clientY);
    onAdd(x, y);
  }

  function handleMarkerPointerDown(event, id) {
    if (!editing) return;
    event.stopPropagation();
    setDraggingId(id);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleMarkerPointerMove(event, id) {
    if (!editing || draggingId !== id) return;
    event.stopPropagation();
    const { x, y } = positionFromPoint(event.clientX, event.clientY);
    onMove(id, x, y);
  }

  function handleMarkerPointerUp(event, id) {
    if (!editing || draggingId !== id) return;
    event.stopPropagation();
    setDraggingId(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  return (
    <div className={`stage image-stage ${imageReady ? "" : "is-loading"}`} ref={ref} onClick={handleClick}>
      {editing && <div className="stage-hint">이미지를 클릭해 핫스팟 추가</div>}
      {!imageReady && <div className="model-overlay-message">장면을 불러오는 중입니다...</div>}
      <img
        ref={imageRef}
        src={imageUrl}
        alt=""
        draggable={false}
        onLoad={() => setLoadedUrl(imageUrl)}
        onError={() => setLoadedUrl(imageUrl)}
      />
      {imageReady && hotspots.map((hotspot) => (
        <HotspotMarker
          key={hotspot.id}
          hotspot={hotspot}
          selected={selectedId === hotspot.id}
          onPointerDown={(event) => handleMarkerPointerDown(event, hotspot.id)}
          onPointerMove={(event) => handleMarkerPointerMove(event, hotspot.id)}
          onPointerUp={(event) => handleMarkerPointerUp(event, hotspot.id)}
          onPointerCancel={() => setDraggingId(null)}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(hotspot.id);
          }}
          style={{ left: `${displayPositions?.[hotspot.id]?.x ?? hotspot.x}%`, top: `${displayPositions?.[hotspot.id]?.y ?? hotspot.y}%` }}
        />
      ))}
    </div>
  );
}
