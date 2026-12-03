import { incomeForDisplay as incomeForUI } from "./scoring.js";
import { createSpaceBackground } from "./space-background.js";
import { jumpVisualState } from "./hyperspace.js";
import { createCommandPicker } from "./command-picker.js";
import { createFleetPanel } from "./fleet-panel.js";
import { createCommandEditor } from "./command-editor.js";
import { createBattleMinimap } from "./battle-minimap.js";
import { createTacticalGuides } from "./tactical-guides.js";
import {
  getRoster,
  invalidateRoster,
  setFleetSpacing,
  nextShipDisplayName,
  swapFleetShips,
  transferFleetShip,
  removeEmptyFleet as removeEmptyFleetFromState,
} from "./roster.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { createShipInstances } from "./ship-instances.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import {
  CONFIG,
  COMMAND_GRID,
  BATTLEFIELD,
  MOVEMENT_BOUNDS,
  ZONES,
  SCORE_CONFIG,
  zoneCounts,
  zoneCaptureSeconds,
  gridToWorld,
  worldToNearestGrid,
  insideBattlefield,
  declareHyperspace,
  cancelHyperspace,
  setDestination,
  setMovementPolicy,
  setPatrolRoute,
  setCombatPolicy,
  setDefenseAnchor,
  ECONOMY_CONFIG,
  configureBalance,
  createEmptyFleet,
  purchaseShip,
  assignReserve,
  deployReserves,
  prepareEnemyAI,
  finalizeEnemyAI,
  checkRecovery,
  initialState,
  ship as createShip,
  slots,
  grid,
  dimensions,
  validateSize,
  sizeForSpacing,
  step,
  start,
} from "./simulation.js";
import { approximateMoveBatch } from "./proxy-rig-safety.js";
import { loadShipViews } from "./ship-view.js";
import { loadBalance } from "./balance.js";
import { createBattleCombat } from "./weapon-combat.js";
import { createEffects } from "./effects.js";
import { AudioDirector } from "./audio-director.js";
import { createCameraInput } from "./camera-input.js";
import {
  createStatusUI,
  fleetActivity,
  tacticNames,
  zoneColors,
  zoneFactionColor,
  hasPublicJumpDestination,
} from "./status-ui.js";

const $ = (id) => document.getElementById(id);

const initialization = { phase: "LOADING_DATA", error: "" };
let balance = null,
  balanceError = "";
try {
  balance = await loadBalance(CONFIG.dt);
  configureBalance(balance);
  initialization.phase = "LOADING_ASSETS";
} catch (e) {
  balanceError = e.message;
  initialization.phase = "ERROR";
  initialization.error = e.message;
}
const profileOptions = new URLSearchParams(location.search),
  profileSeed = profileOptions.get("seed");
const state = initialState(
  profileOptions.get("profile") === "1" &&
    profileSeed !== null &&
    /^\d+$/.test(profileSeed)
    ? Number(profileSeed) >>> 0
    : undefined,
);
$("zone-legend").textContent =
  "외곽색은 소유 진영, 강화 거점 중간색은 고정 귀속 진영을 뜻합니다. 점령 시간: 일반 " +
  SCORE_CONFIG.captureNormal +
  "초 · 강화(자기 귀속/상대 귀속) " +
  SCORE_CONFIG.captureNormal +
  "/" +
  SCORE_CONFIG.captureEnhanced +
  "초 · 시작 " +
  SCORE_CONFIG.captureHome +
  "초. 실드 회복/초: 일반 " +
  SCORE_CONFIG.shieldPerSecond +
  ", 자기 귀속 강화 " +
  SCORE_CONFIG.shieldPerSecond * SCORE_CONFIG.enhancedShieldMultiplier +
  ", 자기 시작 " +
  SCORE_CONFIG.shieldPerSecond * SCORE_CONFIG.homeShieldMultiplier +
  ". 전투 중 자기 강화·시작 거점은 각각 " +
  SCORE_CONFIG.enhancedCombatEfficiency * 100 +
  "%·" +
  SCORE_CONFIG.homeCombatEfficiency * 100 +
  "% 회복합니다. 자기 시작 거점 체력 +" +
  SCORE_CONFIG.homeHullPerSecond +
  "/초는 비전투 상태에서만 회복합니다. 피해 후 " +
  SCORE_CONFIG.repairDelay +
  "초 또는 거점 내 적 존재 시 전투 상태입니다. 적 시작 거점을 점령하면 승리합니다.";
if (new URLSearchParams(location.search).get("profile") === "1")
  state.profile = {
    ticks: 0,
    shots: 0,
    frames: 0,
    ms: {},
    frameIntervals: [],
    frameSummary: null,
    wallMs: 0,
    cappedMs: 0,
    droppedStepMs: 0,
  };
// Explicit opt-in for the developer-only compound/sphere browser observation.
const compoundTicks = Number(profileOptions.get("diagnosticTicks"));
const compoundMode = profileOptions.get("diagnosticHitShape");
if (
  state.profile &&
  profileOptions.get("diagnostic") === "compound" &&
  ["sphere", "compound"].includes(compoundMode) &&
  Number.isSafeInteger(compoundTicks) &&
  compoundTicks > 0
) {
  state.hitShape = compoundMode;
  state.compoundObservation = {
    events: 0,
    candidates: 0,
    sphereTests: 0,
    localTransforms: 0,
    boxTests: 0,
    blocks: 0,
    noHits: 0,
  };
  window.__fleetDiagnostic = { state, observation: state.compoundObservation };
}
// Explicit opt-in benchmark scene; uses normal model, rig, weapon and rendering paths.
if (
  state.profile &&
  ["64", "128"].includes(new URLSearchParams(location.search).get("stress"))
) {
  const stressPerFleet =
    Number(new URLSearchParams(location.search).get("stress")) / 4;
  state.displayShipSerial = {};
  for (const [index, f] of state.fleets.entries()) {
    const prototype = f.ships[0];
    f.ships = Array.from({ length: stressPerFleet }, (_, i) => {
      const unit = createShip(
        f.id + "-stress-" + (i + 1),
        f.id,
        prototype.shipType,
      );
      unit.displayName = nextShipDisplayName(
        state.displayShipSerial,
        f.team,
        unit.shipType,
      );
      unit.rotation.copy(f.rotation);
      return unit;
    });
    invalidateRoster(state, f);
    f.anchor.set(index % 2 === 0 ? -15 : 15, 0, f.team === "ALLY" ? 30 : -30);
    f.spacingLevels = { x: "tight", y: "tight", z: "tight" };
    f.size.copy(sizeForSpacing(f.ships.length, f.spacingLevels));
    setCombatPolicy(f, "LINE");
    slots(f).forEach((point, i) => f.ships[i].position.copy(point));
  }
}
const friendly = state.fleets.filter((f) => f.team === "ALLY");
let prepareUnitView = null;
state.rayEffects = [];
let selected = friendly[0];
let draft = null;
let fleetPanelOpen = false;
const tacticLabels = tacticNames;
const tacticDescriptions = {
  COLUMN: "종렬로 이동하며 경로가 막히면 정지하고, 경로가 열리면 재개합니다.",
  LINE: "적을 향해 전면을 전개하고 교전합니다.",
  BREAKTHROUGH: "어린진을 형성해 전방의 적 진형을 돌파합니다.",
  POINT_DEFENSE: "조우 시 거점에 구형 진형을 구축합니다.",
};
const viewport = $("viewport");
if (!state.profile) $("debug-menu").hidden = true;
const viewportSize = () => ({
  width: Math.max(1, viewport.clientWidth),
  height: Math.max(1, viewport.clientHeight),
});
let activeCamera;
let pickingCamera;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(viewportSize().width, viewportSize().height);
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080e1b);
const publicJumpMarkers = new THREE.Group(),
  jumpMarkerGeometry = new THREE.OctahedronGeometry(2),
  jumpMarkerMaterials = {
    ALLY: new THREE.MeshBasicMaterial({ color: 0x59c8ff, wireframe: true }),
    ENEMY: new THREE.MeshBasicMaterial({ color: 0xff7777, wireframe: true }),
  },
  jumpMarkerPool = [];
