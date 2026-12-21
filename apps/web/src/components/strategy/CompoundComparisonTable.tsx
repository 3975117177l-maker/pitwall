import type { TyreStrategyAnalysis } from '@pitwall/contracts';
import { COMPOUND_META, formatLapTime } from '../format.js';

export function CompoundComparisonTable({
  tyreAnalysis,
  isProMode,
}: {
  tyreAnalysis: TyreStrategyAnalysis;
  isProMode: boolean;
}) {
  const selectedCompound = tyreAnalysis.candidateCompound;
  return (
    <div className="compound-table-wrap" data-testid="compound-strategy-table">
      <table className="compound-table mono">
        <thead>
          <tr>
            <th>配方</th>
            <th>库存</th>
            <th>出站首圈</th>
            <th>稳态圈速</th>
            <th>最佳窗口</th>
          </tr>
        </thead>
        <tbody>
          {tyreAnalysis.compoundTable.map((row) => {
            const meta = COMPOUND_META[row.compound];
            const isExhausted = Boolean(row.exhausted) || row.availableSets === 0;
            return (
              <tr
                key={row.compound}
                className={`${!isProMode && row.isOptimalNow ? 'is-optimal-comp' : ''} ${
                  row.compound === selectedCompound ? 'is-target-comp' : ''
                } ${isExhausted ? 'is-exhausted-comp' : ''}`}
              >
                <td>
                  <span
                    className="tyre-badge-xs"
                    style={{ backgroundColor: meta.color, color: meta.textColor }}
                  >
                    {row.compound}
                  </span>
                </td>
                <td className={isExhausted ? 'text-warn' : ''}>
                  {isExhausted ? '0 套(耗尽)' : `${row.availableSets} 套`}
                </td>
                <td>{isExhausted ? '—' : formatLapTime(row.outLapTimeMs)}</td>
                <td>{isExhausted ? '—' : formatLapTime(row.steadyLapTimeMs)}</td>
                <td>
                  {isExhausted
                    ? '无可用胎'
                    : `约${row.estimatedUsefulLaps}圈 (${row.cliffWearThresholdPct ?? 80}%)`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
