import type { RandomStreamState } from '@pitwall/contracts';

function hashString(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32Step(seedState: number): { value: number; nextSeedState: number } {
  let t = (seedState + 0x6d2b79f5) >>> 0;
  const nextSeedState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextSeedState };
}

export function createRngState(seed: number): RandomStreamState {
  const normalized = (Math.floor(seed) >>> 0) || 1;
  return {
    seed: normalized,
    streams: {},
  };
}

export function nextStreamFloat(
  rngState: RandomStreamState,
  streamName: string,
): { value: number; nextState: RandomStreamState } {
  const current =
    rngState.streams[streamName] ?? ((rngState.seed ^ hashString(streamName)) >>> 0);
  const { value, nextSeedState } = mulberry32Step(current);
  return {
    value,
    nextState: {
      seed: rngState.seed,
      streams: {
        ...rngState.streams,
        [streamName]: nextSeedState,
      },
    },
  };
}