scene.add(publicJumpMarkers);
function updatePublicJumpMarkers() {
  const notices = state.fleets.filter(hasPublicJumpDestination);
  while (jumpMarkerPool.length < notices.length) {
    const marker = new THREE.Mesh(jumpMarkerGeometry, jumpMarkerMaterials.ALLY);
    jumpMarkerPool.push(marker);
    publicJumpMarkers.add(marker);
  }
  for (let i = 0; i < jumpMarkerPool.length; i++) {
    const marker = jumpMarkerPool[i],
      notice = notices[i];
    marker.visible = !!notice;
    if (notice) {
      marker.position.set(
        notice.jump.destination.x,
        notice.jump.destination.y,
        notice.jump.destination.z,
      );
      marker.material = jumpMarkerMaterials[notice.team];
    }
  }
}
const spaceBackground =
  state.profile && profileOptions.get("background") === "flat"
    ? null
    : createSpaceBackground(renderer, scene, state.zones.mapSeed);
if (state.profile)
  state.profile.spaceBackground = spaceBackground?.initial ?? {
    milliseconds: 0,
    resolution: 0,
  };
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) spaceBackground?.dispose();
});
const camera = new THREE.PerspectiveCamera(
  45,
  viewportSize().width / viewportSize().height,
  0.1,
  1000,
);
camera.position.set(48, 40, 65);
activeCamera = camera;
pickingCamera = new THREE.OrthographicCamera(-75, 75, 75, -75, 0.1, 1000);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.target.set(0, 0, 4);
orbit.minDistance = 4;
orbit.maxDistance = 300;
orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
orbit.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
orbit.mouseButtons.RIGHT = null;
const {
  cameraKeys,
  updateCamera,
  focus,
  stopFollowing: stopCameraFollowing,
  retargetFollowing,
  updateLimit,
} = createCameraInput({
  camera,
  orbit,
  isPicking: () => !!draft,
  bounds: MOVEMENT_BOUNDS,
});
scene.add(new THREE.HemisphereLight(0xddeaff, 0x44536c, 2));
const light = new THREE.DirectionalLight(0xffffff, 2.2);
light.position.set(-20, 40, 30);
scene.add(light);
const defenseMarker = new THREE.Mesh(
  new THREE.OctahedronGeometry(1),
  new THREE.MeshBasicMaterial({
    color: 0xb8ff91,
    wireframe: true,
    depthTest: false,
  }),
);
defenseMarker.renderOrder = 3;
scene.add(defenseMarker);

const lineMaterial = new THREE.LineBasicMaterial({ color: 0x51b7a2 });
const lineGeometry = new THREE.BufferGeometry().setFromPoints([
  new THREE.Vector3(),
  new THREE.Vector3(),
]);
const route = new THREE.LineSegments(lineGeometry, lineMaterial);
scene.add(route);
const views = new Map(),
  rigs = new Map();
const shipInstances = createShipInstances(scene, views);
const zoneVisuals = state.zones.map((zone) => {
  const size = zone.max.clone().sub(zone.min),
    center = zone.min.clone().add(zone.max).multiplyScalar(0.5),
    boxGeometry = new THREE.BoxGeometry(size.x, size.y, size.z),
    edges = new THREE.EdgesGeometry(boxGeometry),
    raw = edges.getAttribute("position"),
    box = new THREE.Group();
  box.position.copy(center);
  let ownerMaterial;
  if (zone.type === "NORMAL") {
    ownerMaterial = new THREE.LineBasicMaterial({
      color: zoneFactionColor(zone.ownerFaction),
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    box.add(new THREE.LineSegments(edges, ownerMaterial));
  } else {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(raw.array);
    edges.dispose();
    const layers =
      zone.type === "HOME"
        ? [
            [zoneFactionColor(zone.ownerFaction), 3.2],
            [zoneColors.HOME, 1.8],
          ]
        : [
            [zoneFactionColor(zone.ownerFaction), 3.2],
            [zoneFactionColor(zone.affinity), 2.2],
            [zoneColors.ENHANCED, 1.2],
          ];
    for (const [i, [color, width]] of layers.entries()) {
      const material = new LineMaterial({
        color,
        linewidth: width,
        worldUnits: false,
        transparent: true,
        opacity: 0.72,
        depthTest: true,
        depthWrite: false,
      });
      if (i === 0) ownerMaterial = material;
      const line = new LineSegments2(geometry, material);
      line.renderOrder = 10 + i;
      line.frustumCulled = false;
      box.add(line);
    }
  }
  boxGeometry.dispose();
  scene.add(box);
  const label = document.createElement("div");
  label.style.cssText =
    "position:absolute;pointer-events:none;z-index:1;text-align:center;background:#091523dd;padding:2px 4px;border-radius:3px;font:11px system-ui;white-space:nowrap";
  viewport.append(label);
  return {
    zone,
    box,
    label,
    ownerMaterial,
    owner: zone.ownerFaction,
    point: center.clone().setY(zone.max.y + 2),
    key: "",
  };
});
function updateZoneVisuals() {
  for (const v of zoneVisuals) {
    const z = v.zone,
      contested = z.occupancy.ALLY > 0 && z.occupancy.ENEMY > 0,
      disabled =
        z.type === "HOME" &&
        state.homeIncomeDisabledTurnId?.[z.ownerFaction] === state.turnId,
      active = z.type === "HOME" ? !disabled : z.incomeActive,
      capture = z.captureFaction
        ? (z.captureFaction === "ALLY" ? "아군" : "적군") +
          " 점령 " +
          Math.round(z.captureProgress * 100) +
          "%" +
          (state.phase === "RUNNING" && !state.simulationPaused && z.captureActive
            ? " · 남은 " +
              Math.ceil(
                (1 - z.captureProgress) * zoneCaptureSeconds(z),
              ) +
              "초"
            : contested || state.simulationPaused
              ? " · 정지"
              : state.phase === "RUNNING"
                ? " · 감소"
                : " · 정지")
        : "",
      text = [
        capture,
        contested ? "경합" : "",
        z.ownerFaction && !active
          ? z.type === "HOME"
            ? "시작 거점 수입 중단"
            : "거점 수입 중단"
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
    if (z.ownerFaction !== v.owner) {
      v.owner = z.ownerFaction;
      v.ownerMaterial.color.setHex(zoneFactionColor(z.ownerFaction));
    }
    if (text !== v.key) {
      v.key = text;
      v.label.textContent = text;
    }
    const center = v.box.position.clone().project(activeCamera),
      pos = v.point.clone().project(activeCamera);
    v.label.hidden =
      !text ||
      center.z < -1 ||
      center.z > 1 ||
      Math.abs(center.x) > 1 ||
      Math.abs(center.y) > 1;
    v.label.style.left =
      Math.max(
        0,
        Math.min(
          viewport.clientWidth - 100,
          (pos.x * 0.5 + 0.5) * viewport.clientWidth,
        ),
      ) + "px";
    v.label.style.top =
      Math.max(
        0,
        Math.min(
          viewport.clientHeight - 24,
          (-pos.y * 0.5 + 0.5) * viewport.clientHeight,
        ),
      ) + "px";
    v.label.style.borderBottom = z.captureFaction
      ? "2px solid " + (z.captureFaction === "ALLY" ? "#59c8ff" : "#ff7777")
      : "";
  }
}

const battleCombat = createBattleCombat({
  rigs,
  balance,
  approximateMoveBatch,
});

const setError = (text) => {
  $("error").textContent = text;
};
const battleSize = new THREE.Vector3(
  BATTLEFIELD.max.x - BATTLEFIELD.min.x,
  BATTLEFIELD.max.y - BATTLEFIELD.min.y,
  BATTLEFIELD.max.z - BATTLEFIELD.min.z,
);
const battleBox = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(...battleSize.toArray())),
  new THREE.LineBasicMaterial({
    color: 0x777777,
    transparent: true,
    opacity: 0.55,
  }),
);
battleBox.position.set(
  (BATTLEFIELD.min.x + BATTLEFIELD.max.x) / 2,
  (BATTLEFIELD.min.y + BATTLEFIELD.max.y) / 2,
  (BATTLEFIELD.min.z + BATTLEFIELD.max.z) / 2,
);
scene.add(battleBox);
function battlefieldGrid(plane, color, opacity = 1) {
  const p = [],
    axis = plane === "XZ" ? "x" : "y",
    lo = BATTLEFIELD.min[axis],
    hi = BATTLEFIELD.max[axis],
    zlo = BATTLEFIELD.min.z,
    zhi = BATTLEFIELD.max.z,
    add = (a, b, c, d) => {
      if (plane === "XZ") p.push(a, 0, b, c, 0, d);
      else p.push(0, a, b, 0, c, d);
    };
  for (let v = Math.ceil(lo / 8) * 8; v <= hi; v += 8) add(v, zlo, v, zhi);
  for (let v = Math.ceil(zlo / 8) * 8; v <= zhi; v += 8) add(lo, v, hi, v);
  add(lo, zlo, lo, zhi);
  add(hi, zlo, hi, zhi);
  add(lo, zlo, hi, zlo);
  add(lo, zhi, hi, zhi);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  return new THREE.LineSegments(
    g,
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    }),
  );
}
const pickGrid = new THREE.Group();
pickGrid.add(battlefieldGrid("XZ", 0x777777), battlefieldGrid("YZ", 0x777777));
pickGrid.children[1].visible = false;
pickGrid.visible = false;
scene.add(pickGrid);
const pickMarker = new THREE.Mesh(
  new THREE.PlaneGeometry(8, 8),
  new THREE.MeshBasicMaterial({
    color: 0x51b7a2,
    transparent: true,
    opacity: 0.25,
    side: THREE.DoubleSide,
    depthWrite: false,
  }),
);
pickMarker.visible = false;
pickMarker.renderOrder = 3;
const pickOutline = new THREE.LineSegments(
  new THREE.EdgesGeometry(pickMarker.geometry),
  new THREE.LineBasicMaterial({ color: 0x71d8cc, depthTest: false }),
);
pickOutline.renderOrder = 4;
pickMarker.add(pickOutline);
scene.add(pickMarker);
const pickBandMaterial = new THREE.MeshBasicMaterial({
  color: 0x51b7a2,
  transparent: true,
  opacity: 0.1,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const pickColumn = new THREE.Mesh(
    new THREE.PlaneGeometry(8, battleSize.y),
    pickBandMaterial,
  ),
  pickRow = new THREE.Mesh(
    new THREE.PlaneGeometry(battleSize.z, 8),
    pickBandMaterial,
  );
pickColumn.rotation.y = pickRow.rotation.y = Math.PI / 2;
pickColumn.visible = pickRow.visible = false;
scene.add(pickColumn, pickRow);
const pickGuide = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]),
  new THREE.LineBasicMaterial({ color: 0xffd46a, depthTest: false }),
);
pickGuide.visible = false;
pickGuide.renderOrder = 3;
scene.add(pickGuide);
const pickRay = new THREE.Raycaster(),
  pickNdc = new THREE.Vector2(),
  pickPlane = new THREE.Plane(),
  pickWorld = new THREE.Vector3();
