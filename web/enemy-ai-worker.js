import { planEnemy, planInvestment } from "./enemy-ai.js";

// Use the pre-v2.1 commander with the current game's authoritative APIs.
function planLegacyTurn(observation, memory, options = {}) {
  const plan = planEnemy(observation, memory, options);
  const commands = { ...plan.commands };
  const investments = [];
  const investment = options.evaluateInvestment === false ? null : planInvestment(observation, plan);
  if (investment) {
    const ref = investment.mode === "draft"
      ? (investment.draftId ?? "virtual-draft") : investment.fleetId;
    if (ref) {
      const existing = observation.reserves.filter(r => r.status === "ASSIGNED" && r.fleetId === ref).length
        + (observation.fleets.find(f => f.id === ref)?.stagedShips?.length ?? 0);
      const count = existing + (investment.reserveIds?.length ?? 0) + (investment.purchases?.length ?? 0);
      const mode = investment.mode === "draft" && count < 4 ? "stage" : investment.mode;
      investments.push({ bundleId: "legacy-investment", mode, targetFleetRef: ref,
        reserveIds: investment.reserveIds ?? [],
        purchaseLines: (investment.purchases ?? []).map(type => ({ type })) });
      if (mode === "draft" && investment.target)
        commands[ref] = { target: investment.target, policy: investment.policy ?? "COLUMN",
          kind: "CAPTURE", zone: investment.zone };
    }
  }
  const jumps = plan.jumps ?? (plan.jump ? [plan.jump] : []);
  return { ...plan, commands, jumps,
    integratedPlan: { orders: commands, investments, jumps, selection: "v1-legacy" },
    investmentsDeferred: false };
}

// The worker receives only the authority's public planning DTO, never state.
let initialized = null;
self.onmessage = ({ data }) => {
  if (data?.version !== 1) return;
  if (data.type === "INIT") {
    initialized = {requestId:data.requestId, stamp:JSON.stringify(data.stamp)};
    self.postMessage({type:"READY", version:1, requestId:data.requestId, stamp:data.stamp});
    return;
  }
  if (data.type !== "PLAN") return;
  if (!initialized || initialized.requestId !== data.requestId || initialized.stamp !== JSON.stringify(data.stamp)) {
    self.postMessage({type:"ERROR",version:1,requestId:data.requestId,stamp:data.stamp,error:"초기화된 계획 요청이 아닙니다."});
    return;
  }
  const started = performance.now();
  try {
    const plan = planLegacyTurn(data.observation, data.memory, data.options);
    self.postMessage({ type: "RESULT", version: 1, requestId: data.requestId,
      stamp: data.stamp, plan, computeMs: performance.now() - started });
  } catch (error) {
    self.postMessage({ type: "ERROR", version: 1, requestId: data.requestId,
      stamp: data.stamp, error: String(error?.stack ?? error) });
  }
};
