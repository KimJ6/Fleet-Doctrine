import {
  tacticNames,
  tacticHelp,
  formatWorld,
  fleetActivity,
} from "./status-ui.js";
import * as THREE from "three";
import {
  commandReason,
  executePlayerCommand,
  playerTarget,
} from "./command-draft.js";
export function createCommandEditor(ctx, api) {
  const {
    state,
    renderer,
    camera,
    orbit,
    pickingCamera,
    cameraKeys,
    clearPointer,
    resizeViewport,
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
    cancelHyperspace,
    setError,
    syncUI,
    updatePreview,
    $,
  } = api;
  let menuOpen = false,
    anchor = { x: 0, y: 0 },
    worldAnchor = null,
    lastPointer = null,
    menuFleet = null;
  const panel = $("pick-panel"),
    toolbar = $("pick-toolbar");
  const labels = tacticNames;
  const tip = document.createElement("div");
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  tip.style.cssText =
    "position:fixed;z-index:40;max-width:240px;padding:6px;background:#101e2d;border:1px solid #71d8cc;border-radius:5px;font-size:12px;pointer-events:none";
  document.body.append(tip);
  const hideTip = () => {
    tip.hidden = true;
  };
  function attachTip(b, text) {
    b.setAttribute("aria-description", text);
    b._tipText = text;
    if (b._tipAttached) return;
    b._tipAttached = true;
    const show = () => {
      const r = b.getBoundingClientRect();
      tip.textContent = b._tipText;
      tip.hidden = false;
      const box = tip.getBoundingClientRect();
      tip.style.left =
        Math.max(4, Math.min(innerWidth - box.width - 4, r.left)) + "px";
      tip.style.top = Math.max(4, r.top - box.height - 5) + "px";
    };
    b.addEventListener("mouseenter", show);
    b.addEventListener("focus", show);
    b.addEventListener("mouseleave", hideTip);
    b.addEventListener("blur", hideTip);
  }
  const execute = (cmd) =>
    executePlayerCommand(state, ctx.selected, menuFleet, cmd, api);
  const format = (p) => (p ? formatWorld(gridToWorld(p)) : "미지정");
  function closeMenu() {
    hideTip();
    menuOpen = false;
    panel.hidden = true;
  }
  function position() {
    const rect = renderer.domElement.getBoundingClientRect(),
      dock = $("command-dock"),
      d = document.body.classList.contains("fleet-open")
        ? dock.getBoundingClientRect()
        : null,
      left = Math.max(4, rect.left, d?.right ?? rect.left),
      right = Math.min(innerWidth - 4, rect.right),
      top = Math.max(4, rect.top),
      bottom = Math.min(innerHeight - 4, rect.bottom);
    panel.style.maxWidth = Math.max(40, right - left) + "px";
    panel.style.maxHeight = Math.max(40, bottom - top) + "px";
    const box = panel.getBoundingClientRect(),
      target = panel.querySelector(".menu-target")?.getBoundingClientRect(),
      cx = target ? target.left + target.width / 2 - box.left : box.width / 2,
      cy = target
        ? target.top + target.height / 2 - box.top
        : Math.min(20, box.height / 2);
    panel.style.left =
      Math.max(left, Math.min(anchor.x - cx, right - box.width)) + "px";
    panel.style.top =
      Math.max(top, Math.min(anchor.y - cy, bottom - box.height)) + "px";
  }
  const buttonCache = new Map();
  function button(text, action, { disabled = false, pressed = null } = {}) {
    const key = text.replace(/^✓\s*/, "");
    let b = buttonCache.get(key);
    if (!b) { b = document.createElement("button"); buttonCache.set(key, b); }
    b.type = "button";
    b.textContent = text;
    b.dataset.actionName = text.replace(/^✓\s*/, "");
    b.disabled = disabled;
    b.title = "";
    b.removeAttribute("aria-pressed");
    if (disabled)
      b.title =
        commandReason(state, ctx.selected, menuFleet, {
          jump: text === "초공간 도약",
        }) ||
        "목적지를 먼저 지정하세요.";
    if (pressed !== null) b.setAttribute("aria-pressed", String(pressed));
    b.onclick = () => {
      if (b.getAttribute("aria-pressed") === "true") return;
      const focused = document.activeElement === b;
      try {
        action();
        setError("");
        render();
        syncUI();
        updatePreview();
        if (focused && menuOpen)
          [...panel.querySelectorAll("button")]
            .find(
              (next) =>
                next.dataset.actionName === b.dataset.actionName &&
                !next.disabled,
            )
            ?.focus({ preventScroll: true });
      } catch (e) {
        $("menu-error").textContent = e.message;
      }
    };
    return b;
  }
  function render() {
    if (!menuOpen) return;
    const f = ctx.selected;
    if (!f || f.id !== menuFleet || !state.fleets.includes(f)) {
      closeMenu();
      return;
    }
    hideTip();
    panel.replaceChildren();
    const title = document.createElement("h3");
    title.textContent = f.displayName + " 함대 · 작전 명령";
    panel.append(title);
    const reason = commandReason(state, f, menuFleet),
      locked = !!reason;
    const status = document.createElement("p");
    status.className = "hint";
    status.textContent = reason;
    status.hidden = !reason;
      const target = playerTarget(f),
        pick = button("목적지 선택", () => startPicking("MOVE"), {
          disabled: locked,
        });
      pick.className = "menu-target";
      const small = document.createElement("small"),
        world = target ? gridToWorld(target) : null;
      small.textContent = world
        ? "X " + world.x + " · Y " + world.y + " · Z " + world.z
        : "미지정 · 제자리 유지";
      pick.append(small);
      panel.append(pick);
      const tactics = document.createElement("div");
      tactics.className = "tactic-grid";
      tactics.setAttribute("role", "group");
      tactics.setAttribute("aria-label", "교전 전술");
      for (const [policy, text] of Object.entries(labels)) {
        const b = button(
          (f.tactics.policy === policy ? "✓ " : "") + text,
          () => execute({ type: "TACTIC", policy }),
          { disabled: locked, pressed: f.tactics.policy === policy },
        );
        attachTip(b, tacticHelp[policy]);
        tactics.append(b);
      }
      panel.append(tactics);
      const modes = document.createElement("div");
      modes.className = "mode-group";
      modes.setAttribute("role", "group");
      modes.setAttribute("aria-label", "이동 방식");
      modes.append(
        button(
          (f.movement.policy === "MOVE" ? "✓ " : "") + "편도 이동",
          () => execute({ type: "MOVE", point: target, mode: "MOVE" }),
          {
            disabled: locked || !target,
            pressed: f.movement.policy === "MOVE",
          },
        ),
        button(
          (f.movement.policy === "PATROL" ? "✓ " : "") + "왕복 순찰",
          () => execute({ type: "MOVE", point: target, mode: "PATROL" }),
          {
            disabled: locked || !target,
            pressed: f.movement.policy === "PATROL",
          },
        ),
      );
      panel.append(
        modes,
        button(
          "목적지 삭제",
          () => execute({ type: "MOVE", point: null, mode: "MOVE" }),
          { disabled: locked || !target },
        ),
      );
      if (f.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase)) {
        const p = document.createElement("p");
        p.textContent =
          fleetActivity(f, state) +
          " · 도약 목적지 " +
          formatWorld(f.jump.destination);
        panel.append(p);
        if (
          state.phase === "PREPARATION" &&
          f.jump.phase === "DECLARED" &&
          !f.jump.publicLocked
        )
          panel.append(
            button("도약 선언 취소", () => {
              if (
                f !== ctx.selected ||
                f.id !== menuFleet ||
                !state.fleets.includes(f) ||
                f.team !== "ALLY" ||
                !cancelHyperspace(state, f)
              )
                throw Error("도약을 취소할 수 없습니다.");
            }),
          );
      } else {
        const jumpReason = commandReason(state, f, menuFleet, { jump: true }) ||
          (!target ? "목적지를 먼저 지정하세요." :
           !api.insideBattlefield(gridToWorld(target)) ? "전장 안의 목적지가 필요합니다." :
           gridToWorld(target).distanceToSquared(f.anchor) < 1 ? "현재 위치와 다른 목적지를 선택하세요." : "");
        const jumpButton = button("초공간 도약", () => execute({ type: "JUMP", point: target, policy: f.tactics.policy }), { disabled: !!jumpReason });
        if (jumpReason) {
          jumpButton.title = jumpReason;
          if (!reason) { status.textContent = jumpReason; status.hidden = false; }
        }
        attachTip(jumpButton, "이번 전투 종료 10초 전 출발 · 다음 전투 5초 출현, 7.6초 전투 활성화 · 출발 턴 시작 거점 수입 중단");
        panel.append(jumpButton);
      }
    const error = document.createElement("p");
    error.id = "menu-error";
    error.setAttribute("role", "status");
    panel.append(status, error);
    position();
  }
  function openMenu(event) {
    if (ctx.draft) return;
    menuFleet = ctx.selected?.id;
    if (!menuFleet) return;
    anchor = { x: event.clientX, y: event.clientY };
    lastPointer = anchor;
    const rect = renderer.domElement.getBoundingClientRect();
    pickNdc.set(
      ((anchor.x - rect.left) / rect.width) * 2 - 1,
      (-(anchor.y - rect.top) / rect.height) * 2 + 1,
    );
    pickRay.setFromCamera(pickNdc, camera);
    pickPlane.set(new THREE.Vector3(0, 1, 0), 0);
    const hit = pickRay.ray.intersectPlane(pickPlane, pickWorld);
    worldAnchor = hit
      ? {
          x: THREE.MathUtils.clamp(hit.x, BATTLEFIELD.min.x, BATTLEFIELD.max.x),
          z: THREE.MathUtils.clamp(hit.z, BATTLEFIELD.min.z, BATTLEFIELD.max.z),
        }
      : { x: orbit.target.x, z: orbit.target.z };
    menuOpen = true;
    panel.hidden = false;
    render();
  }
  function startPicking(kind) {
    const reason = commandReason(state, ctx.selected, menuFleet);
    if (reason) throw Error(reason);
    const center = worldAnchor;
    const f = ctx.selected,
      reference = playerTarget(f);
    const visible =
      2 *
      Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2) *
      camera.position.distanceTo(orbit.target);
    pickingCamera.zoom = THREE.MathUtils.clamp(
      150 / Math.max(visible, 1e-6),
      1.25,
      8,
    );
    ctx.draft = {
      kind,
      phase: "PICK_XZ",
      heightPlane: "YZ",
      fleetId: f.id,
      ix: null,
      iz: null,
      xzCenter: center,
      target: reference,
      snapshot: {
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        zoom: camera.zoom,
        target: orbit.target.clone(),
        enabled: orbit.enabled,
      },
    };
    menuOpen = false;
    panel.hidden = true;
    document.body.classList.add("picking");
    resizeViewport();
    cameraKeys.clear();
    orbit.enabled = false;
    ctx.activeCamera = pickingCamera;
    pickGrid.visible = true;
    pickMarker.visible = false;
    toolbar.hidden = false;
    setPickingView();
    syncUI();
    updatePreview();
  }
  function endPicking(reopen = true) {
    if (!ctx.draft) return;
    if (lastPointer) anchor = { ...lastPointer };
    const snap = ctx.draft.snapshot;
    clearPointer();
    ctx.draft = null;
    ctx.previewKey = "";
    ctx.activeCamera = camera;
    document.body.classList.remove("picking");
    resizeViewport();
    const damping = orbit.enableDamping;
    orbit.enableDamping = false;
    orbit.update();
    camera.position.copy(snap.position);
    camera.quaternion.copy(snap.quaternion);
    camera.zoom = snap.zoom;
    camera.updateProjectionMatrix();
    orbit.target.copy(snap.target);
    orbit.update();
    orbit.enableDamping = damping;
    orbit.enabled = snap.enabled;
    cameraKeys.clear();
    pickGrid.visible =
      pickMarker.visible =
      pickGuide.visible =
      pickColumn.visible =
      pickRow.visible =
        false;
    toolbar.hidden = true;
    syncUI();
    updatePreview();
    if (reopen && ctx.selected?.id === menuFleet) {
      menuOpen = true;
      panel.hidden = false;
      render();
    }
  }
  function commitPick(event) {
    if (!ctx.draft) return;
    const sample = samplePick(event);
    if (!sample) {
      $("pick-info").textContent = "전장 안의 칸을 선택하세요.";
      return;
    }
    const d = ctx.draft;
    if (d.phase === "PICK_XZ") {
      d.xzCenter = { x: pickingCamera.position.x, z: pickingCamera.position.z };
      d.xzZoom = pickingCamera.zoom;
      d.ix = sample.point.ix;
      d.iz = sample.point.iz;
      d.phase = "PICK_Y";
      setPickingView();
      return;
    }
    try {
      execute({
        type: "MOVE",
        point: sample.point,
        mode: ctx.selected.movement.policy,
      });
      endPicking();
    } catch (e) {
      $("pick-info").textContent = e.message;
    }
  }
  $("pick-cancel").onclick = () => {
    endPicking();
  };
  $("pick-back").onclick = () => {
    if (ctx.draft?.phase === "PICK_Y") {
      ctx.draft.phase = "PICK_XZ";
      if (ctx.draft.xzZoom) pickingCamera.zoom = ctx.draft.xzZoom;
      setPickingView();
    }
  };
  document.querySelectorAll("[data-pick-plane]").forEach(
    (b) =>
      (b.onclick = () => {
        if (!ctx.draft || ctx.draft.phase !== "PICK_Y") return;
        ctx.draft.heightY = pickingCamera.position.y;
        ctx.draft.heightPlane = b.dataset.pickPlane;
        setPickingView();
      }),
  );
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (ctx.draft) {
      e.preventDefault();
      endPicking();
    } else if (menuOpen) {
      e.preventDefault();
      closeMenu();
      syncUI();
    }
  });
  window.addEventListener("pointermove", (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
  });
  renderer.domElement.parentElement.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!ctx.draft) openMenu(e);
  });
  renderer.domElement.addEventListener(
    "pointerdown",
    (e) => {
      if (menuOpen && e.button === 0) {
        closeMenu();
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    true,
  );
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (ctx.draft) showPick(e);
  });
  renderer.domElement.addEventListener(
    "wheel",
    (e) => {
      if (!ctx.draft) return;
      e.preventDefault();
      pickingCamera.zoom = THREE.MathUtils.clamp(
        pickingCamera.zoom * Math.exp(-e.deltaY * 0.001),
        1.25,
        8,
      );
      pickingCamera.updateProjectionMatrix();
    },
    { passive: false },
  );
  for (const node of [panel, toolbar])
    for (const type of [
      "pointerdown",
      "pointerup",
      "click",
      "contextmenu",
      "wheel",
    ])
      node.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === "contextmenu") e.preventDefault();
      });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (
        menuOpen &&
        !panel.contains(e.target) &&
        e.target !== renderer.domElement
      ) {
        closeMenu();
        syncUI();
      }
    },
    true,
  );
  window.addEventListener("resize", () => {
    if (menuOpen) position();
  });
  return {
    startPicking,
    endPicking,
    commitPick,
    refreshDraft: render,
    isMenuOpen: () => menuOpen,
    closeMenu,
  };
}