const { resizePickingCamera, setPickingView, samplePick, showPick } =
  createCommandPicker({
    viewportSize,
    pickingCamera,
    getDraft: () => draft,
    getSelected: () => selected,
    pickGrid,
    pickMarker,
    pickGuide,
    pickColumn,
    pickRow,
    $,
    COMMAND_GRID,
    BATTLEFIELD,
    gridToWorld,
    worldToNearestGrid,
    insideBattlefield,
    renderer,
    pickNdc,
    pickRay,
    pickPlane,
    pickWorld,
  });
const {
  startPicking,
  endPicking,
  commitPick,
  refreshDraft,
  isMenuOpen,
  closeMenu,
} = createCommandEditor(
  {
    get draft() {
      return draft;
    },
    set draft(value) {
      draft = value;
    },
    get selected() {
      return selected;
    },
    get activeCamera() {
      return activeCamera;
    },
    set activeCamera(value) {
      activeCamera = value;
      spaceBackground?.setPicking(value === pickingCamera);
    },
    get previewKey() {
      return previewKey;
    },
    set previewKey(value) {
      previewKey = value;
    },
  },
  {
    state,
    renderer,
    camera,
    orbit,
    pickingCamera,
    cameraKeys,
    clearPointer: () => {
      if (pointerStart) {
        if (renderer.domElement.hasPointerCapture(pointerStart.id))
          renderer.domElement.releasePointerCapture(pointerStart.id);
        pointerStart = null;
      }
    },
    resizeViewport,
    resizePickingCamera,
    setPickingView,
    samplePick,
    showPick,
    pickGrid,
    pickMarker,
    pickGuide,
    pickColumn,
    pickRow,
    pickNdc,
    pickRay,
    pickPlane,
    pickWorld,
    BATTLEFIELD,
    gridToWorld,
    worldToNearestGrid,
    setDestination,
    setMovementPolicy,
    setPatrolRoute,
    setCombatPolicy,
    setDefenseAnchor,
    declareHyperspace,
    cancelHyperspace,
    insideBattlefield,
    setError,
    syncUI,
    updatePreview,
    $,
  },
);
const referenceGrid = battlefieldGrid("XZ", 0x444444, 0.55);
scene.add(referenceGrid);
let hoveredFleetId = null;
let cancelFleetToggle = () => {};
const tacticalGuides = createTacticalGuides({
  state,
  scene,
  viewport,
  $,
  tacticLabels,
  isEditing: () => !!draft,
  getSelected: () => selected,
  getCamera: () => activeCamera,
  getChosenShip: () => chosenShip,
  getHoveredFleet: () => !draft && !isMenuOpen() && !pointerStart && !draggedShip && !draggedReserve ? hoveredFleetId : null,
  onFleetLabelHover: (id) => {
    hoveredFleetId = !draft && !isMenuOpen() && !draggedShip && !draggedReserve && friendly.some((f) => f.id === id) ? id : null;
  },
  onFleetLabel: (id, track) => {
    if (draft || draggedShip || draggedReserve) return;
    const fleet = friendly.find((item) => item.id === id);
    if (!fleet) return;
    selectFleetFromField(fleet);
    if (track) focusFleet(fleet);
  },
  gridToWorld,
});
const mapCanvas = $("minimap");
const mapContext = mapCanvas.getContext("2d");
let mapPlane = "XZ";

const planeDefinitions = {
  XY: {
    horizontal: "x",
    vertical: "y",
    sign: 1,
    direction: [0, 0, 1],
    label: "오른쪽 +X · 위 +Y · 깊이 Z",
  },
  YZ: {
    horizontal: "z",
    vertical: "y",
    sign: 1,
    direction: [-1, 0, 0],
    label: "오른쪽 +Z · 위 +Y · 깊이 X",
  },
  XZ: {
    horizontal: "x",
    vertical: "z",
    sign: -1,
    direction: [0, 1, 0],
    label: "오른쪽 +X · 위 -Z · 높이 Y",
  },
};
function framingPoint(ship) {
  const view = views.get(ship.id);
  if (view) {
    view.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(view);
    if (!box.isEmpty()) {
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      return { position: sphere.center, radius: sphere.radius };
    }
  }
  return { position: ship.position, radius: ship.collisionRadius ?? 1.1 };
}
let followedFleet = null,
  followedShip = null,
  followJumpKey = null;
