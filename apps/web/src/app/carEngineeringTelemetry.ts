import type { CarStandingView, PlayerObservation, TyreCompound } from '@pitwall/contracts';
import { getCarThermalStatus } from '../components/format.js';

export type SubsystemHealthTone = 'nominal' | 'caution' | 'critical';

export interface CornerTyreTelemetry {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  label: string;
  surfaceTempC: number;
  coreTempC: number;
  pressurePsi: number;
  wearPct: number;
  brakeTempC: number;
  tyreTone: SubsystemHealthTone;
  brakeTone: SubsystemHealthTone;
}

export interface AeroComponentTelemetry {
  id: 'front_wing' | 'floor' | 'rear_wing';
  code: 'FW' | 'FLR' | 'RW';
  label: string;
  integrityPct: number;
  downforceDeltaPct: number;
  tone: SubsystemHealthTone;
  note: string;
}

export interface PowerUnitSubsystemTelemetry {
  code: 'ICE' | 'TC' | 'MGU-K' | 'MGU-H';
  label: string;
  healthPct: number;
  tempC: number;
  primaryMetric: string;
  tone: SubsystemHealthTone;
}

export interface CarEngineeringTelemetrySnapshot {
  driverId: string;
  driverCode: string;
  driverNumber: number;
  position: number;
  speedKph: number;
  gear: number;
  rpm: number;
  drsState: 'OPEN' | 'READY' | 'CLOSED';
  masterTone: SubsystemHealthTone;
  masterSummary: string;
  aero: {
    frontWing: AeroComponentTelemetry;
    floor: AeroComponentTelemetry;
    rearWing: AeroComponentTelemetry;
    totalPaceLossMs: number;
    aeroBalanceFrontPct: number;
    dirtyAirLoadLossPct: number;
  };
  corners: [CornerTyreTelemetry, CornerTyreTelemetry, CornerTyreTelemetry, CornerTyreTelemetry];
  powerUnit: {
    subsystems: [
      PowerUnitSubsystemTelemetry,
      PowerUnitSubsystemTelemetry,
      PowerUnitSubsystemTelemetry,
      PowerUnitSubsystemTelemetry,
    ];
    oilPressureBar: number;
    exhaustTempC: number;
  };
  ers: {
    batterySocPct: number;
    lapDeployPct: number;
    flowKw: number; // + deploy, - harvest, 0 idle
    flowDirection: 'deploy' | 'harvest' | 'idle';
    batteryTempC: number;
    tone: SubsystemHealthTone;
  };
  gearbox: {
    oilTempC: number;
    integrityPct: number;
    shiftLoadLabel: string;
    tone: SubsystemHealthTone;
  };
  cooling: {
    coolantTempC: number;
    oilTempC: number;
    coolingMarginC: number;
    radiatorLoadPct: number;
    tone: SubsystemHealthTone;
  };
  fuel: {
    remainingKg: number;
    burnPerLapKg: number;
    deltaLaps: number;
    tone: SubsystemHealthTone;
  };
}

interface CompoundThermalProfile {
  minSurfaceC: number;
  optSurfaceC: number;
  maxSurfaceC: number;
  baseFrontPsi: number;
  baseRearPsi: number;
}

