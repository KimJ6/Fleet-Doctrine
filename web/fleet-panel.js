import { fleetOrderSummary, formatWorld } from "./status-ui.js";
import { fleetPlannedCount, fleetDisplayNumber, fleetLifecycle } from "./roster.js";
export function createFleetPanel({
  state,
  $,
  shipCards,
  getSelected,
  getDraft,
  getChosenShip,
  setChosenShip,
  getDraggedShip,
  setDraggedShip,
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
  focusFleet,
  focusShip,
  resizeViewport,
  syncUI,
  getPanelOpen,
  setPanelOpen,
  getDraggedReserve,
  setDraggedReserve,
  balance,
  ECONOMY_CONFIG,
  purchaseShip,
  getPrepareUnitView,
  getRoster,
  gridToWorld,
}) {
  let purchaseCounter = 0,
    lastFleet = null,
    lastRevision = -1,
    lastEditable = null,
    suppressCardClick = false,
    toggleTimer = null,
    recentPurchase = null,
    scrollTimer = null,
    scrollSpeed = 0;
  const cancelToggle = () => {
    if (toggleTimer !== null) clearTimeout(toggleTimer);
    toggleTimer = null;
  };
  const stopScroll = () => {
    if (scrollTimer !== null) clearInterval(scrollTimer);
    scrollTimer = null;
    scrollSpeed = 0;
  };
  const locked = (f) =>
    !!f?.jump && !["FAILED", "COMPLETE"].includes(f.jump.phase);
  const feedback = document.createElement("p");
  feedback.className = "hint";
  feedback.setAttribute("role", "status");
  $("buy-ship").closest("section").after(feedback);
  const unassignedHeading = document.createElement("h3"),
    unassignedList = document.createElement("div");
  unassignedHeading.textContent = "미배정 / 새 함대 대기";
  unassignedList.id = "unassigned-reserves";
  unassignedList.style.cssText =
    "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px";
  $("reserves").after(unassignedHeading, unassignedList);
  document.addEventListener("dragstart", cancelToggle, true);
  const headings = document.createElement("div");
  headings.className = "spacing-head";
  headings.innerHTML =
    "<span></span><span>좁게</span><span>보통</span><span>넓게</span>";
  $("spacing-content").prepend(headings);
  document.addEventListener("dragend", stopScroll, true);
  document.addEventListener("drop", stopScroll, true);
  function refreshShips() {
    const selected = getSelected(),
      draft = getDraft();
    if (!selected) {
      $("ships").replaceChildren();
      $("staged").replaceChildren();
      $("ship-details").hidden = true;
      shipCards.clear();
      lastFleet = null;
      lastRevision = -1;
      return;
    }
    let chosenShip = getChosenShip();
    if (
      chosenShip &&
      !selected.ships.some((s) => s.id === chosenShip && s.alive)
    ) {
      setChosenShip(null);
      chosenShip = null;
    }
    const editable =
        state.phase === "PREPARATION" && !draft && !locked(selected) && fleetLifecycle(state, selected) !== "DESTROYED",
      revision = selected.rosterRevision ?? 0;
    if (
      lastFleet === selected &&
      lastRevision === revision &&
      lastEditable === editable
    ) {
      updateSelection();
      return;
    }
    lastFleet = selected;
    lastRevision = revision;
    lastEditable = editable;
    const list = $("ships"),
      staged = $("staged"),
      seen = new Set();
    list.replaceChildren();
    staged.replaceChildren();
    shipCards.clear();
    for (const ship of [...selected.ships, ...(selected.stagedShips ?? [])]) {
      if (seen.has(ship.id)) continue;
      seen.add(ship.id);
      const card = document.createElement("button");
      card.type = "button";
      const isStaged = !selected.ships.some((active) => active.id === ship.id);
      card.className =
        "ship" +
        (ship.alive ? "" : " dead") +
        (isStaged ? " reserve-item" : "");
      card.dataset.shipId = ship.id;
      card.draggable = editable && ship.alive;
      card.setAttribute("aria-pressed", String(chosenShip === ship.id));
      card.parts = {};
      const name = document.createElement("span");
      name.className = "ship-name";
      name.textContent =
        (ship.displayName ?? ship.id) +
        (isStaged
          ? " · 대기"
          : ship.fieldActive === false
            ? " · 전장 비활성"
            : "");
      card.title = name.textContent;
      card.append(name);
      for (const [cls, label, value, max] of isStaged
        ? []
        : [
            ["ship-shield", "실드", ship.shield ?? 0, ship.maxShield ?? 0],
            ["ship-health", "체력", ship.hp, ship.maxHp],
          ]) {
        const bar = document.createElement("span");
        bar.className = cls;
        const fill = document.createElement("i");
        fill.style.width =
          (max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0) + "%";
        const text = document.createElement("span");
        text.className = cls === "ship-health" ? "hp-value" : "shield-value";
        text.textContent =
          !ship.alive && cls === "ship-health"
            ? "격침"
            : label + " " + value + "/" + max;
        bar.append(fill, text);
        card.append(bar);
        card.parts[cls] = { fill, text, value: null, max: null, alive: null };
      }
      card.addEventListener("click", () => {
        if (
          suppressCardClick ||
          getDraft() ||
          !selected.ships.includes(ship) ||
          !ship.alive
        )
          return;
        setChosenShip(ship.id);
        updateSelection();
        state.lastRosterRefresh = -Infinity;
        updatePanel(performance.now());
      });
      card.addEventListener("dblclick", () => {
        if (
          !suppressCardClick &&
          !getDraft() &&
          selected.ships.includes(ship) &&
          ship.alive
        )
          focusShip(ship);
      });
      card.addEventListener("dragstart", (e) => {
        suppressCardClick = true;
        setDraggedShip({ id: ship.id, fleetId: selected.id });
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", ship.id);
      });
      card.addEventListener("dragover", (e) => {
        if (getDraggedShip() && getDraggedShip().id !== ship.id && ship.alive) {
          e.preventDefault();
          card.classList.add("drop-target");
        }
      });
      card.addEventListener("dragleave", () =>
        card.classList.remove("drop-target"),
      );
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        if (
          getDraggedShip() &&
          getDraggedShip().fleetId === selected.id &&
          ship.alive
        )
          swapShips(getDraggedShip().id, ship.id);
        setDraggedShip(null);
      });
      card.addEventListener("dragend", () => {
        setTimeout(() => {
          suppressCardClick = false;
        }, 0);
        setDraggedShip(null);
        document
          .querySelectorAll(".drop-target")
          .forEach((n) => n.classList.remove("drop-target"));
      });
      (isStaged ? staged : list).append(card);
      if (!isStaged) shipCards.set(ship.id, card);
    }
    $("ship-details").hidden = !selected.ships.some((s) => s.id === chosenShip);
  }
  function updateSelection() {
    const chosen = getChosenShip();
    for (const [id, card] of shipCards)
      card.setAttribute("aria-pressed", String(chosen === id));
    $("ship-details").hidden = !shipCards.has(chosen);
  }
  function refreshInputs() {
    const selected = getSelected(),
      draft = getDraft();
    $("spacing-menu").closest("section").hidden = !selected || fleetLifecycle(state, selected) === "DESTROYED";
    if (!selected) {
      $("fleet-order-summary").hidden = true;
      $("fleet-order-summary").textContent = "";
      return;
    }
    const count = fleetPlannedCount(state, selected);
    const summary = $("fleet-order-summary");
    summary.hidden =
      state.phase !== "PREPARATION" || !selected.emptyDraft || count < 4;
    summary.textContent = summary.hidden
      ? ""
      : fleetOrderSummary(selected, gridToWorld);
    const levels = Object.values(selected.spacingLevels),
      common = levels.every((x) => x === levels[0]) ? levels[0] : null;
    $("spacing-label").textContent = common ? "" : "개별 설정";
    for (const button of document.querySelectorAll("[data-spacing]")) {
      const checked = button.dataset.spacing === common;
      button.setAttribute("aria-checked", String(checked));
      button.tabIndex =
        checked || (!common && button.dataset.spacing === "normal") ? 0 : -1;
      button.disabled =
        state.phase !== "PREPARATION" ||
        !!draft ||
        locked(selected) ||
        count <= 1;
    }
    const extent =
      count === selected.ships.length && count > 0 && slots
        ? (slots(selected), selected.size)
        : sizeForSpacing(
            count,
            selected.spacingLevels,
            selected.tactics.policy,
          );

    for (const [i, axis] of ["x", "y", "z"].entries()) {
      const field = $(`spacing-${axis}`),
        single = extent[axis] <= 1e-8;
      field.disabled =
        state.phase !== "PREPARATION" || !!draft || locked(selected) || single;
      field.title = single
        ? "이 방향은 한 층이므로 간격이 적용되지 않습니다."
        : "";
      for (const radio of field.querySelectorAll("input"))
        radio.checked = radio.value === selected.spacingLevels[axis];
    }
  }

  function refreshFleetTabs() {
    const tabs = $("fleet-tabs"),
      key = friendly.map((f) => f.id).join("|");
    if (tabs.dataset.key === key) {
      for (const button of tabs.querySelectorAll("[data-fleet-id]")) {
        const active = button.dataset.fleetId === getSelected()?.id;
        button.setAttribute("aria-selected", String(active));
        button.setAttribute("aria-expanded", String(active && getPanelOpen()));
        button.disabled = !!getDraft();
      }
      const add = $("fleet-add-slot").querySelector("[data-action=add-fleet]");
      if (add) add.disabled = state.phase !== "PREPARATION" || !!getDraft();
      return;
    }
    tabs.dataset.key = key;
    const focusedFleet = document.activeElement?.dataset?.fleetId,
      scroll = tabs.scrollTop;
    tabs.replaceChildren();
    for (const fleet of [...friendly].sort((a, b) => (fleetDisplayNumber(a) ?? Infinity) - (fleetDisplayNumber(b) ?? Infinity))) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.fleetId = fleet.id;
      button.textContent = fleet.displayName;
      button.title = fleet.displayName + " 함대";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(fleet === getSelected()));
      button.setAttribute(
        "aria-expanded",
        String(fleet === getSelected() && getPanelOpen()),
      );
      button.disabled = !!getDraft();
      button.addEventListener("click", (event) => {
        if (event.detail > 1) return;
        cancelToggle();
        if (
          state.phase === "PREPARATION" &&
          fleet.jump &&
          ["IN_TRANSIT", "ARRIVAL_PENDING", "ARRIVING", "ACTIVATION_PENDING", "RETURN_PENDING", "RETURN_WAIT"].includes(fleet.jump.phase)
        ) focusFleet(fleet);
        if (getDraft()) return;
        if (fleet !== getSelected() || !getPanelOpen()) {
          setPanelOpen(true);
          document.body.classList.add("fleet-open");
          selectFleet(fleet);
          return;
        }
        const close = () => {
          toggleTimer = null;
          if (fleet !== getSelected() || getDraft()) return;
          setPanelOpen(false);
          document.body.classList.remove("fleet-open");
          syncUI();
        };
        if (event.detail === 0) close();
        else toggleTimer = setTimeout(close, 280);
      });
      button.addEventListener("dblclick", () => {
        cancelToggle();
        if (!getDraft()) {
          if (fleet !== getSelected()) selectFleet(fleet);
          focusFleet(fleet);
        }
      });
      button.addEventListener("dragover", (e) => {
        cancelToggle();
        if (
          !locked(fleet) && fleetLifecycle(state, fleet) !== "DESTROYED" &&
          (getDraggedReserve() ||
            (getDraggedShip() && fleet !== getSelected())) &&
          state.phase === "PREPARATION" &&
          !getDraft()
        ) {
          e.preventDefault();
          button.classList.add("drop-target");
        }
      });
      button.addEventListener("dragleave", () =>
        button.classList.remove("drop-target"),
      );
      button.addEventListener("drop", (e) => {
        stopScroll();
        e.preventDefault();
        button.classList.remove("drop-target");
        if (getDraggedReserve()) {
          const result = assignReserve(
            state,
            "ALLY",
            getDraggedReserve(),
            fleet.id,
          );
          setError(result.ok ? "" : result.reason);
          refreshEconomy();
          refreshInputs();
        } else if (getDraggedShip() && fleet !== getSelected())
          transfer(getDraggedShip().id, fleet);
        setDraggedShip(null);
        setDraggedReserve(null);
      });
      tabs.append(button);
    }
    const add = document.createElement("button");
    add.type = "button";
    add.className = "fleet-add";
    add.dataset.action = "add-fleet";
    add.textContent = "+";
    add.title = "새 함대 추가";
    add.setAttribute("aria-label", "새 함대 추가");
    add.disabled = state.phase !== "PREPARATION" || !!getDraft();
    add.addEventListener("click", () => {
      const result = createEmptyFleet(state, (getSelected() ?? friendly[0])?.id);
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      friendly.push(result.fleet);
      setPanelOpen(true);
      document.body.classList.add("fleet-open");
      selectFleet(result.fleet);
      resizeViewport();
    });
    if (!friendly.length) {
      const empty = document.createElement("button");
      empty.type = "button";
      empty.textContent = "관리";
      empty.title = "함대가 없습니다. 자산 관리를 엽니다.";
      empty.setAttribute("aria-label", empty.title);
      empty.addEventListener("click", () => {
        if (getDraft()) return;
        setPanelOpen(!getPanelOpen());
        document.body.classList.toggle("fleet-open", getPanelOpen());
        syncUI();
      });
      tabs.append(empty);
    }
    $("fleet-add-slot").replaceChildren(add);
    tabs.scrollTop = scroll;
    if (focusedFleet)
      tabs
        .querySelector('[data-fleet-id="' + CSS.escape(focusedFleet) + '"]')
        ?.focus({ preventScroll: true });
  }

  function refreshEconomy() {
    if (!getPanelOpen()) return;
    const selected = getSelected(),
      draft = getDraft(),
      prepareUnitView = getPrepareUnitView();
    const prep = state.phase === "PREPARATION" && !state.result && !draft,
      price =
        balance?.shipSpecs.get($("ship-type").value)?.price ??
        ECONOMY_CONFIG.price;
    $("buy-ship").disabled =
      !prep ||
      state.scores.ALLY < price ||
      !prepareUnitView ||
      !state.assetsAvailable;
    $("buy-ship").textContent = "구매 · " + price + "점";
    $("buy-ship").title = !state.assetsAvailable
        ? "사용 가능한 함선 모델이 없습니다."
        : state.scores.ALLY < price
          ? "점수가 부족합니다."
          : "";
    const owned = state.reserves.filter(
        (r) =>
          r.team === "ALLY" &&
          (r.status === "OWNED" || r.status === "ASSIGNED"),
      ),
      activeIds = new Set((selected?.ships ?? []).map((s) => s.id)),
      stagedIds = new Set(
        (selected?.stagedShips ?? [])
          .filter((s) => s.alive && !activeIds.has(s.id))
          .map((s) => s.id),
      ),
      assigned = owned.filter(
        (r) =>
          r.status === "ASSIGNED" &&
          r.fleetId === selected?.id &&
          !stagedIds.has(r.id) &&
          !activeIds.has(r.id),
      ),
      waiting = new Set([...stagedIds, ...assigned.map((r) => r.id)]).size;
    $("fleet-title").textContent = selected ? selected.displayName + " 함대" : "함대 및 자산 관리";
    $("reserve-status").textContent =
      "생존 " +
      (selected?.ships ?? []).filter((s) => s.alive).length +
      "척 · 대기 " +
      waiting +
      "척";
    const visible = owned.filter(
        (r) =>
          !activeIds.has(r.id) &&
          !stagedIds.has(r.id) &&
          (r.fleetId === selected?.id ||
            r.status === "OWNED" ||
            r.fleetId === "NEW"),
      ),
      list = $("reserves");
    $("reserve-heading").hidden = !assigned.length && !stagedIds.size;
    unassignedHeading.hidden = !visible.some(
      (r) => r.status === "OWNED" || r.fleetId === "NEW",
    );
    list.replaceChildren();
    unassignedList.replaceChildren();
    for (const reserve of visible) {
      const item = document.createElement("div");
      item.className =
        "reserve-item" + (recentPurchase === reserve.id ? " recent" : "");
      item.draggable = prep;
      item.textContent =
        (reserve.displayName ?? reserve.id) +
        " · " +
        (reserve.status === "OWNED"
          ? "미배정"
          : reserve.fleetId === "NEW"
            ? "새 함대 대기"
            : "투입 대기") +
        (reserve.reason ? " · " + reserve.reason : "");
      item.title = item.textContent;
      item.setAttribute("aria-label", item.textContent);
      item.addEventListener("dragstart", (e) => {
        cancelToggle();
        setDraggedReserve(reserve.id);
        e.dataTransfer.setData("text/plain", reserve.id);
      });
      item.addEventListener("dragend", () => {
        stopScroll();
        setDraggedReserve(null);
      });
      (reserve.status === "OWNED" || reserve.fleetId === "NEW"
        ? unassignedList
        : list
      ).append(item);
    }
  }
  $("fleet-rail").addEventListener("dragover", (e) => {
    if (!getDraggedShip() && !getDraggedReserve()) return;
    const rail = $("fleet-rail").querySelector(".fleet-picker"),
      r = rail.getBoundingClientRect(),
      speed = e.clientY < r.top + 24 ? -8 : e.clientY > r.bottom - 24 ? 8 : 0;
    if (speed === scrollSpeed) return;
    stopScroll();
    scrollSpeed = speed;
    if (speed)
      scrollTimer = setInterval(() => {
        rail.scrollTop += scrollSpeed;
      }, 35);
  });
  for (const event of ["drop", "dragend"])
    $("fleet-rail").addEventListener(event, stopScroll);
  $("fleet-rail").addEventListener("dragleave", (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) stopScroll();
  });
  $("ship-type").addEventListener("change", () => refreshEconomy());
  if (balance)
    for (const spec of balance.shipSpecs.values())
      if (spec.enabled) {
        const name = /[�?]/.test(spec.display_name)
          ? (spec.id.startsWith("LC") ? "경순양함 " : "구축함 ") +
            spec.id.slice(-2)
          : spec.display_name;
        $("ship-type").add(new Option(spec.id + " · " + name, spec.id));
      }
  if (balance?.shipSpecs.get("LC01")?.enabled) $("ship-type").value = "LC01";
  $("buy-ship").addEventListener("click", () => {
    if (state.phase !== "PREPARATION" || state.result || getDraft())
      return;
    const result = purchaseShip(
        state,
        "ALLY",
        $("ship-type").value,
        "ui-" + ++purchaseCounter,
      ),
      assigned = result.ok && getSelected() && !locked(getSelected()) && fleetLifecycle(state, getSelected()) !== "DESTROYED"
        ? assignReserve(state, "ALLY", result.shipId, getSelected().id)
        : result.ok ? { ok: false, reason: "함대를 선택해 배정하세요." }
        : null;
    setError(
      !result.ok
        ? result.reason
        : !assigned.ok
          ? "구매한 함선을 미배정으로 보관했습니다: " + assigned.reason
          : "",
    );
    feedback.textContent = result.ok
      ? assigned.ok
        ? "함선 구매 및 배정 완료"
        : "함선 구매 완료 · 미배정"
      : result.reason || "구매 실패";
    if (result.ok) {
      recentPurchase = result.shipId;
      setTimeout(() => {
        recentPurchase = null;
        refreshEconomy();
      }, 900);
    }
    syncUI();
  });

  let lastFrameFleet = null,
    lastFrameRevision = -1;
  function updatePanel(ms) {
    if (
      getPanelOpen() &&
      getSelected() &&
      !getDraft() &&
      ms - (state.lastStructureCheck ?? 0) >= 200 &&
      !getDraggedShip() &&
      !getDraggedReserve()
    ) {
      state.lastStructureCheck = ms;
      const revision = getSelected().rosterRevision ?? 0;
      if (getSelected() !== lastFrameFleet || revision !== lastFrameRevision) {
        lastFrameFleet = getSelected();
        lastFrameRevision = revision;
        refreshShips();
        refreshInputs();
        refreshEconomy();
      }
    }
    if (
      getPanelOpen() &&
      getSelected() &&
      !getDraft() &&
      ms - (state.lastRosterRefresh ?? 0) >= 100
    ) {
      state.lastRosterRefresh = ms;
      for (const ship of getSelected().ships) {
        const card = shipCards.get(ship.id);
        if (!card) continue;
        for (const [key, label, value, max] of [
          ["ship-health", "체력", ship.hp, ship.maxHp],
          ["ship-shield", "실드", ship.shield ?? 0, ship.maxShield ?? 0],
        ]) {
          const part = card.parts[key];
          if (
            part.value === value &&
            part.max === max &&
            part.alive === ship.alive
          )
            continue;
          part.value = value;
          part.max = max;
          part.alive = ship.alive;
          part.text.textContent =
            !ship.alive && key === "ship-health"
              ? "격침"
              : label + " " + value + "/" + max;
          part.fill.style.width =
            (max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0) + "%";
        }
      }
      const selected = getSelected(),
        chosenShip = getChosenShip(),
        unit = chosenShip ? getRoster(state).shipById.get(chosenShip) : null;
      if (
        unit?.alive &&
        unit.fleetId === selected.id &&
        !$("ship-details").hidden
      ) {
        const counts = new Map();
        for (const weapon of unit.fieldActive === false
          ? []
          : (unit.weapons ?? [])) {
          const target = getRoster(state).liveShipById.get(weapon.targetId);
          if (
            target?.alive &&
            getRoster(state).teamByFleet.get(target.fleetId) !== selected.team
          )
            counts.set(
              target.displayName ?? target.id,
              (counts.get(target.displayName ?? target.id) || 0) + 1,
            );
        }
        const moving =
          unit.fieldActive !== false && unit.displayMoveMode === "MOVE";
        $("ship-detail-text").textContent =
          (unit.displayName ?? unit.id) +
          "\n" +
          (unit.fieldActive === false ? "전장 비활성\n" : "") +
          "현재 이동: " +
          (moving ? "이동 중" : "정지") +
          (moving && unit.displayMoveTarget
            ? "\n기동 목표 " + formatWorld(unit.displayMoveTarget)
            : "") +
          "\n공격 표적 " +
          ([...counts].map(([id, n]) => id + " (" + n + "문)").join(", ") ||
            "없음");
      }
    }
  }
  return {
    cancelPendingSelection: cancelToggle,
    refreshShips,
    updateSelection,
    refreshInputs,
    refreshFleetTabs,
    refreshEconomy,
    updatePanel,
  };
}
