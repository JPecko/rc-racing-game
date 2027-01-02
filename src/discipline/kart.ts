import { KART_125, KART_ELECTRIC, KART_RENTAL, Kart, type KartParams } from '../physics/kart';
import { SURFACES, type Surface, type SurfaceId } from '../physics/surfaces';
import type { Discipline } from './types';

/**
 * Pisos para pneus slick de kart. O grip é relativo ao asfalto (o μ do pneu
 * está nos parâmetros do kart); as cores e o pó são os mesmos do RC.
 */
const k = (id: SurfaceId, v: Partial<Surface>): Surface => ({ ...SURFACES[id], ...v });
const KART_SURFACES: Record<SurfaceId, Surface> = {
  asphalt: k('asphalt', { grip: 1, stiffness: 1, slideRatio: 0.82, rolling: 0.015, dust: 0.02 }),
  // corretor de cimento pintado, com relevo: menos grip e trepida
  kerb: k('kerb', { grip: 0.85, stiffness: 0.95, slideRatio: 0.8, rolling: 0.03, dust: 0.02 }),
  // escapatória de relva: sair da pista custa tempo pelo grip, não por bater
  // (rolling alto: um kart de pneus pequenos atola-se na relva; ir a fundo pela escapatória não compensa)
  grass: k('grass', { grip: 0.42, stiffness: 0.7, slideRatio: 0.92, rolling: 0.2, dust: 0.35 }),
  clay: k('clay', { grip: 0.5, stiffness: 0.7, slideRatio: 0.9, rolling: 0.07 }),
  looseDirt: k('looseDirt', { grip: 0.38, stiffness: 0.6, slideRatio: 0.92, rolling: 0.1 }),
  carpet: k('carpet', { grip: 1.05, stiffness: 1, slideRatio: 0.8, rolling: 0.015 }),
};

/**
 * Parâmetros do kart, com `?kart={"tireMu":1.9,...}` por cima (afinação à mão;
 * só números conhecidos, o resto ignora-se).
 */
function kartParams(base: KartParams = KART_125): KartParams {
  const raw = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('kart');
  if (!raw) return base;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const p = { ...base } as Record<string, unknown>;
    for (const [key, v] of Object.entries(o)) if (typeof p[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) p[key] = v;
    return p as unknown as KartParams;
  } catch {
    return base;
  }
}

/** perfil do bot/validação (~1,8 g em curva, ~0,85 g a travar) pelo motor de um kart */
function kartSpeedLimits(p: KartParams, lat0 = 17, brake0 = 8) {
  return (latAccel = lat0, brakeDecel = brake0) => {
    const kart = new Kart(p);
    return {
      latAccel,
      brakeDecel,
      accel: (v: number) => {
        const rpm = Math.max(p.electric ? 0 : p.clutchLockRpm, (v / p.wheelRadiusRear) * p.gearRatio * (60 / (2 * Math.PI)));
        const f = (kart.engineTorque(rpm) * p.gearRatio * p.driveEfficiency) / p.wheelRadiusRear;
        return Math.min(p.electric ? 7 : 6, (f - p.dragCoef * v * v) / p.mass);
      },
      topSpeed: kart.body.topSpeed * 0.95,
    };
  };
}

/**
 * Kart 125 cc de competição em kartódromos de 8–10 m de largura, 600–1700 m de
 * volta, com corretor na borda, escapatória de relva e parede de pneus.
 * Valores de partida (fase 2 do docs/plano-kart.md): a afinar à mão.
 */
