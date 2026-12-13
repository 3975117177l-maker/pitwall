import type { PlayerObservation } from '@pitwall/contracts';

interface TrackMapProps {
  observation: PlayerObservation;
  selectedDriverId: string;
}

export function TrackMap({ observation, selectedDriverId }: TrackMapProps) {
  const { trackPoints, pitPoints, avgWetness, sectorWetness } = observation.track;
  const activeYellowSectors = observation.localFlags
    .filter((f) => f.flag !== 'clear')
    .map((f) => `S${f.sectorIndex}`);

  const trackPathData =
    trackPoints.length > 0
      ? `M ${trackPoints.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`
      : '';
  const pitPathData =
    pitPoints.length > 1
      ? `M ${pitPoints.map((p) => `${p.x} ${p.y}`).join(' L ')}`
      : '';

  const startPoint = trackPoints[0];

  return (
    <section className="panel map-panel" aria-label="赛道实时位置图">
      <div className="panel-header">
        <h2>赛道与维修区位置</h2>
        <span className="mono muted-sm" data-testid="track-map-meta">
          均湿 {Math.round(avgWetness * 100)}% · 抓地 {Math.round(observation.track.gripLevel * 100)}%
          {activeYellowSectors.length > 0 && ` · 局部黄旗 ${activeYellowSectors.join('/')}`}
        </span>
      </div>

      <div className="map-canvas-wrap">
        <svg viewBox="0 0 600 340" className="track-svg" role="img" aria-label="赛道实时俯视图">
          {pitPathData && (
            <path
              d={pitPathData}
              fill="none"
              stroke="#4E92DF"
              strokeWidth="5"
              strokeDasharray="6 4"
              strokeLinecap="round"
              opacity={0.75}
            />
          )}

          {trackPathData && (
            <>
              <path
                d={trackPathData}
                fill="none"
                stroke="#2B3340"
                strokeWidth="16"
                strokeLinejoin="round"
              />
              <path
                d={trackPathData}
                fill="none"
                stroke={avgWetness > 0.35 ? '#355C8A' : '#586477'}
                strokeWidth="7"
                strokeLinejoin="round"
              />
            </>
          )}

          {startPoint && (
            <g transform={`translate(${startPoint.x}, ${startPoint.y})`}>
              <line x1="0" y1="-12" x2="0" y2="12" stroke="#E4E7EC" strokeWidth="3" />
              <text x="8" y="-12" fill="#9AA5B5" fontSize="11">
                S/F
              </text>
            </g>
          )}

          {observation.cars.map((car) => {
            const isSelected = car.driverId === selectedDriverId;
            const r = car.isPlayer ? (isSelected ? 9 : 7.5) : 5.5;
            return (
              <g
                key={car.driverId}
                transform={`translate(${car.mapPosition.x}, ${car.mapPosition.y})`}
              >
                {car.isPlayer && (
                  <circle
                    r={r + 4}
                    fill="none"
                    stroke={isSelected ? '#FFFFFF' : car.teamColor}
                    strokeWidth="1.5"
                    opacity={0.85}
                  />
                )}
                <circle r={r} fill={car.teamColor} stroke="#101318" strokeWidth="1.5" />
                {(car.isPlayer || car.position <= 3) && (
                  <text
                    x="10"
                    y="4"
                    fill={car.isPlayer ? '#FFFFFF' : '#B7C0CE'}
                    fontSize={car.isPlayer ? '12' : '10'}
                    fontWeight={car.isPlayer ? '700' : '500'}
                  >
                    {car.driverCode}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="sector-wetness-bar">
        {sectorWetness.map((w, idx) => {
          const localFlag = observation.localFlags.find((f) => f.sectorIndex === idx + 1);
          const isYellow = Boolean(localFlag && localFlag.flag !== 'clear');
          return (
            <div
              key={idx}
              className={`sector-wet-pill ${isYellow ? 'is-yellow' : ''}`}
              data-testid={`sector-pill-${idx + 1}`}
            >
              <span>
                S{idx + 1} {isYellow ? '黄旗' : '湿度'}
              </span>
              <strong className="mono">{Math.round(w * 100)}%</strong>
            </div>
          );
        })}
      </div>
    </section>
  );
}