function stopFollowing() {
  followedFleet = null;
  followedShip = null;
  followJumpKey = null;
  stopCameraFollowing();
}
function followPosition(fleet, ship = null) {
  if (
    !state.fleets.includes(fleet) ||
    !fleet.ships.some((s) => s.alive) ||
    (ship && (!ship.alive || !fleet.ships.includes(ship)))
  )
    return null;
  const j = fleet.jump;
  if (
    j &&
    (state.turnId > j.turnId ||
      (state.phase === "PREPARATION" && state.turnId === j.turnId)) &&
    [
      "IN_TRANSIT",
      "ARRIVING",
      "ARRIVAL_PENDING",
      "ACTIVATION_PENDING",
      "RETURN_PENDING",
      "RETURN_WAIT",
    ].includes(j.phase)
  ) {
    const placement = j.placement;
    if (ship)
      return (
        placement?.placed.find((p) => p.ship.id === ship.id)?.point ??
        (j.returnOnly ? j.origin : j.destination)
          .clone()
          .add(
            j.members?.find((m) => m.id === ship.id)?.offset ??
              new THREE.Vector3(),
          )
      );
    return placement?.origin ?? (j.returnOnly ? j.origin : j.destination);
  }
  return ship ? ship.position : fleet.anchor;
}
function focusFleet(fleet) {
  followedFleet = fleet;
  followedShip = null;
  followJumpKey = null;
  const ships = fleet.ships.filter((s) => s.alive && s.fieldActive !== false);
  focus(() => followPosition(fleet), ships.map(framingPoint));
}
function focusShip(ship) {
  const fleet = state.fleets.find((f) => f.ships.includes(ship));
  if (!fleet) return;
  followedFleet = fleet;
  followedShip = ship;
  followJumpKey = null;
  focus(() => followPosition(fleet, ship), [framingPoint(ship)]);
}
function updateJumpFollow() {
  const j = followedFleet?.jump;
  if (
    !j ||
    state.turnId <= j.turnId ||
    ![
      "IN_TRANSIT",
      "ARRIVING",
      "ARRIVAL_PENDING",
      "ACTIVATION_PENDING",
      "RETURN_PENDING",
      "RETURN_WAIT",
    ].includes(j.phase)
  )
    return;
  const key = j.turnId + ":" + state.turnId;
  if (followJumpKey !== key) {
    followJumpKey = key;
    retargetFollowing();
  }
}
function selectFleet(fleet) {
  if (draft || !fleet || fleet.team !== "ALLY") return;
  if (selected !== fleet) cancelFleetToggle();
  closeMenu();
  tacticalGuides.invalidate();
  const changed = selected !== fleet;
  selected = fleet;
  if (changed) chosenShip = null;
  setError("");
  syncUI();
  $("fleet-tabs")
    .querySelector('[data-fleet-id="' + CSS.escape(selected.id) + '"]')
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  updatePreview();
  drawMinimap();
}
function selectFleetFromField(fleet) {
  chosenShip = null;
  selectFleet(fleet);
}
window.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    draft ||
    draggedShip ||
    draggedReserve
  )
    return;
  const target = event.target;
  if (
    target instanceof Element &&
    (target.closest(
      "input,select,textarea,[contenteditable]:not([contenteditable='false']),[role='textbox']",
    ) ||
      target.isContentEditable)
  )
    return;
  if (event.code === "Space") {
    if (isMenuOpen() || (target instanceof Element && target.closest("button,a,[role=button]") && !target.closest("#fleet-tabs, .ship, #viewport button[data-fleet-id]"))) return;
    const ship = selected?.ships.find((item) => item.id === chosenShip && item.alive && item.fieldActive !== false);
    if (ship) focusShip(ship);
    else if (selected) focusFleet(selected);
    event.preventDefault();
    return;
  }
  let fleet = null;
  if (/^Digit[0-9]$/.test(event.code) || /^Numpad[0-9]$/.test(event.code)) {
    const number = Number(event.code.slice(-1)) || 10;
    fleet = friendly.find((item) => item.displayName === String(number));
  } else if (event.code === "KeyQ" || event.code === "KeyE") {
    const index = friendly.indexOf(selected);
    if (friendly.length)
      fleet =
        friendly[
          (Math.max(index, 0) +
            (event.code === "KeyQ" ? -1 : 1) +
            friendly.length) %
            friendly.length
        ];
  }
  if (!fleet || fleet === selected) return;
  event.preventDefault();
  selectFleet(fleet);
});
function alignCamera(plane) {
  const target = selected ? selected.anchor : orbit.target;
  const distance = Math.max(camera.position.distanceTo(orbit.target), 12);
  const direction = new THREE.Vector3(...planeDefinitions[plane].direction);
  // OrbitControls uses +Y up; a tiny offset avoids its polar singularity.
  if (plane === "XZ") direction.z = 0.001;
  direction.normalize();
  orbit.target.copy(target);
  camera.position.copy(target).addScaledVector(direction, distance);
  camera.up.set(0, 1, 0);
  camera.lookAt(orbit.target);
  orbit.update();
}
for (const button of document.querySelectorAll("[data-camera-plane]"))
  button.addEventListener("click", () => {
    alignCamera(button.dataset.cameraPlane);
    button.blur();
  });
for (const button of document.querySelectorAll("[data-map-plane]"))
  button.setAttribute(
    "aria-pressed",
    String(button.dataset.mapPlane === mapPlane),
  );
for (const button of document.querySelectorAll("[data-map-plane]"))
  button.addEventListener("click", () => {
    mapPlane = button.dataset.mapPlane;
    for (const other of document.querySelectorAll("[data-map-plane]"))
      other.setAttribute("aria-pressed", String(other === button));
    drawMinimap();
  });
