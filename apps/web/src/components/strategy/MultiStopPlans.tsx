import type { MultiStopStrategySummary, PlayerObservation } from '@pitwall/contracts';

export function MultiStopPlans({
  observation,
  multiStopPlans,
  isProMode,
}: {
  observation: PlayerObservation;
  multiStopPlans?: Record<string, MultiStopStrategySummary>;
  isProMode: boolean;
}) {
  const [carAId, carBId] = observation.playerDriverIds;

  return (
    <div className="multi-stop-panel" data-testid="multi-stop-plans">
      {observation.weather.trackTempC <= (observation.compounds.H?.coldTrackThresholdC ?? 27) && (
        <div className="multi-stop-cold-warn mono">
          赛温 {observation.weather.trackTempC.toFixed(1)}°C 偏低：硬胎 (H) 出站升温较慢，前两圈损失明显
        </div>
      )}
      <div className="multi-stop-grid">
        {[carAId, carBId].map((cid) => {
          const summary = multiStopPlans?.[cid];
          const topPlans = (summary?.plans ?? []).slice(0, 3);
          return (
            <div key={cid} className="multi-stop-car-col">
              <div className="multi-stop-car-head mono">
                <strong>{summary?.driverCode ?? cid}</strong>
                <span className="muted-xs">
                  余 {summary?.remainingLaps ?? '--'} 圈 · 备胎 {summary?.totalAvailableSets ?? 0} 套
                </span>
              </div>
              {summary?.inventoryWarning && (
                <div className="text-warn mono multi-stop-inv-warn">
                  {summary.inventoryWarning}
                </div>
              )}
              <div className="multi-stop-rows">
                {topPlans.map((plan) => (
                  <div
                    key={plan.planId}
                    className={`multi-stop-row mono ${
                      !isProMode && plan.isRecommended ? 'is-best' : ''
                    }`}
                    title={plan.note}
                  >
                    <span className="multi-stop-label">
                      {plan.label}
                      {!plan.satisfiesDryRule && ' · 缺干胎种'}
                    </span>
                    <span className={plan.deltaVsBestMs === 0 ? 'text-ok' : 'muted-xs'}>
                      {plan.deltaVsBestMs === 0
                        ? '基准'
                        : `+${(plan.deltaVsBestMs / 1000).toFixed(1)}s`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
