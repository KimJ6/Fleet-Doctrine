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
    picker,
    worldToNearestGrid,
    gridToWorld,
    cancelHyperspace,
    setError,
    syncUI,
    updatePreview,
    $,
  } = api;
  let menuOpen = false,
    anchor = { x: 0, y: 0 },
    menuFleet = null;
  const panel = $("pick-panel");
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
      target = panel.querySelector(".tactic-grid")?.getBoundingClientRect(),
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
    if (!b) {
      b = document.createElement("button");
      buttonCache.set(key, b);
    }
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
        }) || "목적지를 먼저 지정하세요.";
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
        const error = $("menu-error");
        b.closest(".operation-group")?.append(error);
        error.textContent = e.message;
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
    const title = document.createElement("header");
    title.className = "operation-header";
    const name = document.createElement("strong"), subtitle = document.createElement("span");
    name.textContent = f.displayName + " 함대"; subtitle.textContent = "작전 명령";
    title.append(name, subtitle); panel.append(title);
    const reason = commandReason(state, f, menuFleet), locked = !!reason;
    const section = (name, label) => {
      const node = document.createElement("section"); node.className = "operation-group " + name;
      const heading = document.createElement("h3"); heading.textContent = label; node.append(heading); panel.append(node); return node;
    };
    if (reason) { const p=document.createElement("p");p.className="operation-reason";p.textContent=reason;panel.append(p); }
    const target = playerTarget(f), destination = section("destination-group", "목적지");
    const summary = document.createElement("p"); summary.className="destination-value";summary.textContent=format(target);destination.append(summary);
    const actions=document.createElement("div");actions.className="destination-actions";
    if(target && !locked) actions.append(button("높이 변경",()=>startPicking(target)));
    actions.append(button("목적지 삭제",()=>execute({type:"MOVE",point:null,mode:"MOVE"}),{disabled:locked || !target}));
    destination.append(actions);
    const tacticsSection=section("tactics-group", "교전 전술"), tactics=document.createElement("div");
    tactics.className="tactic-grid";tactics.setAttribute("role","group");tactics.setAttribute("aria-label","교전 전술");
    for(const [policy,text] of Object.entries(labels)) {
      const b=button((f.tactics.policy===policy?"✓ ":"")+text,()=>execute({type:"TACTIC",policy}),{disabled:locked,pressed:f.tactics.policy===policy});
      attachTip(b,tacticHelp[policy]);tactics.append(b);
    }
    tacticsSection.append(tactics);
    const modesSection=section("movement-group", "이동 방식"), modes=document.createElement("div");
    modes.className="mode-group";modes.setAttribute("role","group");modes.setAttribute("aria-label","이동 방식");
    for(const [mode,label] of [["MOVE","편도 이동"],["PATROL","왕복 순찰"]])
      modes.append(button((f.movement.policy===mode?"✓ ":"")+label,()=>execute({type:"MOVE",point:target,mode}),{disabled:locked || !target,pressed:f.movement.policy===mode}));
    modesSection.append(modes);
    const special=section("special-group", "특수 작전");
    if(f.jump && !["FAILED","COMPLETE"].includes(f.jump.phase)) {
      const p=document.createElement("p");p.className="jump-status";p.textContent=fleetActivity(f,state)+" · "+formatWorld(f.jump.destination);special.append(p);
      if(state.phase==="PREPARATION" && f.jump.phase==="DECLARED" && !f.jump.publicLocked)
        special.append(button("도약 선언 취소",()=>{
          if(f!==ctx.selected || f.id!==menuFleet || !state.fleets.includes(f) || f.team!=="ALLY" || !cancelHyperspace(state,f))throw Error("도약을 취소할 수 없습니다.");
        }));
    } else {
      const jumpReason=commandReason(state,f,menuFleet,{jump:true}) || (!target?"목적지를 먼저 지정하세요.":!api.insideBattlefield(gridToWorld(target))?"전장 안의 목적지가 필요합니다.":gridToWorld(target).distanceToSquared(f.anchor)<1?"현재 위치와 다른 목적지를 선택하세요.":"");
      const jumpButton=button("초공간 도약",()=>execute({type:"JUMP",point:target,policy:f.tactics.policy}),{disabled:!!jumpReason});
      if(jumpReason)jumpButton.title=jumpReason;
      attachTip(jumpButton,"이번 전투 종료 10초 전 출발 · 다음 전투 5초 출현, 7.6초 전투 활성화 · 출발 턴 시작 거점 수입 중단");
      special.append(jumpButton);
      if(jumpReason && !reason){const p=document.createElement("p");p.className="operation-reason";p.textContent=jumpReason;special.append(p);}
    }
    const error=document.createElement("p");error.id="menu-error";error.setAttribute("role","status");error.className="operation-error";panel.append(error);
    position();
  }
  function openMenu(event) {
    if (ctx.draft) return;
    menuFleet = ctx.selected?.id;
    if (!menuFleet) return;
    anchor = { x: event.clientX, y: event.clientY };
    menuOpen = true;
    panel.hidden = false;
    render();
  }
  function startPicking(point) {
    const f = ctx.selected,
      reason = commandReason(state, f, f?.id);
    if (reason) throw Error(reason);
    const existing = playerTarget(f),
      rawY = existing?.iy ?? worldToNearestGrid(f.anchor).iy;
    const initial = Math.max(
      worldToNearestGrid({ x: 0, y: api.BATTLEFIELD.min.y, z: 0 }).iy,
      Math.min(
        worldToNearestGrid({ x: 0, y: api.BATTLEFIELD.max.y, z: 0 }).iy,
        rawY,
      ),
    );
    ctx.draft = { fleetId: f.id, ix: point.ix, iz: point.iz, iy: initial };
    menuFleet = f.id;
    closeMenu();
    picker.clearPointer();
    syncUI();
  }
  function endPicking() {
    if (!ctx.draft) return;
    ctx.draft = null;
    picker.hide();
    syncUI();
  }
  function commitPick(event) {
    if (!ctx.draft) return;
    const f = ctx.selected,
      d = ctx.draft;
    if (!f || f.id !== d.fleetId || commandReason(state, f, d.fleetId)) {
      endPicking();
      return;
    }
    const sample = picker.sampleY(event);
    if (!sample) return;
    try {
      executePlayerCommand(
        state,
        f,
        d.fleetId,
        { type: "MOVE", point: sample.point, mode: f.movement.policy },
        api,
      );
      endPicking();
    } catch (e) {
      setError(e.message);
    }
  }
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
  for (const node of [panel])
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
    openMenu,
  };
}