const drawMinimap = createBattleMinimap({
  state,
  mapCanvas,
  mapContext,
  planeDefinitions,
  BATTLEFIELD: MOVEMENT_BOUNDS,
  ZONES: state.zones,
  gridToWorld,
  $,
  panel: $("minimap-panel"),
  isEditing: () => !!draft,
  getSelected: () => selected,
  getPlane: () => mapPlane,
});
let pointerStart = null;
function panPicking(dx, dy) {
  if (!draft) return;
  const scale =
    150 / (Math.max(1, renderer.domElement.clientHeight) * pickingCamera.zoom);
  if (draft.phase === "PICK_XZ") {
    pickingCamera.position.x = THREE.MathUtils.clamp(
      pickingCamera.position.x - dx * scale,
      BATTLEFIELD.min.x,
      BATTLEFIELD.max.x,
    );
    pickingCamera.position.z = THREE.MathUtils.clamp(
      pickingCamera.position.z - dy * scale,
      BATTLEFIELD.min.z,
      BATTLEFIELD.max.z,
    );
  } else {
    const axis = draft.heightPlane === "XY" ? "x" : "z";
    pickingCamera.position[axis] = THREE.MathUtils.clamp(
      pickingCamera.position[axis] - dx * scale,
      BATTLEFIELD.min[axis],
      BATTLEFIELD.max[axis],
    );
    pickingCamera.position.y = THREE.MathUtils.clamp(
      pickingCamera.position.y + dy * scale,
      BATTLEFIELD.min.y,
      BATTLEFIELD.max.y,
    );
  }
  pickingCamera.updateMatrixWorld(true);
  pickMarker.visible = false;
}
function movePicking(dt) {
  if (!draft) return;
  const dx =
      (cameraKeys.has("KeyD") ? 1 : 0) - (cameraKeys.has("KeyA") ? 1 : 0),
    dy = (cameraKeys.has("KeyW") ? 1 : 0) - (cameraKeys.has("KeyS") ? 1 : 0);
  if (dx || dy) {
    const speed = 18 * dt,
      scale =
        150 /
        (Math.max(1, renderer.domElement.clientHeight) * pickingCamera.zoom);
    panPicking((-dx * speed) / scale, (dy * speed) / scale);
  }
}
renderer.domElement.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || isMenuOpen()) return;
  hoveredFleetId = null;
  pointerStart = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    dragged: false,
  };
  if (draft) renderer.domElement.setPointerCapture(event.pointerId);
});
renderer.domElement.addEventListener("pointermove", (event) => {
  if (
    !draft ||
    isMenuOpen() ||
    !pointerStart ||
    pointerStart.id !== event.pointerId
  )
    return;
  const distance = Math.hypot(
    event.clientX - pointerStart.x,
    event.clientY - pointerStart.y,
  );
  if (distance > 4) pointerStart.dragged = true;
  if (pointerStart.dragged) {
    panPicking(
      event.clientX - pointerStart.lastX,
      event.clientY - pointerStart.lastY,
    );
    pointerStart.lastX = event.clientX;
    pointerStart.lastY = event.clientY;
  }
});
// Screen-space limits are CSS pixels and deliberately independent of devicePixelRatio.
const FLEET_PICK = Object.freeze({shipMargin:18,hullMargin:10,maxBoundaryDistance:48,ambiguityPixels:4,ambiguityDepth:.02,hoverInterval:1000/30});
const selectionBox=new THREE.Box3(),selectionPoint=new THREE.Vector3(),selectionCenter=new THREE.Vector3();
const selectionRoots=[],selectionHits=[],selectionShips=[],selectionGroups=new Map(),selectionBounds=new Map(),selectionCandidates=[],selectionCandidatePool=[],hullSorted=[],hullLower=[],hullUpper=[],hullResult=[],selectionMouse={x:0,y:0};
let selectionRect=null;new ResizeObserver(()=>{selectionRect=null;}).observe(renderer.domElement);window.addEventListener("resize",()=>{selectionRect=null;});
let lastSelectionClick=null,lastHoverTime=-Infinity;
function pointRectDistance(x,y,r){return Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));}
function segmentDistance(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l)):0;return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);}
function hullFor(points){hullSorted.length=0;hullSorted.push(...points);hullSorted.sort((a,b)=>a.x-b.x||a.y-b.y);hullLower.length=hullUpper.length=hullResult.length=0;const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);if(hullSorted.length<2){hullResult.push(...hullSorted);return hullResult;}for(const p of hullSorted){while(hullLower.length>1&&cross(hullLower[hullLower.length-2],hullLower[hullLower.length-1],p)<=0)hullLower.pop();hullLower.push(p);}for(let i=hullSorted.length-1;i>=0;i--){const p=hullSorted[i];while(hullUpper.length>1&&cross(hullUpper[hullUpper.length-2],hullUpper[hullUpper.length-1],p)<=0)hullUpper.pop();hullUpper.push(p);}hullLower.pop();hullUpper.pop();hullResult.push(...hullLower,...hullUpper);return hullResult;}
function hullDistance(point,hull){if(!hull.length)return Infinity;if(hull.length===1)return Math.hypot(point.x-hull[0].x,point.y-hull[0].y);let inside=hull.length>2,minimum=Infinity;for(let i=0;i<(hull.length===2?1:hull.length);i++){const a=hull[i],b=hull[(i+1)%hull.length];minimum=Math.min(minimum,segmentDistance(point,a,b));if((b.x-a.x)*(point.y-a.y)-(b.y-a.y)*(point.x-a.x)<0)inside=false;}return inside?0:minimum;}
function resolveBattleSelection(event,measure=false){
  const rect=measure||!selectionRect?(selectionRect=renderer.domElement.getBoundingClientRect()):selectionRect,x=event.clientX,y=event.clientY,roster=getRoster(state);if(!rect.width||!rect.height||x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return {kind:'blocked'};
  selectionRoots.length=0;selectionShips.length=0;selectionCandidates.length=0;for(const [fleet,group] of selectionGroups){if(!state.fleets.includes(fleet))selectionGroups.delete(fleet);else group.length=0;}for(const id of selectionBounds.keys())if(!views.has(id))selectionBounds.delete(id);
  for(const [id,view] of views){const ship=roster.liveShipById.get(id),fleet=ship&&roster.fleetById.get(ship.fleetId);if(!ship||!fleet||!view.visible||ship.jumpState)continue;
    selectionBox.setFromObject(view);if(selectionBox.isEmpty())continue;selectionBox.getCenter(selectionCenter).project(camera);const depth=selectionCenter.z;let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,clipped=false;
    for(let mask=0;mask<8;mask++){selectionPoint.set(mask&1?selectionBox.max.x:selectionBox.min.x,mask&2?selectionBox.max.y:selectionBox.min.y,mask&4?selectionBox.max.z:selectionBox.min.z).project(camera);if(!Number.isFinite(selectionPoint.x)||!Number.isFinite(selectionPoint.y)||selectionPoint.z < -1||selectionPoint.z > 1){clipped=true;break;}const px=rect.left+(selectionPoint.x+1)*rect.width/2,py=rect.top+(1-selectionPoint.y)*rect.height/2;left=Math.min(left,px);right=Math.max(right,px);top=Math.min(top,py);bottom=Math.max(bottom,py);}
    if(clipped){left=rect.left;right=rect.right;top=rect.top;bottom=rect.bottom;}
    if(right<rect.left||left>rect.right||bottom<rect.top||top>rect.bottom)continue;
    let projected=selectionBounds.get(id);if(!projected){projected={};selectionBounds.set(id,projected);}Object.assign(projected,{id,ship,fleet,view,left,right,top,bottom,clipped,x:rect.left+(selectionCenter.x+1)*rect.width/2,y:rect.top+(1-selectionCenter.y)*rect.height/2,depth});selectionShips.push(projected);
    if(x>=left&&x<=right&&y>=top&&y<=bottom){view.userData.pickShipId=id;selectionRoots.push(view);}
  }
  pickNdc.set((x-rect.left)/rect.width*2-1,-(y-rect.top)/rect.height*2+1);pickRay.setFromCamera(pickNdc,camera);selectionHits.length=0;pickRay.intersectObjects(selectionRoots,true,selectionHits);
  for(const hit of selectionHits){let node=hit.object,visible=true,id=null;while(node){if(!node.visible&&!node.userData.instanceHidden)visible=false;if(node.userData.pickShipId)id=node.userData.pickShipId;node=node.parent;}if(!visible||!id)continue;const ship=roster.liveShipById.get(id),fleet=ship&&roster.fleetById.get(ship.fleetId);if(!ship||!fleet||fleet.team!=='ALLY')return {kind:'blocked'};return {kind:'ship',fleet,ship};}
  for(const projected of selectionShips){if(projected.clipped||projected.depth < -1||projected.depth > 1)continue;let group=selectionGroups.get(projected.fleet);if(!group)selectionGroups.set(projected.fleet,group=[]);group.push(projected);}
  selectionMouse.x=x;selectionMouse.y=y;for(const [fleet,ships] of selectionGroups){if(!ships.length)continue;let nearest=Infinity,depth=Infinity;for(const ship of ships){const d=pointRectDistance(x,y,ship);if(d<nearest){nearest=d;depth=ship.depth;}}if(nearest>FLEET_PICK.maxBoundaryDistance)continue;const hull=hullFor(ships),distance=hullDistance(selectionMouse,hull);if(distance>FLEET_PICK.hullMargin&&nearest>FLEET_PICK.shipMargin)continue;const entry=selectionCandidatePool[selectionCandidates.length]??(selectionCandidatePool[selectionCandidates.length]={});Object.assign(entry,{fleet,nearest,depth});selectionCandidates.push(entry);}
  selectionCandidates.sort((a,b)=>a.nearest-b.nearest||a.depth-b.depth);if(!selectionCandidates.length)return {kind:'empty'};const best=selectionCandidates[0],second=selectionCandidates[1];if(second&&Math.abs(best.nearest-second.nearest)<=FLEET_PICK.ambiguityPixels&&Math.abs(best.depth-second.depth)<=FLEET_PICK.ambiguityDepth)return {kind:'blocked'};return best.fleet.team==='ALLY'?{kind:'fleet',fleet:best.fleet}:{kind:'blocked'};
}
function applyBattleSelection(result){if(result.kind==='ship'){fleetPanelOpen=true;document.body.classList.add('fleet-open');selectFleet(result.fleet);chosenShip=result.ship.id;refreshShips();updateShipSelection();state.lastRosterRefresh=-Infinity;updatePanel(performance.now());shipCards.get(result.ship.id)?.scrollIntoView({block:'nearest'});}else if(result.kind==='fleet')selectFleetFromField(result.fleet);else if(result.kind==='empty')stopFollowing();}
renderer.domElement.addEventListener('pointermove',event=>{if(draft||isMenuOpen()||pointerStart||draggedShip||draggedReserve){hoveredFleetId=null;return;}const now=performance.now();if(now-lastHoverTime<FLEET_PICK.hoverInterval)return;lastHoverTime=now;const result=resolveBattleSelection(event);hoveredFleetId=result.kind==='ship'||result.kind==='fleet'?result.fleet.id:null;});
renderer.domElement.addEventListener('pointerenter',()=>{selectionRect=null;});renderer.domElement.addEventListener('pointerleave',()=>{hoveredFleetId=null;});
renderer.domElement.addEventListener('pointerup',event=>{if(event.button!==0||!pointerStart||pointerStart.id!==event.pointerId||pointerStart.dragged||Math.hypot(event.clientX-pointerStart.x,event.clientY-pointerStart.y)>4){pointerStart=null;lastSelectionClick=null;return;}pointerStart=null;if(draft){commitPick(event);return;}if(isMenuOpen())return;const result=resolveBattleSelection(event,true);lastSelectionClick={result,x:event.clientX,y:event.clientY};applyBattleSelection(result);});
renderer.domElement.addEventListener('dblclick',event=>{if(draft||isMenuOpen()||event.button!==0||!lastSelectionClick||Math.hypot(event.clientX-lastSelectionClick.x,event.clientY-lastSelectionClick.y)>4)return;const result=lastSelectionClick.result;if(result.kind==='ship')focusShip(result.ship);else if(result.kind==='fleet')focusFleet(result.fleet);});
renderer.domElement.addEventListener("pointercancel", () => {
  pointerStart = null;
});
renderer.domElement.addEventListener(
  "wheel",
  () => {
    pointerStart = null;
  },
  { passive: true },
);
let previewKey = "";
function updatePreview() {
  const point = draft?.target;
  defenseMarker.visible = !!point;
  if (point) defenseMarker.position.copy(gridToWorld(point));
  route.visible = false;
  referenceGrid.visible = !draft;
}
let draggedShip = null,
  draggedReserve = null,
  chosenShip = null;
function swapShips(a, b) {
  if (
    state.phase !== "PREPARATION" ||
    draft ||
    (selected.jump && !["FAILED", "COMPLETE"].includes(selected.jump.phase)) ||
    !swapFleetShips(state, selected, a, b)
  )
    return;
  chosenShip = null;
  refreshShips();
  updatePreview();
}
const shipCards = new Map();
const {
  cancelPendingSelection,
  refreshShips,
  updateSelection: updateShipSelection,
  refreshInputs,
  refreshFleetTabs,
  refreshEconomy,
  updatePanel,
} = createFleetPanel({
  state,
  $,
  shipCards,
  getSelected: () => selected,
  getDraft: () => draft,
  getChosenShip: () => chosenShip,
  setChosenShip: (value) => {
    chosenShip = value;
  },
  focusFleet,
  focusShip,
  getDraggedShip: () => draggedShip,
  setDraggedShip: (value) => {
    draggedShip = value;
  },
  swapShips,
  friendly,
  dimensions,
  sizeForSpacing,
  slots,
  assignReserve,
  setError,
  transfer,
  createEmptyFleet,
  selectFleet,
  resizeViewport,
  syncUI,
  getPanelOpen: () => fleetPanelOpen,
  setPanelOpen: (value) => {
    fleetPanelOpen = value;
  },
  getDraggedReserve: () => draggedReserve,
  setDraggedReserve: (value) => {
    draggedReserve = value;
  },
  balance,
  ECONOMY_CONFIG,
  purchaseShip,
  getPrepareUnitView: () => prepareUnitView,
  getRoster,
  gridToWorld,
});
cancelFleetToggle = cancelPendingSelection;
function removeEmptyFleet(fleet) {
  if (
    !removeEmptyFleetFromState(state, fleet, (unit) => {
      const rig = rigs.get(unit.id),
        view = views.get(unit.id);
      if (view) scene.remove(view);
      rig?.safety.dispose();
      rigs.delete(unit.id);
      views.delete(unit.id);
    })
  )
    return false;
  const index = friendly.indexOf(fleet);
  if (index >= 0) friendly.splice(index, 1);
  return true;
}
function transfer(id, other) {
  if (state.phase !== "PREPARATION" || draft || !other || other === selected)
    return;
  const source = selected,
    result = transferFleetShip(state, source, other, id, {
      sizeForSpacing,
      validateSize,
    });
  if (!result.ok) {
    setError(result.reason);
    return;
  }
  const moved = views.get(id);
  if (moved) moved.visible = !other.emptyDraft;
  chosenShip = null;
  if (
    !source.ships.some((s) => s.alive) &&
    !(source.stagedShips ?? []).some((s) => s.alive)
  ) {
    removeEmptyFleet(source);
    selected = other;
  }
  setError("");
  syncUI();
  updatePreview();
}
const plannedCount = (f) =>
  new Set(
    [...f.ships, ...(f.stagedShips ?? [])]
      .filter((s) => s.alive)
      .map((s) => s.id)
      .concat(
        state.reserves
          .filter((r) => r.status === "ASSIGNED" && r.fleetId === f.id)
          .map((r) => r.id),
      ),
  ).size;
for (const button of document.querySelectorAll("[data-spacing]"))
  button.addEventListener("click", () => {
    if (
      state.phase !== "PREPARATION" ||
      draft ||
      (selected.jump && !["FAILED", "COMPLETE"].includes(selected.jump.phase))
    )
      return;
    const levels = {
        x: button.dataset.spacing,
        y: button.dataset.spacing,
        z: button.dataset.spacing,
      },
      size = sizeForSpacing(
        plannedCount(selected),
        levels,
        selected.tactics.policy,
      );
    if (!validateSize(plannedCount(selected), size, selected.tactics.policy)) {
      setError("이 간격은 현재 편성에 적용할 수 없습니다.");
      return;
    }
    setFleetSpacing(selected, levels, size);
    setError("");
    refreshInputs();
    updatePreview();
    updateStatus();
  });
for (const group of document.querySelectorAll("[role=radiogroup]"))
  group.addEventListener("keydown", (event) => {
    if (
      ![
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ].includes(event.key) ||
      !event.target.matches("[role=radio]")
    )
      return;
    event.preventDefault();
    const buttons = [...group.querySelectorAll("[role=radio]")].filter(
        (b) => !b.disabled,
      ),
      index = buttons.indexOf(event.target);
    if (!buttons.length) return;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index +
              (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1) +
              buttons.length) %
            buttons.length;
    buttons[next].focus();
    buttons[next].click();
  });
