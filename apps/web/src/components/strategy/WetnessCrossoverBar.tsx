import type { TyreCrossoverSummary } from '@pitwall/contracts';
import type { RefObject } from 'react';
import { COMPOUND_META } from '../format.js';

export function WetnessCrossoverBar({
  crossover,
  wetnessPopoverOpen,
  wetnessToggleRef,
  onToggleWetness,
}: {
  crossover: TyreCrossoverSummary;
  wetnessPopoverOpen: boolean;
  wetnessToggleRef: RefObject<HTMLButtonElement | null>;
  onToggleWetness: () => void;
}) {
  const wetCross = crossover.wetToInterThresholdPct;
  const dryCross = crossover.interToDryThresholdPct;
  const dryWidthPct = dryCross ?? 0;
  const interWidthPct =
    wetCross !== null ? Math.max(0, wetCross - dryWidthPct) : Math.max(0, 100 - dryWidthPct);
  const wetWidthPct = Math.max(0, 100 - dryWidthPct - interWidthPct);
  const activeWetZone: 'dry' | 'inter' | 'wet' =
    wetCross !== null && crossover.currentWetnessPct > wetCross
      ? 'wet'
      : dryCross !== null && crossover.currentWetnessPct <= dryCross
        ? 'dry'
        : 'inter';
  const activeWetZoneLabel =
    activeWetZone === 'dry' ? '干胎区' : activeWetZone === 'inter' ? '半雨区' : '全雨区';
  const recWetCompMeta = COMPOUND_META[crossover.recommendedCompound];

  return (
    <div
      className="wetness-fold-wrap"
      data-testid="wetness-crossover-bar"
    >
      <button
        ref={wetnessToggleRef}
        type="button"
        className={`wetness-fold-trigger ${wetnessPopoverOpen ? 'open' : ''}`}
        data-testid="wetness-crossover-toggle"
        aria-expanded={wetnessPopoverOpen}
        onClick={onToggleWetness}
      >
        <span className="wetness-trigger-left">
          <span className={`wetness-zone-dot is-${activeWetZone}`} aria-hidden="true" />
          <span className="mono">
            湿度 {crossover.currentWetnessPct}% · {activeWetZoneLabel}
          </span>
        </span>
        <span className="wetness-trigger-caret" aria-hidden="true">
          {wetnessPopoverOpen ? '▴' : '▾'}
        </span>
      </button>

      {wetnessPopoverOpen && (
        <div
          className="wetness-popover"
          role="region"
          aria-label="路面湿度适胎色带与阈值"
          data-testid="wetness-crossover-popover"
        >
          <div className="crossover-head muted-xs">
            <strong>路面湿度适胎</strong>
            <span className="mono">
              湿度 {crossover.currentWetnessPct}% ·{' '}
              <strong style={{ color: recWetCompMeta.color }}>{recWetCompMeta.shortLabel}最优</strong>
            </span>
          </div>
          <div className="crossover-track">
            {dryWidthPct > 0 && (
              <div
                className={`crossover-zone crossover-zone-dry ${activeWetZone === 'dry' ? 'is-active' : ''}`}
                style={{ width: `${dryWidthPct}%` }}
              >
                <span>干胎</span>
              </div>
            )}
            {interWidthPct > 0 && (
              <div
                className={`crossover-zone crossover-zone-inter ${activeWetZone === 'inter' ? 'is-active' : ''}`}
                style={{ width: `${interWidthPct}%` }}
              >
                <span>半雨胎</span>
              </div>
            )}
            {wetWidthPct > 0 && (
              <div
                className={`crossover-zone crossover-zone-wet ${activeWetZone === 'wet' ? 'is-active' : ''}`}
                style={{ width: `${wetWidthPct}%` }}
              >
                <span>全雨胎</span>
              </div>
            )}
            <div
              className="crossover-needle"
              style={{ left: `${Math.min(98.5, Math.max(1.5, crossover.currentWetnessPct))}%` }}
            />
          </div>
          <div className="wetness-thresholds mono">
            <span>
              <i className="wetness-zone-dot is-dry" />
              干胎 {dryCross !== null ? `≤${dryCross}%` : '暂不适'}
            </span>
            <span>
              <i className="wetness-zone-dot is-inter" />
              半雨胎 {dryCross !== null ? `${dryCross + 1}` : '0'}–{wetCross ?? 100}%
            </span>
            <span>
              <i className="wetness-zone-dot is-wet" />
              全雨胎 {wetCross !== null ? `>${wetCross}%` : '—'}
            </span>
          </div>
          <div className="crossover-explain muted-xs">{crossover.explanation}</div>
        </div>
      )}
    </div>
  );
}