const COMPOUND_THERMAL_PROFILE: Record<TyreCompound, CompoundThermalProfile> = {
  S: { minSurfaceC: 72, optSurfaceC: 102, maxSurfaceC: 122, baseFrontPsi: 23.2, baseRearPsi: 20.8 },
  M: { minSurfaceC: 76, optSurfaceC: 106, maxSurfaceC: 126, baseFrontPsi: 23.0, baseRearPsi: 20.6 },
  H: { minSurfaceC: 80, optSurfaceC: 112, maxSurfaceC: 132, baseFrontPsi: 22.8, baseRearPsi: 20.4 },
  I: { minSurfaceC: 48, optSurfaceC: 74, maxSurfaceC: 96, baseFrontPsi: 22.0, baseRearPsi: 20.2 },
  W: { minSurfaceC: 36, optSurfaceC: 58, maxSurfaceC: 80, baseFrontPsi: 21.4, baseRearPsi: 19.8 },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Deterministic engineering telemetry model grounded directly in authoritative
 * simulation observation channels (tyre temp/wear, pace/ERS/fuel modes, traffic,
 * wetness, track/air temp, DRS, damage, and pit path). Never uses randomness.
 */
export function computeCarEngineeringTelemetry(
  car: CarStandingView,
  observation: PlayerObservation,
): CarEngineeringTelemetrySnapshot {
  const thermal = getCarThermalStatus(car, observation);
  const profile = COMPOUND_THERMAL_PROFILE[car.tyreCompound];
  const wetness = observation.track.sectorWetness[car.sectorIndex - 1] ?? observation.track.avgWetness;
  const trackTemp = observation.weather.trackTempC;
  const airTemp = observation.weather.airTempC;

  const paceFactor = car.paceMode === 'push' ? 1 : car.paceMode === 'save' ? -1 : 0;
  const fuelFactor = car.fuelMode === 'push' ? 1 : car.fuelMode === 'save' ? -1 : 0;
  const ersDeployFactor = car.ersDeploying || car.ersMode === 'deploy' ? 1 : car.ersMode === 'overtake' ? 0.6 : car.ersMode === 'harvest' ? -0.7 : 0;
  const dirtyAirFactor = car.trafficState === 'blocked' ? 1 : car.trafficState === 'dirty_air' ? 0.65 : 0;
  const lapProgressRatio = clamp(car.completedLaps / Math.max(1, observation.scheduledLaps), 0, 1);

  // Smooth deterministic kinematic phase along the lap (corners vs straights)
  const lapWave = Math.sin(car.lapProgressNorm * Math.PI * 6);
  const cornerWave = Math.cos(car.lapProgressNorm * Math.PI * 4);
  const isInPit = car.path !== 'track';
  const isNeutralized = observation.globalFlag === 'sc' || observation.globalFlag === 'vsc' || observation.globalFlag === 'red';

  const baseSpeedKph = isInPit
    ? car.path === 'pit_box'
      ? 0
      : 80
    : car.status === 'retired'
      ? 0
      : isNeutralized
        ? 148 + lapWave * 22
        : 248 + lapWave * 64 + (car.drsActive ? 18 : 0) + paceFactor * 7 - wetness * 34;
  const speedKph = Math.round(clamp(baseSpeedKph, 0, 344));
  const gear =
    speedKph === 0
      ? 0
      : speedKph < 85
        ? 2
        : speedKph < 130
          ? 3
          : speedKph < 175
            ? 4
            : speedKph < 220
              ? 5
              : speedKph < 265
                ? 6
                : speedKph < 305
                  ? 7
                  : 8;
  const rpm = speedKph === 0 ? 4200 : Math.round(clamp(8200 + (speedKph / 340) * 3950 + fuelFactor * 260, 4200, 12450));

  // 1. Aero & Structural Integrity (Front Wing / Floor / Rear Wing)
  const damageMs = Math.max(0, car.damagePaceLossMs ?? 0);
  const aquaplaneActive = (car.aquaplaningRemainingMs ?? 0) > 0;
  const totalDamagePct = clamp(Math.round(damageMs / 32), 0, 48);
  const fwIntegrity = clamp(100 - Math.round(totalDamagePct * 0.65), 45, 100);
  const floorIntegrity = clamp(100 - Math.round(totalDamagePct * 0.48) - (aquaplaneActive ? 4 : 0), 50, 100);
  const rwIntegrity = clamp(100 - Math.round(totalDamagePct * 0.22), 70, 100);
  const dirtyAirLoadLossPct = Math.round(dirtyAirFactor * 14);

  const toneFromIntegrity = (pct: number): SubsystemHealthTone =>
    pct < 82 ? 'critical' : pct < 94 ? 'caution' : 'nominal';

  const frontWing: AeroComponentTelemetry = {
    id: 'front_wing',
    code: 'FW',
    label: '前翼端板与襟翼',
    integrityPct: fwIntegrity,
    downforceDeltaPct: -round1((100 - fwIntegrity) * 0.45 + dirtyAirLoadLossPct * 0.6),
    tone: toneFromIntegrity(fwIntegrity),
    note: fwIntegrity < 94 ? '端板轻损 · 前轴下压力衰减' : dirtyAirLoadLossPct > 0 ? '尾流乱流 · 前轴负载下降' : '气动平衡正常',
  };
  const floor: AeroComponentTelemetry = {
    id: 'floor',
    code: 'FLR',
    label: '文丘里底板与扩散器',
    integrityPct: floorIntegrity,
    downforceDeltaPct: -round1((100 - floorIntegrity) * 0.55),
    tone: aquaplaneActive ? 'caution' : toneFromIntegrity(floorIntegrity),
    note: aquaplaneActive ? '积水托底 · 底板密封短暂失压' : floorIntegrity < 94 ? '底板边缘受损 · 地面效应下降' : '底板密封与文丘里通道稳定',
  };
  const rearWing: AeroComponentTelemetry = {
    id: 'rear_wing',
    code: 'RW',
    label: '尾翼与 DRS 作动器',
    integrityPct: rwIntegrity,
    downforceDeltaPct: car.drsActive ? -18.5 : -round1((100 - rwIntegrity) * 0.35),
    tone: toneFromIntegrity(rwIntegrity),
    note: car.drsActive ? 'DRS 翼片开启 · 减阻加速中' : car.drsEligible ? 'DRS 窗口就绪' : '尾翼稳定输出下压力',
  };

  // 2. Four-Corner Tyres & Carbon Brakes
  const tempNorm = clamp(car.tyreTemperatureNorm, 0, 1.3);
  const baseSurfaceC =
    profile.minSurfaceC +
    tempNorm * (profile.optSurfaceC - profile.minSurfaceC) +
    paceFactor * 5.5 +
    dirtyAirFactor * 3.5 -
    wetness * 14 +
    (trackTemp - 26) * 0.35;
  const baseBrakeC =
    (isInPit ? 310 : isNeutralized ? 360 : 545) +
    paceFactor * 75 +
    dirtyAirFactor * 68 -
    wetness * 115 +
    (1 - lapWave) * 58;

  const cornerSpec: Array<{
    id: 'FL' | 'FR' | 'RL' | 'RR';
    label: string;
    isRear: boolean;
    tempBias: number;
    wearBias: number;
    brakeBias: number;
  }> = [
    { id: 'FL', label: '左前轮 FL', isRear: false, tempBias: 3.4 + cornerWave * 1.4, wearBias: 1.04, brakeBias: 42 },
    { id: 'FR', label: '右前轮 FR', isRear: false, tempBias: 1.1 - cornerWave * 1.2, wearBias: 0.98, brakeBias: 36 },
    { id: 'RL', label: '左后轮 RL', isRear: true, tempBias: 2.2 + ersDeployFactor * 3.8, wearBias: 1.03, brakeBias: -32 - (car.ersMode === 'harvest' ? 35 : 0) },
    { id: 'RR', label: '右后轮 RR', isRear: true, tempBias: 0.8 + ersDeployFactor * 3.4, wearBias: 0.96, brakeBias: -38 - (car.ersMode === 'harvest' ? 35 : 0) },
  ];

  const corners = cornerSpec.map((spec) => {
    const surfaceTempC = Math.round(clamp(baseSurfaceC + spec.tempBias, 24, 142));
    const coreTempC = Math.round(clamp(surfaceTempC - 6 - paceFactor * 2 + (car.tyreAgeLaps > 4 ? 2 : -4), 22, 134));
    const basePsi = spec.isRear ? profile.baseRearPsi : profile.baseFrontPsi;
    const pressurePsi = round1(clamp(basePsi + (coreTempC - (profile.optSurfaceC - 8)) * 0.045, 18.2, 27.4));
    const wearPct = Math.round(clamp(car.tyreWearPct * spec.wearBias, 0, 100));
    const brakeTempC = Math.round(clamp(baseBrakeC + spec.brakeBias, 160, 1020));

    const tyreTone: SubsystemHealthTone =
      wearPct >= 78 || surfaceTempC >= profile.maxSurfaceC
        ? 'critical'
        : thermal.state === 'hot' || thermal.state === 'cold' || wearPct >= 60
          ? 'caution'
          : 'nominal';
    const brakeTone: SubsystemHealthTone =
      brakeTempC >= 860 || brakeTempC < 260
        ? 'critical'
        : brakeTempC >= 760 || brakeTempC < 340
          ? 'caution'
          : 'nominal';

    return {
      id: spec.id,
      label: spec.label,
      surfaceTempC,
      coreTempC,
      pressurePsi,
      wearPct,
      brakeTempC,
      tyreTone,
      brakeTone,
    };
  }) as [CornerTyreTelemetry, CornerTyreTelemetry, CornerTyreTelemetry, CornerTyreTelemetry];

  // 3. Power Unit (ICE / TC / MGU-K / MGU-H)
  const iceTempC = Math.round(clamp(96 + fuelFactor * 8 + paceFactor * 5 + dirtyAirFactor * 7 + (airTemp - 22) * 0.45 - wetness * 5, 78, 128));
  const tcTempC = Math.round(clamp(108 + fuelFactor * 10 + paceFactor * 6 + dirtyAirFactor * 6, 86, 142));
  const mgukTempC = Math.round(clamp(82 + Math.abs(ersDeployFactor) * 18 + dirtyAirFactor * 5, 62, 122));
  const mguhTempC = Math.round(clamp(88 + fuelFactor * 7 + paceFactor * 4 + dirtyAirFactor * 4, 68, 126));

  const iceHealth = Math.round(clamp(97 - lapProgressRatio * 14 - (car.fuelMode === 'push' ? 3 : 0), 58, 99));
  const tcHealth = Math.round(clamp(96 - lapProgressRatio * 12, 62, 99));
  const mgukHealth = Math.round(clamp(98 - lapProgressRatio * 10 - (car.ersMode === 'deploy' ? 2 : 0), 66, 99));
  const mguhHealth = Math.round(clamp(97 - lapProgressRatio * 11, 65, 99));

  const flowKw =
    car.status !== 'running' || car.path === 'pit_box'
      ? 0
      : car.ersDeploying || car.ersMode === 'deploy'
        ? 120
        : car.ersMode === 'overtake'
          ? 92
          : car.ersMode === 'harvest'
            ? -115
            : Math.round(lapWave * 65);
  const flowDirection: 'deploy' | 'harvest' | 'idle' =
    flowKw > 15 ? 'deploy' : flowKw < -15 ? 'harvest' : 'idle';

  const puSubsystems: [
    PowerUnitSubsystemTelemetry,
    PowerUnitSubsystemTelemetry,
    PowerUnitSubsystemTelemetry,
    PowerUnitSubsystemTelemetry,
  ] = [
    {
      code: 'ICE',
      label: '1.6L V6 内燃机',
      healthPct: iceHealth,
      tempC: iceTempC,
      primaryMetric: `${rpm} RPM`,
      tone: iceTempC >= 118 ? 'critical' : iceTempC >= 109 ? 'caution' : 'nominal',
    },
    {
      code: 'TC',
      label: '涡轮增压器',
      healthPct: tcHealth,
      tempC: tcTempC,
      primaryMetric: `${round1(3.4 + fuelFactor * 0.25 + (speedKph / 340) * 0.7)} bar`,
      tone: tcTempC >= 132 ? 'critical' : tcTempC >= 121 ? 'caution' : 'nominal',
    },
    {
      code: 'MGU-K',
      label: '动能电机',
      healthPct: mgukHealth,
      tempC: mgukTempC,
      primaryMetric: `${flowKw >= 0 ? '+' : ''}${flowKw} kW`,
      tone: mgukTempC >= 112 ? 'critical' : mgukTempC >= 101 ? 'caution' : 'nominal',
    },
    {
      code: 'MGU-H',
      label: '热能电机',
      healthPct: mguhHealth,
      tempC: mguhTempC,
      primaryMetric: `${Math.round(92 + (speedKph / 340) * 26)}k RPM`,
      tone: mguhTempC >= 116 ? 'critical' : mguhTempC >= 105 ? 'caution' : 'nominal',
    },
  ];

  // 4. ERS Energy Store
  const batteryTempC = Math.round(clamp(44 + Math.abs(flowKw) * 0.14 + dirtyAirFactor * 4 + (airTemp - 22) * 0.3, 30, 74));
  const ersTone: SubsystemHealthTone =
    car.ersEnergyPct <= 15 || batteryTempC >= 68
      ? 'critical'
      : car.ersEnergyPct <= 28 || batteryTempC >= 59
        ? 'caution'
        : 'nominal';

  // 5. Gearbox
  const gearboxTempC = Math.round(clamp(108 + paceFactor * 7 + fuelFactor * 5 + dirtyAirFactor * 6 + lapProgressRatio * 5 - wetness * 6, 86, 138));
  const gearboxIntegrity = Math.round(clamp(98 - lapProgressRatio * 13 - (car.paceMode === 'push' ? 2 : 0), 64, 99));
  const gearboxTone: SubsystemHealthTone =
    gearboxTempC >= 130 ? 'critical' : gearboxTempC >= 121 ? 'caution' : 'nominal';

  // 6. Cooling System
  const coolantTempC = Math.round(clamp(95 + fuelFactor * 7 + paceFactor * 4 + dirtyAirFactor * 9 + (airTemp - 22) * 0.55 - wetness * 6, 76, 124));
  const oilTempC = Math.round(clamp(coolantTempC + 14 + fuelFactor * 2, 88, 138));
  const coolingMarginC = Math.round(118 - coolantTempC);
  const radiatorLoadPct = Math.round(clamp(54 + (coolantTempC - 86) * 1.45 + dirtyAirFactor * 12, 22, 100));
  const coolingTone: SubsystemHealthTone =
    coolingMarginC <= 4 ? 'critical' : coolingMarginC <= 11 ? 'caution' : 'nominal';

  // 7. Fuel
  const fuelTone: SubsystemHealthTone =
    car.fuelDeltaLaps <= -0.3 ? 'critical' : car.fuelDeltaLaps < 0 ? 'caution' : 'nominal';

  const allTones: SubsystemHealthTone[] = [
    frontWing.tone,
    floor.tone,
    rearWing.tone,
    ...corners.map((c) => c.tyreTone),
    ...corners.map((c) => c.brakeTone),
    ...puSubsystems.map((p) => p.tone),
    ersTone,
    gearboxTone,
    coolingTone,
    fuelTone,
  ];
  const masterTone: SubsystemHealthTone = allTones.includes('critical')
    ? 'critical'
    : allTones.includes('caution')
      ? 'caution'
      : 'nominal';

  const masterSummary =
    masterTone === 'critical'
      ? '存在高危遥测告警 · 建议立即检查标红子系统'
      : masterTone === 'caution'
        ? '部分子系统逼近阈值 · 注意温控与能耗管理'
        : '全车 16 路工程遥测正常 · 运行于最佳窗口';

  return {
    driverId: car.driverId,
    driverCode: car.driverCode,
    driverNumber: car.driverNumber,
    position: car.position,
    speedKph,
    gear,
    rpm,
    drsState: car.drsActive ? 'OPEN' : car.drsEligible ? 'READY' : 'CLOSED',
    masterTone,
    masterSummary,
    aero: {
      frontWing,
      floor,
      rearWing,
      totalPaceLossMs: Math.round(damageMs),
      aeroBalanceFrontPct: round1(44.8 - (100 - fwIntegrity) * 0.12 - dirtyAirLoadLossPct * 0.18),
      dirtyAirLoadLossPct,
    },
    corners,
    powerUnit: {
      subsystems: puSubsystems,
      oilPressureBar: round1(clamp(5.2 + (rpm / 12000) * 1.6 - (oilTempC > 126 ? 0.3 : 0), 3.4, 7.2)),
      exhaustTempC: Math.round(clamp(740 + fuelFactor * 65 + paceFactor * 40 + (speedKph / 340) * 130, 520, 995)),
    },
    ers: {
      batterySocPct: car.ersEnergyPct,
      lapDeployPct: car.ersLapDeployPct,
      flowKw,
      flowDirection,
      batteryTempC,
      tone: ersTone,
    },
    gearbox: {
      oilTempC: gearboxTempC,
      integrityPct: gearboxIntegrity,
      shiftLoadLabel: car.paceMode === 'push' ? '高负荷换挡' : car.paceMode === 'save' ? '平顺节能' : '标准负荷',
      tone: gearboxTone,
    },
    cooling: {
      coolantTempC,
      oilTempC,
      coolingMarginC,
      radiatorLoadPct,
      tone: coolingTone,
    },
    fuel: {
      remainingKg: car.fuelRemainingKg,
      burnPerLapKg: car.fuelBurnPerLapKg,
      deltaLaps: car.fuelDeltaLaps,
      tone: fuelTone,
    },
  };
}