window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.key !== "Escape" || draft || isMenuOpen())
    return;
  if (chosenShip) {
    chosenShip = null;
    updateShipSelection();
  }
});
for (const axis of ["x", "y", "z"])
  $(`spacing-${axis}`).addEventListener("change", (event) => {
    if (
      state.phase !== "PREPARATION" ||
      draft ||
      (selected.jump && !["FAILED", "COMPLETE"].includes(selected.jump.phase))
    ) {
      refreshInputs();
      return;
    }
    if (!event.target.matches("input[type=radio]")) return;
    const levels = { ...selected.spacingLevels, [axis]: event.target.value };
    const size = sizeForSpacing(
      plannedCount(selected),
      levels,
      selected.tactics.policy,
    );
    if (!validateSize(plannedCount(selected), size, selected.tactics.policy)) {
      setError("이 간격은 현재 대형에 적용할 수 없습니다.");
      refreshInputs();
      return;
    }
    setFleetSpacing(selected, levels, size);
    setError("");
    refreshInputs();
    updatePreview();
  });
function syncUI() {
  const prep = state.phase === "PREPARATION",
    editing = !!draft;
  updatePublicJumpMarkers();
  document.body.classList.toggle("running", state.phase === "RUNNING");
  refreshFleetTabs();
  for (const button of document.querySelectorAll("[data-camera-plane]"))
    button.disabled = editing;
  $("start").disabled =
    !prep ||
    editing ||
    !prepareUnitView ||
    !state.assetsAvailable ||
    !!state.result ||
    !!balanceError;
  $("start").title = balanceError
    ? "밸런스 데이터: " + balanceError
    : !prepareUnitView
      ? "함선 모델을 불러오는 중입니다."
      : !state.assetsAvailable
        ? "사용 가능한 함선 모델을 확인하세요."
        : "";
  const reason = state.result ? "전투가 종료되었습니다." : editing ? "좌표 입력을 완료하거나 취소하세요." : balanceError ? "밸런스 데이터: " + balanceError : initialization.phase === "ERROR" ? "초기화 오류: " + initialization.error : !prepareUnitView ? "함선 모델을 불러오는 중입니다." : !state.assetsAvailable ? "사용 가능한 함선 모델을 확인하세요." : "";
  $("start-reason").textContent = reason;
  $("start-reason").hidden = !reason;
  $("start").hidden = state.phase === "RUNNING";
  $("start").textContent = state.time === 0 ? "전투 시작" : "다음 전투";
  $("battle-playback").hidden = state.phase !== "RUNNING";
  $("battle-pause").textContent = state.simulationPaused ? "재생" : "일시정지";
  $("battle-pause").setAttribute("aria-label", state.simulationPaused ? "전투 재생" : "전투 일시정지");
  for (const button of document.querySelectorAll("[data-battle-speed]"))
    button.setAttribute("aria-pressed", String(Number(button.dataset.battleSpeed) === (state.simulationSpeed ?? 1)));
  if (fleetPanelOpen && !editing) {
    refreshInputs();
    refreshShips();
    refreshEconomy();
  }
  updateStatus();
}
const { updateStatus } = createStatusUI({
  $,
  state,
  SCORE_CONFIG,
  ECONOMY_CONFIG,
  tacticLabels,
  getSlots: (f) => f.preparedMovement?.points ?? [],
  getContext: () => ({ selected, draft }),
  getShipPrice: () => balance?.shipSpecs.get($("ship-type").value)?.price,
  incomeFor: incomeForUI,
  CONFIG,
  COMMAND_GRID,
});
$("battle-pause").addEventListener("click", () => {
  if (state.phase !== "RUNNING") return;
  state.simulationPaused = !state.simulationPaused;
  audio.setPaused(state.simulationPaused);
  syncUI();
});
for (const button of document.querySelectorAll("[data-battle-speed]"))
  button.addEventListener("click", () => {
    if (state.phase !== "RUNNING") return;
    const speed = Number(button.dataset.battleSpeed);
    if (![0.5, 1, 2].includes(speed)) return;
    state.simulationSpeed = speed;
    syncUI();
  });
