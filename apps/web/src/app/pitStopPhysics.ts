export type PitPhase = 'idle' | 'approach' | 'braking' | 'torque' | 'release' | 'exit' | 'done';

export const BRAKE_WINDOW_MIN_U = 0.45;
export const BRAKING_DURATION_SEC = 0.28;
export const PIT_LIMITER_PX_PER_SEC = 245;

export function canBrake(phase: PitPhase, approachU: number): boolean {
  return phase === 'approach' && approachU >= BRAKE_WINDOW_MIN_U;
}

export type PitEvasion = 'none' | 'braking' | 'near_miss';

export function getReleaseEvasion(unsafe: boolean, trafficX: number): PitEvasion {
  return !unsafe ? 'none' : trafficX < 490 ? 'braking' : 'near_miss';
}

export interface PitTraffic {
  x: number;
  speed: number;
  yOffset: number;
  evading: PitEvasion;
}

export function stepPitTraffic(
  traffic: PitTraffic,
  phase: PitPhase,
  dt: number,
  exitU: number,
  releaseEvasion: PitEvasion,
): PitTraffic {
  if (phase === 'idle') return traffic;
  const evading = phase === 'exit' && exitU <= 0.65 && traffic.x < 780 ? releaseEvasion : 'none';
  const targetSpeed = evading === 'braking' ? 95 : evading === 'near_miss' ? 195 : PIT_LIMITER_PX_PER_SEC;
  const targetOffset = evading === 'braking' ? 14 : evading === 'near_miss' ? 10 : 0;
  const ease = 1 - Math.exp(-dt * (evading === 'braking' ? 12 : 6));
  const speed = traffic.speed + (targetSpeed - traffic.speed) * ease;
  const yOffset = traffic.yOffset + (targetOffset - traffic.yOffset) * ease;
  const x = traffic.x + ((traffic.speed + speed) / 2) * dt;
  // Recycle the car only after it has passed outside the visible lane.
  return { x: x > 920 ? x - 1160 : x, speed, yOffset, evading };
}
