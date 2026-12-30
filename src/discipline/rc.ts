import { BUGGY_1_10, Car } from '../physics/car';
import { SURFACES } from '../physics/surfaces';
import type { Discipline } from './types';

/**
 * RC: buggy 1/10 4WD elétrico em pistas de 3–6 m de largura. Os valores são os
 * afinados à mão até 0e0acec — mexer aqui muda a condução do RC (o
 * `scripts/rc-golden-test.ts` deteta qualquer diferença).
 */
export const RC: Discipline = {
  id: 'rc',
  label: 'RC 1/10',
  surfaces: SURFACES,
  createVehicle: () => new Car(BUGGY_1_10),
  track: {
    sampleSpacing: 0.2,
    curvatureWindow: 1,
    kerbWidth: 0.32,
    // corretor de plástico de pista RC: poucos milímetros
    kerbHeight: 0.004,
    kerbAutoRadius: 6.5,
    kerbExtend: 0.6,
    queryWindow: 60, // ±12 m
    crossingClearance: 0.55,
    overlapMargin: 1.5,
    tunnelLength: 9,
    barrierRadius: 0.07,
  },
  // tubo de PVC / mangueira
  barrier: {
    restitutionSoft: 0.35,
    restitutionHard: 0.18,
    restitutionSpeed: 10,
    restingSpeed: 0.5,
    friction: 0.7,
    wheelFriction: 0.2,
    contactDrag: 1.5,
    softYawFactor: 8,
    softSpeed: 1.5,
    hardSpeed: 8,
    slop: 0.002,
  },
  camera: {
    chase: { dist: 2.6, distPerSpeed: 0.04, height: 1.55, heightPerSpeed: 0.02, ahead: 1.2, lookY: 0.1, fov: 58 },
    stand: { height: 3.65, zoomGain: 900, zoomOffset: 8, fovMin: 18, fovMax: 55, lookY: 0.05 },
    topHeight: 16,
    topBack: 4,
    near: 0.05,
    far: 500,
  },
  feel: {
    resetBeyond: 1,
    hopFrom: 0.6,
    hopGain: 0.25,
    hopMax: 0.7,
    dustRate: 120,
    dustSlipFrom: 0.5,
    dustSlipGain: 0.8,
    dustSpeedGain: 0.01,
    skidWidth: 0.04,
    skidSegment: 0.05,
  },
  fx: {
    dustSize: 1,
    skidWidthFront: 0.04,
    skidBreak: 0.6,
    shadowHalf: 11,
    csmFar: 180,
    csmSplitFrom: 4,
    reflectionHeight: 0.1,
    reflectionNear: 0.05,
    reflectionFar: 150,
    reflectionMaxLead: 0.6,
    vegetationLod: [26, 60],
    puddles: true,
    // exposição automática lenta e subtil também no RC (só no nível Alto, com o pipeline)
    eyeAdaptation: true,
    exhaust: null,
  },
  audio: {
    voice: 'electric',
    kerbStripe: 0.5,
    near: 3,
    distFalloff: 12,
    impactFrom: 0.25,
    impactRange: 3,
  },
  rules: {
    widthRange: [2.8, 6],
    lengthRange: [80, 700],
    maxArea: 7500,
    maxSide: 170,
    tightMargin: 0.6,
    sectionGap: 1.5,
    sectionAlong: 15,
    standClearance: 1.5,
    cornerRadius: 12,
    startClear: 3,
    startMaxCurvature: 1 / 20,
    startMaxTurnDeg: 3,
    startGridStraight: 4,
    hairpinTurnDeg: 150,
    hairpinMaxRadius: 4,
    longStraight: 20,
    fastCornerDeg: 80,
    cornerChainGap: 8,
    lowBrakingFraction: 0.2,
    brakingDecel: 3,
    crossings: true,
    // limites por omissão do bot-lap (lat 9,5 m/s², travagem 8 m/s², buggy 1/10)
    speedLimits(latAccel = 9.5, brakeDecel = 8) {
      const p = BUGGY_1_10;
      return {
        latAccel,
        brakeDecel,
        accel: (v) => Math.min(9, (p.motorForce * Math.max(0, 1 - v / p.topSpeed) - p.dragCoef * v * v) / p.mass),
        topSpeed: p.topSpeed * 0.95,
      };
    },
  },
  editor: {
    maxRadius: 40,
    defaultRadius: 3,
    startMargin: 0.5,
  },
  gridBack: 1,
};
