export const zoneColors = Object.freeze({
  ALLY: 0x59c8ff,
  ENEMY: 0xff7777,
  NEUTRAL: 0xbfbfbf,
  HOME: 0xd79232,
  ENHANCED: 0xeeeeee,
});
export const zoneFactionColor = (faction) =>
  zoneColors[faction] ?? zoneColors.NEUTRAL;
// Public visibility belongs to the jump itself, not the short-lived AI planning session.
export function hasPublicJumpDestination(fleet) {
  const jump = fleet?.jump;
  return !!(
    (!fleet?.ships || fleet.ships.some((ship) => ship.alive)) &&
    jump?.publicLocked &&
    jump.destination &&
    !jump.returnOnly &&
    jump.result !== "RETURNED" &&
    [
      "DECLARED",
      "CHARGING",
      "DEPARTURE_PENDING",
      "IN_TRANSIT",
      "ARRIVAL_PENDING",
      "ARRIVING",
      "ACTIVATION_PENDING",
    ].includes(jump.phase)
  );
}
export const tacticNames = Object.freeze({
  COLUMN: "단종진",
  LINE: "일자진",
  BREAKTHROUGH: "어린진",
  POINT_DEFENSE: "원형진",
});
export const tacticHelp = Object.freeze({
  COLUMN: "경로를 추종하며 차단 시 대치합니다.",
  LINE: "작전 경로 주변에서 자율 요격하고 전면 교전합니다.",
  BREAKTHROUGH: "전방 적 진형을 돌파합니다.",
  POINT_DEFENSE:
    "현재 목적지를 방어합니다. 목적지가 없으면 현재 위치를 방어합니다.",
});
export const formatWorld = (p) =>
  "(" +
  p
    .toArray()
    .map((x) => Math.round(x * 10) / 10)
    .join(", ") +
  ")";