$("start").addEventListener("click", () => {
  if (
    state.phase !== "PREPARATION" ||
    draft ||
    !prepareUnitView ||
    balanceError
  )
    return;
  closeMenu();
  for (const fleet of [...friendly])
    if (
      fleet.emptyDraft &&
      !fleet.ships.length &&
      !(fleet.stagedShips ?? []).length &&
      !state.reserves.some(
        (r) => r.status === "ASSIGNED" && r.fleetId === fleet.id,
      )
    ) {
      removeEmptyFleet(fleet);
      if (selected === fleet) selected = friendly[0];
    }
  prepareEnemyAI(state);
  const result = deployReserves(state, prepareUnitView);
  finalizeEnemyAI(state, result);
  friendly.splice(
    0,
    friendly.length,
    ...state.fleets.filter((f) => f.team === "ALLY"),
  );
  checkRecovery(state);
  if (!state.result)
    start(state, (ship) => {
      const view = views.get(ship.id),
        rig = rigs.get(ship.id);
      if (view) scene.remove(view);
      rig?.safety?.dispose();
      views.delete(ship.id);
      rigs.delete(ship.id);
      if (chosenShip === ship.id) {
        chosenShip = null;
        $("ship-details").hidden = true;
      }
      if (followedShip === ship) stopFollowing();
    });
  const failed = state.reserves.filter(
      (r) => r.status === "ASSIGNED" && r.reason,
    ),
    stale = [
      ...new Set(
        [...rigs.values()]
          .filter((r) => r.analysisStatus === "stale")
          .map((r) => r.shipType),
      ),
    ];
  setError(
    result.failures?.length
      ? "일부 증원 투입 대기: " + [...new Set(result.failures)].join("；")
      : failed.length
        ? "일부 증원 투입 대기: " + failed.map((r) => r.reason).join("；")
        : [...rigs.values()].some((r) => !r.safe)
          ? "포구가 없는 무장의 사격이 보류되었습니다."
          : stale.length
            ? "사전 분석 갱신 필요: " +
              stale.join(", ") +
              " · 현재 형상으로 검사합니다."
            : "",
  );
  syncUI();
});
function resizeViewport() {
  const { width, height } = viewportSize();
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  updateLimit();
  renderer.setSize(width, height);
  resizePickingCamera();
}
new ResizeObserver(resizeViewport).observe(viewport);
window.addEventListener("resize", resizeViewport);
resizeViewport();
try {
  const prepared = await loadShipViews({ state, balance, scene, views, rigs });
  prepareUnitView = prepared.prepareUnitView;
  const neutralConfirmed = prepared.neutralConfirmed;
  for (const f of state.fleets)
    for (const s of f.ships) prepareUnitView(s, { allowUnsafe: true }).commit();
  state.assetsAvailable =
    neutralConfirmed &&
    [...rigs.values()].every((r) => r.safe) &&
    !balanceError;
  if (balanceError) setError("밸런스 데이터: " + balanceError);
  state.combat = battleCombat;
  if (!neutralConfirmed)
    setError("검증된 리깅 모델과 일치하지 않아 사격을 보류합니다.");
  initialization.phase = state.assetsAvailable ? "READY" : "ERROR";
  if (initialization.phase === "READY") prepareEnemyAI(state, { revealOnly: true });
  if (!state.assetsAvailable && !initialization.error)
    initialization.error = neutralConfirmed
      ? "함선 또는 밸런스 데이터 오류"
      : "모델 해시 불일치";
  refreshInputs();
  syncUI();
  updatePreview();
} catch (e) {
  state.assetsAvailable = false;
  initialization.phase = "ERROR";
  initialization.error = e.message;
  setError("함선 준비 오류: " + e.message);
  console.error(e);
  refreshInputs();
  syncUI();
}
// 96 and 128 are opt-in performance experiments; 64 remains the default.
const audio = new AudioDirector(
  Number(new URLSearchParams(location.search).get("audioBudget")) || 64,
);
function connectAudioControls(audio) {
  const unlockAudio = () => {
    audio.resume().catch((error) => console.warn("음향 재개 오류", error));
  };
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", (event) => {
    if (
      event.code === "KeyM" &&
      !event.repeat &&
      !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")
    ) {
      audio.setMuted(!audio.muted);
      console.info(audio.muted ? "음향 음소거" : "음향 켜짐");
    }
    unlockAudio();
  });
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) audio.dispose();
  });
}
connectAudioControls(audio);
const { sampleEngineEffects, updateVisualEffects, updateRays, impactEffects } =
  createEffects({
    state,
    scene,
    rigs,
    CONFIG,
    getActiveCamera: () => activeCamera,
    getViewportHeight: () => viewport.clientHeight,
    audio,
  });
