import type { DiagnosticLogEntry, RaceEvent, RaceEventType, RaceState } from '@pitwall/contracts';

export const EVENT_PRIORITY = {
  RACE_CONTROL: 10,
  WEATHER: 15,
  COMMAND: 20,
  RIVAL: 30,
  PIT: 35,
  TIMING: 40,
  FINISH: 50,
} as const;

export function emitEvent(
  state: RaceState,
  events: RaceEvent[],
  args: {
    simulationTimeMs: number;
    priority: number;
    type: RaceEventType;
    driverId?: string;
    commandId?: string;
    message: string;
    payload: Record<string, unknown>;
  },
): RaceEvent {
  state.eventSeq += 1;
  const evt: RaceEvent = {
    id: `evt-${state.eventSeq}`,
    seq: state.eventSeq,
    priority: args.priority,
    simulationTimeMs: args.simulationTimeMs,
    revision: state.revision,
    type: args.type,
    driverId: args.driverId,
    commandId: args.commandId,
    message: args.message,
    payload: args.payload,
  };
  events.push(evt);
  return evt;
}

export function emitDiagnostic(
  state: RaceState,
  diagnostics: DiagnosticLogEntry[],
  args: {
    simulationTimeMs: number;
    category: DiagnosticLogEntry['category'];
    commandId?: string;
    driverId?: string;
    reason: string;
    summary: string;
    details?: Record<string, unknown>;
  },
): DiagnosticLogEntry {
  state.logSeq += 1;
  const entry: DiagnosticLogEntry = {
    id: `diag-${state.logSeq}`,
    simulationTimeMs: args.simulationTimeMs,
    revision: state.revision,
    category: args.category,
    commandId: args.commandId,
    driverId: args.driverId,
    reason: args.reason,
    summary: args.summary,
    details: args.details,
  };
  diagnostics.push(entry);
  return entry;
}

export function sortStepEvents(events: RaceEvent[]): RaceEvent[] {
  return [...events].sort(
    (a, b) =>
      a.simulationTimeMs - b.simulationTimeMs ||
      a.priority - b.priority ||
      a.seq - b.seq,
  );
}