export const KART: Discipline = {
  id: 'kart',
  label: 'Kart 125',
  surfaces: KART_SURFACES,
  createVehicle: () => new Kart(kartParams()),
  kart: KART_125,
  track: {
    sampleSpacing: 0.25,
    curvatureWindow: 4,
    kerbWidth: 1,
    // corretor de kartódromo: rampa curta e topo quase plano, ~2 cm acima do asfalto
    kerbHeight: 0.022,
    kerbAutoRadius: 25,
    kerbExtend: 3,
    queryWindow: 64, // ±16 m
    crossingClearance: 3.5,
    overlapMargin: 4,
    tunnelLength: 25,
    barrierRadius: 0.32,
  },
  // parede de pneus / barreira plástica: absorve muito
  barrier: {
    restitutionSoft: 0.25,
    restitutionHard: 0.1,
    restitutionSpeed: 18,
    restingSpeed: 1,
    friction: 0.6,
    wheelFriction: 0.3,
    contactDrag: 0.3,
    softYawFactor: 5,
    softSpeed: 3,
    hardSpeed: 14,
    slop: 0.005,
  },
  camera: {
    chase: { dist: 3.4, distPerSpeed: 0.035, height: 1.25, heightPerSpeed: 0.006, ahead: 3, lookY: 0.55, fov: 62 },
    // olho dentro do capacete (a malha do capacete fica de costas para a câmara e não se vê)
    onboard: { x: -0.24, y: 0.83, z: 0, ahead: 5, lookY: 0.05, fov: 75, headYaw: 0.5 },
    // câmara "TV": o kart é 4× maior do que o buggy, o zoom fica mais largo
    stand: { height: 3.65, zoomGain: 1100, zoomOffset: 10, fovMin: 8, fovMax: 55, lookY: 0.3 },
    topHeight: 60,
    topBack: 15,
    near: 0.1,
    far: 1500,
  },
  feel: {
    resetBeyond: 3,
    hopFrom: 3,
    hopGain: 0.05,
    hopMax: 0.3,
    dustRate: 120,
    dustSlipFrom: 0.5,
    dustSlipGain: 0.8,
    dustSpeedGain: 0.004,
    skidWidth: 0.2,
    skidSegment: 0.15,
  },
  fx: {
    dustSize: 3,
    skidWidthFront: 0.13,
    skidBreak: 3,
    shadowHalf: 25,
    csmFar: 300,
    csmSplitFrom: 8,
    reflectionHeight: 0.5,
    reflectionNear: 0.1,
    reflectionFar: 300,
    reflectionMaxLead: 2,
    vegetationLod: [50, 120],
    // sem poças no kart v1 (no asfalto não há e as de 1–3 m na relva ficam para depois)
    puddles: false,
    eyeAdaptation: true,
    // ponteira do silenciador (atrás, à direita; ver kartModel.ts: cambota + silenciador)
    exhaust: [-1.09, 0.48, 0.83],
  },
  audio: {
    voice: 'twoStroke',
    tyreWall: true,
    kerbStripe: 1,
    near: 6,
    distFalloff: 30,
    impactFrom: 0.5,
    impactRange: 6,
  },
  rules: {
    widthRange: [7, 12],
    lengthRange: [600, 1700],
    maxArea: 200000,
    maxSide: 500,
    tightMargin: 1.5,
    // entre as bordas do asfalto de dois troços (a escapatória encolhe entre eles): 2,5 m de
    // relva de cada lado mais as duas paredes de pneus. Palmela tem 14 m nos troços mais juntos
    sectionGap: 6,
    sectionAlong: 60,
    standClearance: 5,
    cornerRadius: 45,
    startClear: 15,
    startMaxCurvature: 1 / 100,
    startMaxTurnDeg: 3,
    startGridStraight: 40,
    hairpinTurnDeg: 150,
    hairpinMaxRadius: 12,
    longStraight: 120,
    fastCornerDeg: 80,
    cornerChainGap: 30,
    lowBrakingFraction: 0.15,
    brakingDecel: 5,
    // pontes e túneis: pistas cobertas em dois pisos
    crossings: true,
    // perfil do bot: ~1,8 g em curva, ~0,85 g a travar (só atrás), aceleração do motor
    speedLimits: kartSpeedLimits(KART_125),
  },
  editor: {
    maxRadius: 150,
    defaultRadius: 12,
    startMargin: 2,
  },
  gridBack: 5,
};

/**
 * Kart elétrico das pistas cobertas (TrackDef.kart = 'electric'): a mesma disciplina
 * (pistas, câmaras, regras, barreiras), outro veículo — motor elétrico sem embraiagem
 * (80 km/h, binário cheio desde parado), para-choques à volta, sem escape nem fumo, e o
 * zumbido elétrico no lugar do 2 tempos.
 */
export const KART_E: Discipline = {
  ...KART,
  label: 'Kart elétrico',
  createVehicle: () => new Kart(kartParams(KART_ELECTRIC)),
  kart: KART_ELECTRIC,
  fx: { ...KART.fx, exhaust: null },
  audio: { ...KART.audio, voice: 'electric', motorPitch: 0.55 },
  // pneus mais duros e mais peso: um pouco menos de g em curva e a travar
  rules: { ...KART.rules, speedLimits: kartSpeedLimits(KART_ELECTRIC, 15.5, 7.5) },
};

/**
 * Kart elétrico de aluguer (TrackDef.kart = 'rental', Montijo): a mesma disciplina, o
 * veículo de aluguer — mais pesado, limitado a ~62 km/h, pneus duros, zumbido mais grave.
 */
export const KART_R: Discipline = {
  ...KART,
  label: 'Kart de aluguer',
  createVehicle: () => new Kart(kartParams(KART_RENTAL)),
  kart: KART_RENTAL,
  fx: { ...KART.fx, exhaust: null },
  audio: { ...KART.audio, voice: 'electric', motorPitch: 0.42 },
  // pneus duros e muito peso: menos g em curva e a travar
  rules: { ...KART.rules, speedLimits: kartSpeedLimits(KART_RENTAL, 13.5, 7) },
};