export function fleetOrderSummary(f, gridToWorld) {
  const fmt = formatWorld;
  if (f.jump?.phase === "DECLARED")
    return "도약 목적지 " + fmt(f.jump.destination);
  let text = "목적지 미지정";
  const m = f.movement;
  if (m.policy === "PATROL" && m.patrolPoints?.length) {
    const points = m.patrolPoints;
    text =
      points.length === 2
        ? "왕복 순찰 · 출발지 " +
          fmt(gridToWorld(points[1])) +
          " ↔ 목적지 " +
          fmt(gridToWorld(points[0]))
        : "순찰 " +
          fmt(gridToWorld(points[m.activeIndex ?? 0])) +
          " · " +
          points.length +
          "개 지점";
  } else if (m.movePoint) text = "목적지 " + fmt(gridToWorld(m.movePoint));
  if (f.tactics.policy === "POINT_DEFENSE" && f.tactics.defenseAnchor)
    text += " · 방어 거점 " + fmt(gridToWorld(f.tactics.defenseAnchor));
  return text;
}
export function fleetActivity(f, state) {
  if (f.jump) {
    const j = f.jump,
      phases = {
        DECLARED: "도약 선언 완료",
        CHARGING: j.ready ? "도약 대기" : "도약 준비 · 진형 구축 중",
        DEPARTURE_PENDING: "초공간 이탈",
        IN_TRANSIT:
          state.turnId === j.turnId &&
          state.time - (j.departureStart ?? 0) < 2.6
            ? "초공간 이탈"
            : "초공간 이동 중",
        ARRIVAL_PENDING: "도착 준비",
        ARRIVING: "도착 · 순차 출현 중",
        ACTIVATION_PENDING: "도착 마무리",
        COMPLETE: "도약 완료",
        FAILED: "도약 실패",
        RETURN_PENDING: "복귀 공간 대기",
        RETURN_WAIT: "복귀 공간 대기",
      };
    if (
      phases[j.phase] &&
      (j.phase !== "COMPLETE" ||
        (j.completedTurnId === state.turnId &&
          (state.phase !== "PREPARATION" || state.remaining > 0)))
    )
      return phases[j.phase] + (j.reason ? " · " + j.reason : "");
  }
  const e = f.encounter;
  if (f.columnGoalBlocked) return "전장 경계로 진형 배치 불가";
  if (e.active) {
    const activity = e.breakthrough
      ? {
          FORMATION: "돌파 준비 중",
          CHARGE: "돌파 진입 중",
          TRANSIT: "돌파 중",
        }[e.breakthrough.phase] || "돌파 중"
      : e.policy === "LINE"
        ? e.lineBoundary
          ? "작전 범위 한계 · 대치"
          : e.lineEngaged || f.safetyStop
            ? "대치 사격 중"
            : "적 함대 접근 중"
        : e.arrived
          ? "거점 방어 중"
          : f.assembly?.phase === "ASSEMBLE"
            ? "원형진 구성 중"
            : "거점 이동 중";
    const enemy = state.fleets.find((other) => other.id === e.enemyId);
    return activity + (enemy ? " · " + enemy.displayName + " 함대" : "");
  }
  if (f.pathBlockId) return "대치 사격 중";
  if (
    state.recoveryResult?.result === "BLOCKED" &&
    f.ships.some(
      (ship) =>
        ship.id === state.recoveryResult.requester ||
        ship.id === state.recoveryResult.other,
    )
  )
    return "아군 교착: 이동 공간을 확보하지 못함";
  if (f.assembly?.phase === "ASSEMBLE") return "어린진 구성 중";
  if (f.arrived && f.movement.movePoint) return "목적지 도착";
  return f.movement.policy === "PATROL"
    ? "순찰 중"
    : f.movement.movePoint
      ? "이동 중"
      : "제자리 대기";
}
export function createStatusUI({
  $,
  state,
  SCORE_CONFIG,
  ECONOMY_CONFIG,
  tacticLabels,
  getSlots,
  getContext,
  getShipPrice,
  incomeFor,
  CONFIG,
  COMMAND_GRID,
}) {
  $("hud").setAttribute("aria-live", "off");
  const legend = document.querySelector(".legend-short");
  if (legend) {
    legend.replaceChildren();
    for (const [name, style] of [
      ["일반", "border-top:2px solid #bfbfbf"],
      ["강화", "border-top:4px double #eee"],
      ["시작", "border-top:4px double #d79232"],
    ]) {
      const item = document.createElement("span"),
        swatch = document.createElement("i");
      swatch.style.cssText =
        "display:inline-block;width:18px;margin-right:3px;vertical-align:middle;" +
        style;
      item.style.marginRight = "7px";
      item.append(swatch, document.createTextNode(name));
      legend.append(item);
    }
  }
  $("zone-legend").append(
    document.createTextNode(" 지도에서 !는 경합, ×는 득점 비활성 상태입니다."),
  );
  for (const [id, text, style] of [
    ["show-movement", "이동 방향", "border-top:2px solid #51b7a2"],
    ["show-targets", "공격 표적", "border-top:2px dashed #ffd46a"],
    ["show-formations", "함대 전술 및 상태", "border:1px solid #9fb3c6"],
    ["show-ship-brackets", "함선 선택 표시", "border:1px solid #b7c7d5"],
  ]) {
    const input = $(id),
      label = input.closest("label"),
      swatch = document.createElement("span");
    const name = document.createElement("span");
    name.textContent = text;
    swatch.setAttribute("aria-hidden", "true");
    swatch.className = "display-swatch";
    swatch.style.cssText = style;
    label.replaceChildren(input, name, swatch);
  }
  const incomeTip = document.createElement("div");
  incomeTip.hidden = true;
  incomeTip.setAttribute("role", "tooltip");
  incomeTip.style.cssText =
    "position:fixed;z-index:40;max-width:230px;padding:8px;background:#101e2d;border:1px solid #71d8cc;border-radius:5px;font-size:12px;white-space:pre-line;pointer-events:none";
  document.body.append(incomeTip);
  for (const id of ["ally-income", "enemy-income"]) {
    const el = $(id),
      show = () => {
        incomeTip.textContent = el.title.replaceAll(" · ", "\n");
        incomeTip.hidden = false;
        const r = el.getBoundingClientRect(),
          box = incomeTip.getBoundingClientRect();
        incomeTip.style.left =
          Math.max(4, Math.min(innerWidth - box.width - 4, r.left)) + "px";
        incomeTip.style.top =
          Math.max(4, Math.min(innerHeight - box.height - 4, r.bottom + 4)) +
          "px";
      },
      hide = () => {
        incomeTip.hidden = true;
      };
    el.addEventListener("mouseenter", show);
    el.addEventListener("focus", show);
    el.addEventListener("mouseleave", hide);
    el.addEventListener("blur", hide);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        hide();
        el.blur();
        e.stopPropagation();
      }
    });
  }
  let diagnosticFleet = null,
    diagnosticAt = -Infinity,
    diagnosticText = "";
  function formationDiagnostic(f) {
    const e = f.encounter,
      b = e.breakthrough;
    if (!e.active || (!b && e.policy !== "POINT_DEFENSE")) return "";
    const now = performance.now();
    if (diagnosticFleet === f && now - diagnosticAt < 500)
      return diagnosticText;
    diagnosticFleet = f;
    diagnosticAt = now;
    const points = getSlots(f);
    let maxError = 0,
      maxRelativeSpeed = 0;
    for (let i = 0; i < f.ships.length; i++) {
      const s = f.ships[i];
      if (!s.alive || !points[i]) continue;
      maxError = Math.max(maxError, s.position.distanceTo(points[i]));
      maxRelativeSpeed = Math.max(
        maxRelativeSpeed,
        s.velocity
          .clone()
          .sub(f.slotReferenceVelocities?.[i] ?? f.velocity)
          .length(),
      );
    }
    const common =
      " 준비도=" +
      Math.round((f.formationRatio ?? 0) * 100) +
      "% 최대슬롯오차=" +
      maxError.toFixed(2) +
      " 최대상대속도=" +
      maxRelativeSpeed.toFixed(2);
    if (b) {
      const direction = b.axis.clone().normalize(),
        forward = direction.clone().set(0, 0, 1).applyQuaternion(f.rotation),
        angle =
          (Math.acos(Math.max(-1, Math.min(1, forward.dot(direction)))) * 180) /
          Math.PI;
      diagnosticText =
        " · 돌파진단 단계=" +
        b.phase +
        " 경과/제한=" +
        b.time.toFixed(1) +
        "/" +
        b.timeLimit.toFixed(1) +
        "초 정렬각=" +
        angle.toFixed(1) +
        "°" +
        common;
    } else
      diagnosticText =
        " · 거점진단 거리=" +
        (e.defensePoint
          ? f.anchor.distanceTo(e.defensePoint).toFixed(2)
          : "--") +
        " 정체시간=" +
        (e.defenseStallTime ?? 0).toFixed(1) +
        "초" +
        common;
    return diagnosticText;
  }

  function updateStatus() {
    const { selected, draft } = getContext();
    const fmt = (n) =>
      Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 2 });
    for (const [team, id] of [
      ["ALLY", "ally"],
      ["ENEMY", "enemy"],
    ]) {
      const score = state.scores[team];
      $(id + "-score").textContent = fmt(score);
      $(id + "-gauge").value = Math.max(
        0,
        Math.min(100, (100 * score) / SCORE_CONFIG.victory),
      );
      const el = $(id + "-income");
      el.hidden = state.phase === "RESULT";
      if (!el.hidden) {
        const inc = incomeFor(state, team);
        el.textContent =
          "+" +
          fmt(inc.total) +
          "점/초" +
          (inc.forecast ? " · 예상" : inc.paused ? " · 정지" : "");
        el.title =
          "활성 거점 " +
          inc.activeZoneCount +
          "개: +" +
          fmt(inc.zoneIncome) +
          " · 시작 거점 기본: " +
          (inc.homeIncomeDisabled ? "중단" : fmt(inc.homeBase)) +
          " · 현재 소유 " +
          inc.ownedZoneCount +
          "개: " +
          (inc.homeIncomeDisabled ? "중단" : fmt(inc.ownedBonus)) +
          " · 최대 소유 " +
          inc.maximumOwnedCount +
          "개: " +
          (inc.homeIncomeDisabled ? "중단" : fmt(inc.maximumBonus)) +
          " · 합계 " +
          fmt(inc.total) +
          (inc.homeIncomeDisabled
            ? inc.forecast
              ? " · 다음 전투 도약으로 중단 예정"
              : " · 도약으로 중단"
            : "");
        el.setAttribute("aria-label", el.textContent + " · " + el.title);
      }
    }
    $("victory-score").textContent = fmt(SCORE_CONFIG.victory);
    $("time-gauge").hidden =
      state.phase === "RESULT" || state.phase === "PREPARATION";
    $("time-gauge").value = Math.max(
      0,
      Math.min(100, (100 * state.remaining) / CONFIG.duration),
    );
    $("hud").textContent =
      state.phase === "RESULT"
        ? (state.result === "DRAW"
            ? "무승부"
            : state.result === "ALLY"
              ? "아군 승리"
              : "적군 승리") +
          (state.resultReason === "HOME_CAPTURE" ? " · 시작 거점 점령" : "")
        : state.phase === "RUNNING"
          ? state.turnId +
            (state.simulationPaused ? "턴 · 일시정지 · " : "턴 · 전투 중 · ") +
            state.remaining.toFixed(1) +
            "초"
          : draft
            ? "위치 지정 중"
            : state.time === 0
              ? "전투 준비"
              : "다음 전투 준비 · " + (state.turnId + 1) + "턴";
    const jumps = state.fleets.filter(
        (f) =>
          f.jump && f.ships.some((ship) => ship.alive) &&
          (hasPublicJumpDestination(f) ||
            ((f.team === "ALLY" || f.jump.publicLocked) &&
              (f.jump.phase === "FAILED" || f.jump.returnOnly))),
      ),
      notice = $("jump-notice");
    notice.hidden = !jumps.length;
    const correction = "위치 보정: 함대 전체 각 축 ±" + (2 * COMMAND_GRID.displaySpacing) +
      ", 개별 함선 각 축 ±" + (2 * COMMAND_GRID.displaySpacing) + "/±" +
      (3 * COMMAND_GRID.displaySpacing) + "/±" + (4 * COMMAND_GRID.displaySpacing);
    const items = jumps.map((f) => ({
      id:f.id, team:f.team, name:f.displayName, activity:fleetActivity(f,state),
      destination:hasPublicJumpDestination(f) ? formatWorld(f.jump.destination) : "",
      turn:hasPublicJumpDestination(f) ? f.jump.turnId + 1 : null,
    }));
    const key=JSON.stringify(items);
    if(notice.dataset.key !== key) {
      notice.dataset.key=key;
      const heading=document.createElement("h3");heading.textContent="도약 현황";
      const entries=items.map(item=>{
        const article=document.createElement("article");article.className="jump-entry";article.tabIndex=0;
        article.title=correction;article.setAttribute("aria-description",correction);
        const name=document.createElement("strong");name.textContent=(item.team==="ALLY"?"아군 ":"적 ")+item.name+" 함대";
        const status=document.createElement("span");status.className="jump-entry-status";status.textContent=item.activity;
        article.append(name,status);
        if(item.destination){const destination=document.createElement("span");destination.textContent="목적지 "+item.destination;const timing=document.createElement("span");timing.textContent=item.turn+"턴 · 출현 5초 · 활성화 7.6초";article.append(destination,timing);}
        return article;
      });
      notice.replaceChildren(heading,...entries);
    }
    if (!selected && state.profile && $("debug-menu").open)
      $("debug-target").textContent = "선택한 함대 없음";
    const e = selected?.encounter;
    if (selected && state.profile && $("debug-menu").open) {
      const p = state.profile,
        frame = p?.frameSummary,
        ai = state.enemyAiMemory?.lastDecision,
        worker = ai?.plan?.workerDiagnostics,
        ms = (value) =>
          Number.isFinite(value) ? value.toFixed(1) : "unavailable";
      const metrics = p
        ? " · PROFILE background=" +
          p.spaceBackground?.resolution +
          "px bake=" +
          p.spaceBackground?.milliseconds.toFixed(1) +
          "ms calls=" +
          p.drawCalls +
          " textures=" +
          p.textures +
          " geometries=" +
          p.geometries +
          " heap-MiB=" +
          (Number.isFinite(p.heapBytes)
            ? (p.heapBytes / 1048576).toFixed(1)
            : "unavailable") +
          " ai-worker/roundtrip/snapshot/commit=" +
          [
            worker?.computeMs,
            worker?.roundTripMs,
            ai?.snapshotMs,
            ai?.mainCommitMs,
          ]
            .map(ms)
            .join("/") +
          "ms" +
          " gpu-p95=" +
          (p.gpuP95 === undefined
            ? "unavailable"
            : p.gpuP95.toFixed(2) + "ms/" + p.gpuSamples) +
          " ticks=" +
          p.ticks +
          " shots=" +
          p.shots +
          " frames=" +
          p.frames +
          " wall=" +
          p.wallMs.toFixed(0) +
          "ms capped=" +
          p.cappedMs.toFixed(1) +
          "ms dropped=" +
          p.droppedStepMs.toFixed(1) +
          "ms drop-count=" +
          p.droppedFrames +
          " max-drop=" +
          p.maxDroppedMs.toFixed(1) +
          "ms capped-count=" +
          p.cappedFrames +
          " max-frame=" +
          p.maxFrameMs.toFixed(1) +
          "ms" +
          (frame
            ? " frame-p50/p95/p99=" +
              [frame.p50, frame.p95, frame.p99]
                .map((v) => v.toFixed(1))
                .join("/") +
              "ms samples=" +
              frame.samples
            : "") +
          " " +
          Object.entries(p.ms)
            .map(([k, v]) => k + "=" + v.toFixed(1) + "ms")
            .join(" ")
        : "";
      $("debug-target").textContent =
        "이동 목표 " +
        selected.destination
          .toArray()
          .map((x) => x.toFixed(1))
          .join(", ") +
        " · " +
        (e.policy || "MOVEMENT") +
        (p ? formationDiagnostic(selected) : "") +
        metrics;
    }
  }
  return { updateStatus };
}
