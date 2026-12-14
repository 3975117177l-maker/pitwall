import { describe, expect, it } from 'vitest';
import { getHist2022Monaco01Bundle } from '@pitwall/scenarios';
import { initialize } from '@pitwall/simulation';
import type { RaceEvent } from '@pitwall/contracts';
import { RadioFeedCurator } from './radioFeed.js';

describe('RadioFeedCurator', () => {
  const monacoBundle = getHist2022Monaco01Bundle();

  function makeEvent(
    seq: number,
    partial: Omit<RaceEvent, 'id' | 'seq' | 'revision' | 'priority'> & { priority?: number },
  ): RaceEvent {
    return {
      id: `evt-${seq}`,
      seq,
      revision: seq,
      priority: partial.priority ?? 20,
      ...partial,
    };
  }

  it('filters routine timing/backmarker noise into internal count and formats driver codes cleanly', () => {
    const state = initialize(monacoBundle, 123);
    const curator = new RadioFeedCurator();

    curator.ingest(
      [
        makeEvent(1, {
          simulationTimeMs: 1_381_000,
          type: 'SECTOR_COMPLETED',
          driverId: 'drv-lec',
          message: 'drv-lec 完成 S2',
          payload: { sectorIndex: 2 },
        }),
        makeEvent(2, {
          simulationTimeMs: 1_382_000,
          type: 'LAP_COMPLETED',
          driverId: 'drv-zho',
          message: 'drv-zho 完成第 16 圈',
          payload: {},
        }),
        makeEvent(3, {
          simulationTimeMs: 1_383_000,
          type: 'PIT_ENTRY',
          driverId: 'drv-zho', // backmarker P20, not a direct threat to P1/P2
          message: 'drv-zho 驶入维修区通道',
          payload: {},
        }),
        makeEvent(4, {
          simulationTimeMs: 1_384_000,
          type: 'PIT_ENTRY',
          driverId: 'drv-per', // P3 direct threat
          message: 'drv-per 驶入维修区通道',
          payload: {},
        }),
        makeEvent(5, {
          simulationTimeMs: 1_385_000,
          type: 'COMMAND_ACCEPTED',
          driverId: 'drv-lec',
          message: 'drv-lec 调整节奏',
          payload: { type: 'SET_PACE', paceMode: 'push' },
        }),
        makeEvent(6, {
          simulationTimeMs: 1_386_000,
          type: 'COMMAND_ACCEPTED',
          driverId: 'drv-lec',
          message: 'drv-lec 进站指令',
          payload: { type: 'BOX', compound: 'I' },
        }),
      ],
      state,
    );

    expect(curator.getInternalEventCount()).toBe(6);
    const msgs = curator.getMessages();
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.message).toContain('PER');
    expect(msgs[0]!.category).toBe('rival');
    expect(msgs[1]!.message).not.toContain('drv-lec');
    expect(msgs[1]!.tag).toBe('LEC');
  });

  it('deduplicates identical keys within 12s and holds critical banners for 6s', () => {
    const state = initialize(monacoBundle, 123);
    const curator = new RadioFeedCurator();

    curator.ingest(
      [
        makeEvent(1, {
          simulationTimeMs: 10_000,
          type: 'LOCAL_FLAG_CHANGED',
          message: 'S2 出现黄旗',
          payload: { sectorIndex: 2, flag: 'yellow' },
        }),
        makeEvent(2, {
          simulationTimeMs: 15_000,
          type: 'LOCAL_FLAG_CHANGED',
          message: 'S2 出现黄旗',
          payload: { sectorIndex: 2, flag: 'yellow' },
        }),
        makeEvent(3, {
          simulationTimeMs: 16_000,
          type: 'TYRE_CLIFF_WARNING',
          driverId: 'drv-lec',
          message: '轮胎警告：LEC 接近断崖',
          payload: {},
        }),
        makeEvent(4, {
          simulationTimeMs: 19_000, // only +3s after critical hold!
          type: 'WEATHER_CHANGED',
          message: '赛道逐步变干',
          payload: {},
        }),
      ],
      state,
    );

    expect(curator.getMessages()).toHaveLength(3); // second yellow suppressed
    expect(curator.getAlertBanner()).toContain('接近断崖'); // Weather didn't stomp critical within 6s hold

    curator.ingest(
      [
        makeEvent(5, {
          simulationTimeMs: 23_000, // past 16s + 6s hold
          type: 'WEATHER_CHANGED',
          message: '半雨胎窗口打开',
          payload: {},
        }),
      ],
      state,
    );
    expect(curator.getAlertBanner()).toContain('半雨胎窗口打开');
  });

  it('surfaces Sprint 5 team order, swap completion, slow stop, and car retirement events', () => {
    const state = initialize(monacoBundle, 123);
    const curator = new RadioFeedCurator();

    curator.ingest(
      [
        makeEvent(10, {
          simulationTimeMs: 30_000,
          type: 'TEAM_ORDER_UPDATED',
          driverId: 'drv-sai',
          message: 'SAI hold',
          payload: { teamOrder: 'hold' },
        }),
        makeEvent(11, {
          simulationTimeMs: 32_000,
          type: 'TEAM_ORDER_SWAP_COMPLETED',
          driverId: 'drv-lec',
          message: 'LEC 已让位给队友 SAI，车队指令自动恢复自由竞争',
          payload: {},
        }),
        makeEvent(12, {
          simulationTimeMs: 34_000,
          type: 'PIT_STOP_ISSUE',
          driverId: 'drv-lec',
          message: '进站偏慢：LEC 换胎耗时约 5.8 秒',
          payload: { serviceMs: 5800 },
        }),
        makeEvent(13, {
          simulationTimeMs: 36_000,
          type: 'CAR_RETIRED',
          driverId: 'drv-ver',
          message: 'VER 因机械故障遗憾退赛',
          payload: { reason: '机械故障' },
        }),
      ],
      state,
    );

    const msgs = curator.getMessages();
    expect(msgs).toHaveLength(4);
    expect(msgs[0]!.tag).toContain('车队指令');
    expect(msgs[1]!.tag).toBe('车队换位');
    expect(msgs[2]!.severity).toBe('critical');
    expect(msgs[3]!.tag).toBe('赛控·退赛');
  });

  it('merges initial race-control broadcast into unified timeline once with 赛控 tag', () => {
    const curator = new RadioFeedCurator();
    curator.reset('休闲模式：已启用策略收益对比、进站窗口推荐与关键车队无线电。', 2_880_000);
    const msgs = curator.getMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.category).toBe('race_control');
    expect(msgs[0]!.tag).toBe('赛控');
    expect(msgs[0]!.message).toContain('休闲模式');
  });
});
