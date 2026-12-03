import { planCurrentTurn } from "./enemy-ai.js";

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
    const plan = planCurrentTurn(data.observation, data.memory, data.options);
    // Search caches and full candidate sets are local to this request.
    if (plan.budget) {
      plan.budget.totalWork=Object.values(plan.budget.used??{}).reduce((sum,n)=>sum+n,0);
      plan.budget.aborted={coarse:plan.budget.pairs.coarse-(plan.budget.completed?.coarse??0),detail:plan.budget.pairs.detail-(plan.budget.completed?.detail??0)};
      delete plan.budget.cache;
    }
    delete plan.integratedCandidates;
    self.postMessage({ type: "RESULT", version: 1, requestId: data.requestId,
      stamp: data.stamp, plan, computeMs: performance.now() - started });
  } catch (error) {
    self.postMessage({ type: "ERROR", version: 1, requestId: data.requestId,
      stamp: data.stamp, error: String(error?.stack ?? error) });
  }
};
