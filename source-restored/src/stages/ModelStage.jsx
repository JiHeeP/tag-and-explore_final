// three.js를 쓰는 화면이라 main.jsx에서 필요할 때만 불러온다.
import React, { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { HotspotMarker } from "./shared";

THREE.Cache.enabled = true;

export default function ModelStage({ modelUrl, hotspots, selectedId, editing, onAdd, onSelect }) {
  const stageRef = useRef(null);
  const mountRef = useRef(null);
  const cameraRef = useRef(null);
  const modelRef = useRef(null);
  const rendererRef = useRef(null);
  const hotspotsRef = useRef(hotspots);
  const markerPositionsRef = useRef({});
  const [markerPositions, setMarkerPositions] = useState({});
  const [modelStatus, setModelStatus] = useState("loading");
  const [modelMessage, setModelMessage] = useState("");

  useEffect(() => {
    hotspotsRef.current = hotspots;
  }, [hotspots]);

  function positionFromEvent(event) {
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    };
  }

  function addHotspotFromClientPoint(clientX, clientY) {
    const camera = cameraRef.current;
    const model = modelRef.current;
    const renderer = rendererRef.current;
    if (!camera || !model || !renderer) return false;

    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(model, true)[0];
    if (!hit) return false;

    const { x, y } = positionFromEvent({ clientX, clientY });
    onAdd(x, y, hit.point.x, hit.point.y, hit.point.z);
    setModelMessage("");
    return true;
  }

  function handleDoubleClick(event) {
    if (!editing || event.target.closest?.(".marker") || event.target.closest?.(".model-stage-actions")) return;
    const added = addHotspotFromClientPoint(event.clientX, event.clientY);
    if (!added) setModelMessage("모델 표면을 더블클릭해야 핫스팟을 추가할 수 있습니다.");
  }

  function addHotspotAtCenter() {
    const renderer = rendererRef.current;
    if (!editing || !renderer) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const added = addHotspotFromClientPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!added) setModelMessage("화면 중앙에 모델 표면이 오도록 돌린 뒤 다시 눌러주세요.");
  }

  useEffect(() => {
    setModelStatus("loading");
    setModelMessage("");
    setMarkerPositions({});
    markerPositionsRef.current = {};
    const mount = mountRef.current;
    const width = mount.clientWidth || 800;
    const height = mount.clientHeight || 480;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f5f7);
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
    camera.position.set(0, 0.8, 4);
    cameraRef.current = camera;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    rendererRef.current = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    mount.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = false;
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 7;
    const loader = new GLTFLoader();
    const visibilityRaycaster = new THREE.Raycaster();
    const cameraPosition = new THREE.Vector3();
    let frame;

    const projectHotspots = () => {
      const next = {};
      camera.getWorldPosition(cameraPosition);
      hotspotsRef.current.forEach((hotspot) => {
        if (
          Number.isFinite(hotspot.worldX) &&
          Number.isFinite(hotspot.worldY) &&
          Number.isFinite(hotspot.worldZ)
        ) {
          const world = new THREE.Vector3(hotspot.worldX, hotspot.worldY, hotspot.worldZ);
          const projected = world.clone().project(camera);
          const visible = projected.z >= -1 && projected.z <= 1;
          let occluded = false;

          if (visible && modelRef.current) {
            const direction = world.clone().sub(cameraPosition);
            const distance = direction.length();
            visibilityRaycaster.set(cameraPosition, direction.normalize());
            const hit = visibilityRaycaster.intersectObject(modelRef.current, true)[0];
            occluded = !!hit && hit.distance < distance - 0.03;
          }

          next[hotspot.id] = {
            x: ((projected.x + 1) / 2) * 100,
            y: ((1 - projected.y) / 2) * 100,
            hidden: !visible || occluded,
          };
          return;
        }

        next[hotspot.id] = {
          x: Number.isFinite(hotspot.x) ? hotspot.x : 50,
          y: Number.isFinite(hotspot.y) ? hotspot.y : 50,
          hidden: false,
        };
      });
      const previous = markerPositionsRef.current;
      const keys = Object.keys(next);
      const changed =
        keys.length !== Object.keys(previous).length ||
        keys.some((id) => {
          const before = previous[id];
          const after = next[id];
          return (
            !before ||
            before.hidden !== after.hidden ||
            Math.abs(before.x - after.x) > 0.1 ||
            Math.abs(before.y - after.y) > 0.1
          );
        });

      if (changed) {
        markerPositionsRef.current = next;
        setMarkerPositions(next);
      }
    };

    const render = () => renderer.render(scene, camera);
    const fitModel = (target) => {
      const box = new THREE.Box3().setFromObject(target);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxAxis = Math.max(size.x, size.y, size.z) || 1;
      const scale = 2.4 / maxAxis;
      const fittedSize = size.clone().multiplyScalar(scale);
      const viewRadius = Math.max(fittedSize.length() / 2, 1);

      target.scale.setScalar(scale);
      target.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
      controls.target.set(0, 0, 0);
      controls.minDistance = Math.max(viewRadius * 0.4, 0.8);
      controls.maxDistance = Math.max(viewRadius * 6, 7);
      camera.near = Math.max(viewRadius / 100, 0.01);
      camera.far = Math.max(viewRadius * 100, 1000);
      camera.position.set(0, fittedSize.y > fittedSize.x ? viewRadius * 0.35 : viewRadius * 0.15, viewRadius * 2.5);
      camera.updateProjectionMatrix();
      controls.update();
    };
    loader.load(
      modelUrl,
      (gltf) => {
        modelRef.current = gltf.scene;
        fitModel(modelRef.current);
        scene.add(modelRef.current);
        setModelStatus("ready");
        projectHotspots();
        render();
      },
      undefined,
      () => {
        setModelStatus("error");
        setModelMessage("3D 모델을 불러오지 못했습니다. GLB/GLTF 파일과 업로드 상태를 확인해주세요.");
      },
    );
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      projectHotspots();
      render();
    };
    animate();
    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = mount.clientWidth || 800;
      const nextHeight = mount.clientHeight || 480;
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(nextWidth, nextHeight);
      projectHotspots();
      render();
    });
    resizeObserver.observe(mount);
    render();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      mount.replaceChildren();
      cameraRef.current = null;
      modelRef.current = null;
      rendererRef.current = null;
    };
  }, [modelUrl]);

  return (
    <div className="stage model-stage" ref={stageRef} onDoubleClick={handleDoubleClick}>
      <div ref={mountRef} className="model-canvas" />
      {modelStatus !== "ready" && (
        <div className={`model-overlay-message ${modelStatus === "error" ? "error" : ""}`}>
          {modelStatus === "error" ? modelMessage : "3D 모델을 불러오는 중입니다..."}
        </div>
      )}
      {hotspots.map((hotspot) => (
        <HotspotMarker
          key={hotspot.id}
          hotspot={hotspot}
          selected={selectedId === hotspot.id}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(hotspot.id);
          }}
          style={{
            left: `${markerPositions[hotspot.id]?.x ?? hotspot.x}%`,
            top: `${markerPositions[hotspot.id]?.y ?? hotspot.y}%`,
            opacity: markerPositions[hotspot.id]?.hidden ? 0 : 1,
            pointerEvents: markerPositions[hotspot.id]?.hidden ? "none" : "auto",
          }}
        />
      ))}
      {editing && (
        <div className="model-stage-actions">
          <button className="button secondary" type="button" onClick={addHotspotAtCenter} disabled={modelStatus !== "ready"}>
            <Plus size={16} /> 화면 중앙에 핫스팟
          </button>
          <span>{modelMessage || "모델을 돌리고, 표면을 더블클릭해 핫스팟을 추가하세요."}</span>
        </div>
      )}
      {!editing && <p className="hint">Drag to rotate and scroll to zoom.</p>}
    </div>
  );
}
