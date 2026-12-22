import type { RaceEvent } from '@pitwall/contracts';
import type { GameControllerSnapshot } from './gameController.js';

export type RaceSound = 'radio' | 'alert' | 'box' | 'finish';

export interface RaceAudioCursor {
  generation: number;
  eventSeq: number;
}

const SOUND_PRIORITY: Record<RaceSound, number> = { radio: 1, box: 2, alert: 3, finish: 4 };

function soundForEvent(event: RaceEvent, player: boolean, onRadio: boolean): RaceSound | null {
  if (event.type === 'CHECKERED_FLAG') return 'finish';
  if ((event.type === 'GLOBAL_PHASE_CHANGED' &&
      ['safety_car', 'vsc', 'red_flag'].includes(String(event.payload.phase))) ||
      (event.type === 'LOCAL_FLAG_CHANGED' && event.payload.flag === 'yellow') ||
      event.type === 'PIT_STOP_ISSUE' ||
      (player && event.type === 'TYRE_CLIFF_WARNING')) {
    return 'alert';
  }
  if (player && ((event.type === 'COMMAND_ACCEPTED' && event.payload.type === 'BOX') ||
      (event.type === 'PIT_EXIT' && event.payload.wasRedFlagSwap === true))) {
    return 'box';
  }
  return onRadio ? 'radio' : null;
}

/** Consume all observed sequence numbers, even when the race is muted or establishing a baseline. */
export function readRaceAudioFrame(
  previous: RaceAudioCursor | null,
  generation: number,
  snapshot: GameControllerSnapshot,
  audible: boolean,
): { cursor: RaceAudioCursor; sound: RaceSound | null } {
  const sameRace = previous?.generation === generation;
  const lastSeq = sameRace ? previous.eventSeq : -1;
  const events = snapshot.observation.recentEvents;
  const playerIds = snapshot.observation.playerDriverIds;
  let eventSeq = lastSeq;
  let sound: RaceSound | null = null;

  for (const event of events) {
    eventSeq = Math.max(eventSeq, event.seq);
    if (!sameRace || !audible || event.seq <= lastSeq) continue;
    const player = Boolean(event.driverId && playerIds.includes(event.driverId));
    const onRadio = snapshot.curatedRadio.some((message) => message.id === event.id);
    const candidate = soundForEvent(event, player, onRadio);
    if (candidate && (!sound || SOUND_PRIORITY[candidate] > SOUND_PRIORITY[sound])) sound = candidate;
  }

  return { cursor: { generation, eventSeq }, sound };
}

interface Tone {
  frequency: number;
  offset: number;
  duration: number;
  gain: number;
  wave: OscillatorType;
}

const TONES: Record<RaceSound, Tone[]> = {
  radio: [{ frequency: 920, offset: 0, duration: 0.075, gain: 0.045, wave: 'sine' }],
  alert: [
    { frequency: 330, offset: 0, duration: 0.1, gain: 0.055, wave: 'triangle' },
    { frequency: 247, offset: 0.13, duration: 0.12, gain: 0.055, wave: 'triangle' },
  ],
  box: [
    { frequency: 180, offset: 0, duration: 0.045, gain: 0.045, wave: 'triangle' },
    { frequency: 620, offset: 0.035, duration: 0.055, gain: 0.025, wave: 'triangle' },
  ],
  finish: [
    { frequency: 523.25, offset: 0, duration: 0.12, gain: 0.035, wave: 'sine' },
    { frequency: 659.25, offset: 0, duration: 0.12, gain: 0.035, wave: 'sine' },
    { frequency: 587.33, offset: 0.14, duration: 0.16, gain: 0.035, wave: 'sine' },
    { frequency: 783.99, offset: 0.14, duration: 0.16, gain: 0.035, wave: 'sine' },
  ],
};

/** Native audio is optional. No queued sounds or audio assets are needed. */
export class RaceAudio {
  private context: AudioContext | null = null;
  private lastPlayedAt = -Infinity;

  unlock(): void {
    try {
      if (!this.context) {
        if (typeof AudioContext === 'undefined') return;
        this.context = new AudioContext();
      }
      if (this.context.state === 'suspended') {
        void this.context.resume().catch(() => {});
      }
    } catch {
      // Unsupported or blocked audio must never interrupt gameplay.
    }
  }

  play(sound: RaceSound): void {
    try {
      const context = this.context;
      if (!context || context.state !== 'running') return;
      const now = context.currentTime;
      // Drop bursts instead of playing a backlog at high simulation speeds.
      // Allow the once-per-race checkered flag through a routine radio cooldown.
      if (sound !== 'finish' && now - this.lastPlayedAt < 0.4) return;
      this.lastPlayedAt = now;

      for (const tone of TONES[sound]) {
        const start = now + tone.offset;
        const end = start + tone.duration;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = tone.wave;
        oscillator.frequency.setValueAtTime(tone.frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(tone.gain, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.onended = () => {
          try {
            oscillator.disconnect();
            gain.disconnect();
          } catch {
            // Audio graph may already have been released.
          }
        };
        oscillator.start(start);
        oscillator.stop(end);
      }
    } catch {
      // Missing or unavailable Web Audio features are harmless.
    }
  }

  dispose(): void {
    try {
      if (this.context && this.context.state !== 'closed') {
        void this.context.close().catch(() => {});
      }
    } catch {
      // Browser may already be shutting down.
    } finally {
      this.context = null;
      this.lastPlayedAt = -Infinity;
    }
  }
}