const gpuProfile = (() => {
  if (!state.profile) return null;
  const gl = renderer.getContext(),
    ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!ext) return null;
  const pending = [],
    samples = [];
  return {
    begin(frame) {
      while (
        pending.length &&
        gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)
      ) {
        const query = pending.shift(),
          ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(query);
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          samples.push(ms);
          if (samples.length > 256) samples.shift();
          const sorted = [...samples].sort((a, b) => a - b);
          state.profile.gpuP95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
          state.profile.gpuSamples = samples.length;
        }
      }
      if (frame % 15 !== 0 || pending.length >= 8) return false;
      const query = gl.createQuery();
      if (!query) return false;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      pending.push(query);
      return true;
    },
    end() {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
    },
  };
})();
let last = null,
  acc = 0,
  lastPhase = state.phase,
  lastEngineSampleTime = null;
const renderSize = new THREE.Vector2();
renderer.setAnimationLoop((ms) => {
  const viewSize = viewportSize();
  renderer.getSize(renderSize);
  if (renderSize.x !== viewSize.width || renderSize.y !== viewSize.height)
    resizeViewport();
  if (last === null) last = ms;
  const rawElapsed = Math.max(0, (ms - last) / 1000),
    elapsed = Math.min(rawElapsed, CONFIG.maxFrame),
    previousVisualTime = impactEffects.now();
  last = ms;
  const measuredFrame = state.phase === "RUNNING" && lastPhase === "RUNNING";
  if (state.profile && measuredFrame) {
    const p = state.profile;
    p.wallMs += rawElapsed * 1000;
    p.cappedMs += (rawElapsed - elapsed) * 1000;
    p.frameIntervals.push(rawElapsed * 1000);
    if (p.frameIntervals.length > 10000) p.frameIntervals.shift();
    if ((p.frames + 1) % 60 === 0) {
      const sorted = [...p.frameIntervals].sort((a, b) => a - b),
        at = (q) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
      p.frameSummary = {
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        samples: sorted.length,
      };
    }
  }
  if (state.phase === "RUNNING" && !state.simulationPaused) {
    audio.setPaused(false);
    acc += elapsed * (state.simulationSpeed ?? 1);
    let steps = 0;
    while (
      acc >= CONFIG.dt &&
      steps < CONFIG.maxSteps &&
      state.phase === "RUNNING"
    ) {
      step(state);
      if (state.compoundObservation) {
        const o = state.compoundObservation;
        o.events += state.attackEvents.length;
        for (const key of [
          "rayCandidates",
          "sphereTests",
          "localTransforms",
          "boxTests",
        ])
          o[key === "rayCandidates" ? "candidates" : key] +=
            state.combatStats[key] || 0;
        if (state.profile.ticks >= compoundTicks) state.phase = "PREPARATION";
      }
      acc -= CONFIG.dt;
      steps++;
    }
    if (steps === CONFIG.maxSteps && acc >= CONFIG.dt) {
      if (state.profile) state.profile.droppedStepMs += acc * 1000;
      acc = 0;
    }
  } else acc = 0;
  if (lastPhase !== state.phase) {
    lastPhase = state.phase;
    if (state.phase === "PREPARATION" && initialization.phase === "READY")
      prepareEnemyAI(state, { revealOnly: true });
    syncUI();
  }
  updatePanel(ms);
  if (ms - (state.lastStatusRefresh ?? 0) >= 100) {
    state.lastStatusRefresh = ms;
    updatePublicJumpMarkers();
    updateStatus();
  }
  const visualStart = state.profile ? performance.now() : null;
  if (
    lastEngineSampleTime === null ||
    state.time - lastEngineSampleTime >= 1 / 15
  ) {
    sampleEngineEffects();
    lastEngineSampleTime = state.time;
  }
  updateVisualEffects(elapsed);
  for (const f of state.fleets)
    for (const s of f.ships) {
      const view = views.get(s.id);
      if (!view) continue;
      if (!s.alive && impactEffects.deathFinished(s)) {
        scene.remove(view);
        rigs.get(s.id)?.safety.dispose();
        rigs.delete(s.id);
        views.delete(s.id);
        continue;
      }
      impactEffects.syncShipView(
        s,
        view,
        rawElapsed >= 0.12 ? previousVisualTime : null,
      );
      const jump = f.jump,
        visual = jumpVisualState(jump, s, state.time, state.turnId);
      if (visual) {
        view.visible = visual.visible;
        if (visual.visible) {
          if (visual.point) view.position.copy(visual.point);
          view.position.addScaledVector(jump.direction, visual.offset);
          view.scale.setScalar(visual.scale);
        }
      } else {
        view.visible = view.visible && s.fieldActive !== false;
        view.scale.setScalar(1);
      }
    }
  updateRays();
  if (visualStart !== null && measuredFrame) {
    state.profile.ms.visualEffects =
      (state.profile.ms.visualEffects || 0) + performance.now() - visualStart;
    state.profile.frames++;
  }
  tacticalGuides.updateShipGuides();

  // Status text is updated without replacing interactive controls.
  if (draft) {
    if (!isMenuOpen()) movePicking(elapsed);
  } else {
    updateJumpFollow();
    updateCamera(elapsed);
  }
  activeCamera.updateMatrixWorld();
  try {
    audio.update(
      camera,
      state,
      orbit.target,
      activeCamera === camera && state.phase === "RUNNING",
    );
    audio.scene(state, rigs);
  } catch (error) {
    console.warn("음향 갱신 오류", error);
  }
  tacticalGuides.updateFleetLabels();
  updateZoneVisuals();
  if (state.profile)
    $("zoom-debug").textContent = draft
      ? "입력 줌 " + pickingCamera.zoom.toFixed(2) + "×"
      : "카메라 거리 " + camera.position.distanceTo(orbit.target).toFixed(1);
  const renderStart = state.profile && measuredFrame ? performance.now() : null;
  const gpuStarted =
    state.profile && measuredFrame && gpuProfile?.begin(state.profile.frames);
  shipInstances.update();
  renderer.render(scene, activeCamera);
  if (gpuStarted) gpuProfile.end();
  if (state.profile && measuredFrame) {
    state.profile.drawCalls = renderer.info.render.calls;
    state.profile.textures = renderer.info.memory.textures;
  }
  if (ms - (state.lastMapRefresh ?? 0) >= 100) {
    state.lastMapRefresh = ms;
    drawMinimap();
  }
  if (renderStart !== null)
    state.profile.ms.renderSubmit =
      (state.profile.ms.renderSubmit || 0) + performance.now() - renderStart;
});
