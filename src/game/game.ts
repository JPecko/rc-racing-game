import * as THREE from 'three';
import type { CarInput } from '../physics/car';
import type { Vehicle } from '../physics/vehicle';
import { collideWithBarriers, type BarrierContact } from '../physics/collision';
import { audio } from '../audio/audio';
import { impactGain, SoundModel } from '../audio/soundModel';
import { createSoundModel, type CarSoundModel } from '../audio/carSound';
import { applySlope } from '../physics/slope';
import { Track, type TrackDef, type TrackQuery } from '../track/track';
import { KART_KERB_RIDE, KerbRide, RC_KERB_RIDE } from '../physics/kerbRide';
import { WheelSurfaceSampler } from '../track/surfaceSampler';
import { buildTrackScene } from '../render/trackMesh';
import { createVehicleMesh, type VehicleMesh } from '../render/vehicleMesh';
import { Dust } from '../render/dust';
import { SkySystem, SUN_DIR } from '../render/sky';
import { LightRig } from '../render/light/lightRig';
import { findHallInfo } from '../render/light/hallLight';
import { SkidMarks } from '../render/skidMarks';
import { CarReflections, defaultReflectionQuality, excludeClutterFromReflections, hideFromReflections, NO_REFLECTION_LAYER, reflectionQualityFromUrl } from '../render/reflections';
// luz fotorrealista (materiais e reflexos): intensidade da sonda, afinação dos materiais, ?matdebug
import { probeIntensity } from '../render/light/probe';
import { updateMaterialTuning } from '../render/light/materialPhys';
import { applyMaterialDebug, materialDebugMode } from '../render/light/materialDebug';
import { CAMERA_LABELS, CameraRig } from '../render/cameraRig';
import { clearEnvironmentLod, updateEnvironmentLod } from '../render/vegetation';
import { updateWind } from '../render/wind';
import { updateCrowd } from '../render/facility/crowd';
import { Keyboard } from './input';
import { LapTimer, type LapEvent, formatTime } from './timing';
import { GhostRecorder, ghostPoseAt, loadGhost, saveGhost, clearGhost, type GhostLap, type GhostPose } from './ghost';
import { DeltaRef, RaceDeltaRef, raceDistance } from './deltaRef';
import { Hud, type LapRecord, type TowerRow } from './hud';
import { Minimap, type MapDot } from './minimap';
import { SunShadows } from '../render/fx/sunShadows';
import { Puddles, type PuddleCar } from '../render/fx/puddles';
import { PostPipeline } from '../render/post/pipeline';
import { driverSignals } from '../render/onboardHead';
import { Debris, type DebrisWheel } from '../render/fx/debris';
import { type DamageWheel, GroundDamage } from '../render/groundDamage';
import { CockpitSoundModel } from '../audio/cockpitSoundModel';
import type { PlayerSettings } from './settings';
import type { GameMode, Provisional, RunOutcome, RunSpec } from './run';
import type { RunResult } from './competition';
import { gridIndex, RaceSession, type RaceEvent } from './race';
import { courseId, directionSign, indexAtProgress, progressDistance, raceHeading } from '../track/direction';
import type { LiveRace } from '../net/liveRace';
import { hallInside } from '../track/hall';
import { KART_KINDS, KART_KIND_LABELS, kartBase, kartKindOf, kartVariant, type KartKind } from '../track/tracks';
import { disciplineOf } from '../discipline';

/** passo fixo da física: determinístico e estável para os pneus */
const PHYSICS_DT = 1 / 360;
/** frames mais lentos do que isto (s) contam para baixar a qualidade dos reflexos */
const SLOW_FRAME = 1 / 40;

/** fantasma de um adversário na competição (malha translúcida + etiqueta com o nome) */
interface RaceGhost {
  lap: GhostLap;
  mesh: VehicleMesh;
  /** índice do fantasma na pista (para a altura: fica no seu nível no cruzamento) */
  hint: { index: number };
  /** distância de corrida do fantasma em cada instante (posição e diferenças na torre) */
  ref: Pick<RaceDeltaRef, 'distanceAt' | 'timeAt'>;
  /** aparece em pista (modo dos fantasmas); senão só no mapa, na diferença e na torre */
  onTrack: boolean;
  /** adversário ao vivo (corrida contra um amigo): a trajetória vai chegando pela rede */
  live?: LiveRace;
}

/** (v2: o M no menu desligava o mapa sem aviso; a chave nova volta a mostrá-lo a todos) */
const MINIMAP_KEY = 'rc.hud.minimap.v2';

/**
 * Sessão de jogo com um carro: contra-relógio (volta lançada, fantasma da
 * melhor volta) ou tentativa de manga da competição (startRun).
 */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** luz do sol e sombras em tempo real (fx/sunShadows.ts) */
  private readonly shadows: SunShadows;
  /** sol, céu, IBL, neblina e exposição (render/light) */
  private readonly light: LightRig;
  /** poças com ondulação (fx/puddles.ts) */
  private readonly puddles = new Puddles();
  private readonly puddleCar: PuddleCar = { x: 0, z: 0, y: 0, vx: 0, vz: 0, speed: 0, wheels: new Float32Array(8) };
  /** pós-processamento (efeitos de ecrã; sem nenhum ligado desenha direto) */
  private post!: PostPipeline;
  private track: Track;
  /** cena estática da pista atual (chão, piso, barreiras, recinto) */
  private trackScene: THREE.Group;
  /** piso debaixo de cada roda (pistas mistas, corretores) */
  private surfaces: WheelSurfaceSampler;
  /** veículo da disciplina da pista (por agora só o RC; o kart troca-o na fase 2) */
  private car: Vehicle;
  private carMesh: VehicleMesh;
  /** grupo fixo com a malha do veículo (a malha troca com a disciplina; o desfoque de movimento segue o grupo) */
  private readonly vehicleHolder = new THREE.Group();
  private ghostMesh: VehicleMesh | null = null;
  private readonly dust = new Dust();
  /** detritos dos pneus (kart: borracha, relva, terra) e pó acumulado no cockpit */
  private readonly debris = new Debris();
  private readonly debrisWheels: DebrisWheel[] = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0, slip: 0, surface: null as unknown as DebrisWheel['surface'] }));
  /** fantasmas: última posição (velocidade para os detritos) */
  private readonly ghostLast = new Map<VehicleMesh, { x: number; z: number }>();
  /** chave das rodas de cada fantasma nos estragos do chão */
  private readonly ghostKeys = new Map<VehicleMesh, number>();
  private readonly ghostDamage: DamageWheel = {
    x: 0, y: 0, z: 0, contact: true, load: 0, loadNorm: 1, vx: 0, vz: 0, yaw: 0, slip: 0, width: 0.2,
    surface: null as unknown as DamageWheel['surface'], player: false,
  };
  /** som de quem vai sentado no kart (câmara de bordo) */
  private readonly cockpitSound = new CockpitSoundModel();
  private readonly cockpitPoint = new THREE.Vector3();
  private readonly skySystem = new SkySystem();
  private readonly skidMarks = new SkidMarks();
  /** estragos persistentes dos pneus na relva e na terra (groundDamage.ts) */
  private readonly groundDamage = new GroundDamage();
  private readonly damageWheels: DamageWheel[] = [0, 1, 2, 3].map(() => ({
    x: 0, y: 0, z: 0, contact: false, load: 0, loadNorm: 0, vx: 0, vz: 0, yaw: 0, slip: 0, width: 0,
    surface: null as unknown as DamageWheel['surface'], player: true,
  }));
  private readonly shadowFocus = new THREE.Vector3();
  private readonly logStats = new URLSearchParams(location.search).has('stats');
  private statsFrame = 0;
  /** reflexos dinâmicos do mundo na carroçaria (câmara cúbica + PMREM) */
  private readonly reflections: CarReflections;
  /** ?reflections= força a qualidade; sem ele, baixa sozinha se os frames ficarem lentos */
  private readonly reflectionsForced: boolean;
  private slowTime = 0;
  private readonly rig: CameraRig;
  private readonly keys = new Keyboard();
  private readonly hud = new Hud();
  private timer: LapTimer;
  /** contra-relógio no sentido invertido (a competição tem o sentido de cada manga) */
  private taReversed = false;
  private readonly recorder = new GhostRecorder();
  private best: GhostLap | null;
  private deltaRef: DeltaRef | null = null;
  private showGhost = true;
  private paused = true;
  private settings: PlayerSettings;
  private readonly laps: LapRecord[] = [];
  private readonly input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  /** comandos que chegam ao carro neste passo (na competição, filtrados pela tentativa) */
  private readonly stepInput: CarInput = { throttle: 0, brake: 0, steer: 0 };
  /* ---- competição: tentativa de manga em curso (null = contra-relógio) ---- */
  private race: RaceSession | null = null;
  private runSpec: RunSpec | null = null;
  /** última classificação provisória (atualizada 4×/s) */
  private provisional: Provisional | null = null;
  private provisionalAt = 0;
  private runDone: ((outcome: RunOutcome) => void) | null = null;
  private readonly raceRecorder = new GhostRecorder();
  /** trajetória da tentativa atual, fechada na meta */
  private raceGhost: GhostLap | null = null;
  private raceGhosts: RaceGhost[] = [];
  /** diferença em corrida para o fantasma mais rápido */
  private gapRef: { ref: RaceDeltaRef; ghost: GhostLap } | null = null;
  private readonly raceLaps: LapRecord[] = [];
  private readonly raceEvents: RaceEvent[] = [];
  /** corrida ao vivo: comandos a zero enquanto o cartão da pausa está aberto (o tempo não pára) */
  private inputHold = false;
  /** duração do último frame (s) */
  private frameDt = 0;
  private readonly labelPos = new THREE.Vector3();
  /**
   * Contra-relógio no kart: os fantasmas das melhores voltas dos outros karts na mesma pista
   * (cada um com o seu kart e a sua velocidade), ao lado do fantasma da melhor volta do kart em uso.
   */
  private kartGhosts: { kind: KartKind; lap: GhostLap; mesh: VehicleMesh; hint: { index: number } }[] = [];
  private kartGhostsKey = '';
  private readonly minimap = new Minimap(document.getElementById('hud-minimap') as HTMLCanvasElement);
  private readonly dots: MapDot[] = [];
  private readonly q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  private readonly ghostPose: GhostPose = { x: 0, z: 0, yaw: 0, steer: 0 };
  private carIndex = -1;
  /** altura do chão debaixo do carro (pistas com ponte e rampas; 0 numa pista plana) */
  private carY = 0;
  /** índice do fantasma do contra-relógio na pista */
  private readonly ghostHint = { index: -1 };
  private readonly gq: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  /** ?at=<metros>: põe o carro a essa distância da meta (depuração / capturas) */
  private readonly debugAt = (() => {
    const v = new URLSearchParams(location.search).get('at');
    return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  })();
  private accumulator = 0;
  private lastFrame = performance.now();
  private dustAcc = 0;
  onPause: () => void = () => {};
  /** o som foi ligado/desligado pela tecla N (o menu atualiza o seletor) */
  onSoundChange: () => void = () => {};

  constructor(canvas: HTMLCanvasElement, trackDef: TrackDef, settings: PlayerSettings) {
    this.settings = settings;
    this.track = new Track(trackDef);
    this.car = this.track.disc.createVehicle();
    this.surfaces = new WheelSurfaceSampler(this.track);
    this.timer = new LapTimer(this.track);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // tone mapping (AgX fílmico), exposição (EV100) e espaço de cor de saída: LightRig (render/light)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // vários renders por frame (reflexos): o contador de chamadas é reposto à mão em render()
    this.renderer.info.autoReset = false;

    // céu físico + sol + mapa de ambiente (IBL com o ressalto do chão) + neblina física;
    // sem HemisphereLight: a luz ambiente é só o IBL (as sombras ficam com o céu e o ressalto)
    this.scene.add(this.skySystem.sky);
    this.shadows = new SunShadows(this.renderer, this.scene);
    this.light = new LightRig(this.renderer, this.scene, this.skySystem, this.shadows.sun);

    this.trackScene = buildTrackScene(this.track);
    this.scene.add(this.trackScene);
    this.light.setHall(findHallInfo(this.trackScene));
    this.light.setIndoorMix(0);
    this.hallMix = -1;
    this.carMesh = createVehicleMesh(this.track.disc, settings.color);
    this.carMesh.setName?.(this.race && this.runSpec ? this.runSpec.player.name : settings.name);
    this.carMesh.setDash?.(this.hud.dash);
    this.vehicleHolder.add(this.carMesh.root);
    this.scene.add(this.vehicleHolder);
    this.scene.add(this.dust.points);
    this.scene.add(this.debris.points);
    this.scene.add(this.skidMarks.mesh);
    this.dust.setColor(this.track.surfaceAt(0).dustColor);

    // reflexos: o carro e o pó não entram na captura (a câmara principal continua a vê-los)
    hideFromReflections(this.vehicleHolder);
    hideFromReflections(this.dust.points);
    hideFromReflections(this.debris.points);
    excludeClutterFromReflections(this.scene);
    const forced = reflectionQualityFromUrl();
    this.reflectionsForced = forced != null;
    this.reflections = new CarReflections(this.renderer, this.scene, forced ?? defaultReflectionQuality(), this.skySystem.sky);

    this.rig = new CameraRig(this.track, 1);
    this.rig.camera.layers.enable(NO_REFLECTION_LAYER);
    this.post = new PostPipeline(this.renderer, this.scene, this.rig.camera, SUN_DIR, this.vehicleHolder);
    this.scene.add(this.puddles.root);
    this.onTrackChanged();
    this.hud.setCamera(CAMERA_LABELS[this.rig.mode]);

    this.best = loadGhost(courseId(this.track.def.id, this.taReversed));
    this.applyBest();
    this.minimap.setTrack(this.track);
    this.minimap.setVisible(localStorage.getItem(MINIMAP_KEY) !== 'off');

    // M e N só em jogo: com o menu (ou a pausa) aberto o aviso não se vê e a escolha ficava
    // gravada sem se dar por isso (o mapa "desaparecia" da corrida seguinte)
    this.keys.on(['KeyN'], () => {
      if (this.paused) return;
      this.hud.toast(audio.toggleMute() ? 'Som ligado' : 'Som desligado');
      this.onSoundChange();
    });
    this.keys.on(['KeyM'], () => {
      if (this.paused) return;
      this.minimap.setVisible(!this.minimap.isVisible);
      localStorage.setItem(MINIMAP_KEY, this.minimap.isVisible ? 'on' : 'off');
      this.hud.toast(this.minimap.isVisible ? 'Mapa ligado' : 'Mapa desligado');
    });
    this.keys.on(['KeyR'], () => {
      if (this.paused) return;
      if (!this.race) return this.resetCar(true);
      // competição: nada é anulado, o tempo perdido é a penalização
      if (this.race.phase !== 'racing') return;
      this.resetCar(false);
      this.hud.toast('Carro reposto');
    });
    this.keys.on(['KeyC'], () => this.hud.setCamera(CAMERA_LABELS[this.rig.cycle()]));
    this.keys.on(['KeyG'], () => {
      // competição sem fantasmas carregados: liga-se na pausa (Esc › Fantasmas)
      if (this.race && !this.raceGhosts.some((g) => g.onTrack)) return this.hud.toast('Sem fantasmas nesta manga · Esc › Fantasmas');
      this.showGhost = !this.showGhost;
      if (this.race) this.hud.toast(this.showGhost ? 'Fantasmas ligados' : 'Fantasmas desligados');
      else this.hud.toast(this.showGhost ? 'Fantasma ligado' : 'Fantasma desligado');
    });
    this.keys.on(['Escape', 'KeyP'], () => {
      // depois da meta (o carro a deslizar) a tentativa já está fechada: sem pausa
      if (this.race && (this.race.phase === 'finished' || this.race.phase === 'done')) return;
      // corrida ao vivo: o tempo não pára (o outro continua a correr); só abre o cartão
      if (this.runSpec?.live && !this.paused) return this.onPause();
      if (!this.paused) this.pause();
    });

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.placeAtStart();
    requestAnimationFrame(this.frame);
  }

  get trackName(): string {
    return this.track.def.name;
  }

  get trackId(): string {
    return this.track.def.id;
  }

  /** a definição da pista carregada (o mesmo objeto que se passou a loadTrack) */
  get trackDef(): TrackDef {
    return this.track.def;
  }

  /** mensagem curta no HUD (ex.: o teste do editor de pistas) */
  toast(msg: string, ms?: number): void {
    this.hud.toast(msg, ms);
  }

  private suspended = false;

  /**
   * Suspende o jogo por trás de um ecrã que o tapa todo (editor de pistas):
   * pausa, não desenha (poupa a GPU) e ignora as teclas.
   */
  setSuspended(s: boolean): void {
    if (s === this.suspended) return;
    this.suspended = s;
    this.keys.enabled = !s;
    this.keys.clear();
    if (s) {
      this.paused = true;
      audio.silence();
    }
    this.lastFrame = performance.now();
  }

  get isSuspended(): boolean {
    return this.suspended;
  }

  /**
   * Troca de pista (com o jogo em pausa, nos menus): constrói a cena nova,
   * recomeça a sessão de contra-relógio e carrega a melhor volta dessa pista.
   * Não se chama a meio de uma tentativa da competição.
   */
  /** `force`: recarrega mesmo com o mesmo id (o editor testa sempre com EDITOR_TEST_ID) */
  loadTrack(def: TrackDef, force = false): void {
    if (!force && def.id === this.track.def.id) return;
    if (this.race) this.exitRace();
    this.scene.remove(this.trackScene);
    disposeCanvasTextures(this.trackScene);
    clearEnvironmentLod();
    const oldDisc = this.track.disc;
    this.track = new Track(def);
    if (this.track.disc !== oldDisc) this.swapVehicle();
    this.surfaces = new WheelSurfaceSampler(this.track);
    this.timer = new LapTimer(this.track, this.taReversed);
    this.trackScene = buildTrackScene(this.track);
    this.scene.add(this.trackScene);
    this.light.setHall(findHallInfo(this.trackScene));
    this.light.setIndoorMix(0);
    this.hallMix = -1;
    excludeClutterFromReflections(this.scene);
    this.rig.setTrack(this.track);
    this.hud.setCamera(CAMERA_LABELS[this.rig.mode]);
    this.onTrackChanged();
    this.minimap.setTrack(this.track);
    this.dust.setColor(this.track.surfaceAt(0).dustColor);
    this.best = loadGhost(courseId(def.id, this.taReversed));
    this.applyBest();
    this.restart();
    this.skidMarks.clear();
    this.paused = true;
  }

  /** a pista é de outra disciplina: veículo e malha novos (o fantasma refaz-se em applyBest) */
  private swapVehicle(): void {
    this.car = this.track.disc.createVehicle();
    this.carMesh.root.removeFromParent();
    this.carMesh.dispose();
    this.carMesh = createVehicleMesh(this.track.disc, this.race && this.runSpec ? this.runSpec.player.color : this.settings.color);
    this.carMesh.setName?.(this.race && this.runSpec ? this.runSpec.player.name : this.settings.name);
    this.carMesh.setLivery?.(this.race && this.runSpec ? (this.runSpec.player.livery ?? []) : []);
    this.carMesh.setDash?.(this.hud.dash);
    this.vehicleHolder.add(this.carMesh.root);
    hideFromReflections(this.vehicleHolder);
    this.carMesh.setEnvMap(this.reflections.texture, probeIntensity(this.scene));
  }

  get bestTime(): number | null {
    return this.best?.time ?? null;
  }

  /** sentido de corrida atual: o da manga em curso, ou o do contra-relógio */
  private get reversed(): boolean {
    return this.race ? this.race.reversed : this.taReversed;
  }

  get timeAttackReversed(): boolean {
    return this.taReversed;
  }

  /**
   * Contra-relógio: muda o sentido de corrida (com o jogo em pausa, no menu).
   * A melhor volta e o fantasma são de cada sentido; a sessão recomeça.
   */
  setTimeAttackDirection(reversed: boolean): void {
    if (reversed === this.taReversed) return;
    this.taReversed = reversed;
    this.timer = new LapTimer(this.track, reversed);
    this.best = loadGhost(courseId(this.track.def.id, reversed));
    this.laps.length = 0;
    // a meio da competição o HUD é da manga: o resto aplica-se em exitRace()
    if (this.race) return;
    this.applyBest();
    this.restart();
  }

  /** câmara fixa de depuração (?view=x,y,z,alvoX,alvoY,alvoZ, relativa ao carro) */
  debugView: number[] | null = null;
  /** pavilhão parcial: quanto a câmara está dentro (0–1, suavizado); -1 = ainda por medir */
  private hallMix = -1;
  /** comandos fixos de depuração (?drive=acelerador,direção), para capturas com o carro em andamento */
  debugInput: CarInput | null = null;

  /** muda para uma câmara pelo nome (usado por ?cam= para depuração) */
  setCamera(mode: string): void {
    for (let k = 0; k < 3 && this.rig.mode !== mode; k++) this.rig.cycle();
    this.hud.setCamera(CAMERA_LABELS[this.rig.mode]);
  }

  start(settings: PlayerSettings): void {
    this.settings = settings;
    this.carMesh.setColor(settings.color);
    this.carMesh.setName?.(settings.name);
    this.carMesh.setLivery?.([]);
    this.paused = false;
    this.lastFrame = performance.now();
    this.rig.cut();
  }

  pause(): void {
    this.paused = true;
    this.onPause();
  }

  /** modo atual: contra-relógio livre ou tentativa de manga da competição */
  get mode(): GameMode {
    return this.race ? 'race' : 'timeAttack';
  }

  /**
   * Competição: começa uma tentativa de manga (carro parado na grelha, contagem
   * 3-2-1, cronómetro desde o verde). `onDone` é chamado uma vez, quando acaba
   * as voltas (depois de ~2 s a deslizar) ou desiste (abortRun); nessa altura o
   * jogo fica em pausa (sem chamar onPause). Uma tentativa anterior ainda por
   * acabar é descartada sem chamar o seu onDone.
   */
  startRun(spec: RunSpec, onDone: (outcome: RunOutcome) => void): void {
    this.clearRaceGhosts();
    this.race = new RaceSession(this.track, spec.laps, undefined, undefined, spec.reversed ?? false, spec.flipAt ?? 0);
    this.runSpec = spec;
    this.provisional = null;
    this.provisionalAt = 0;
    this.runDone = onDone;
    this.raceGhost = null;
    this.raceLaps.length = 0;
    this.carMesh.setColor(spec.player.color);
    this.carMesh.setName?.(spec.player.name);
    this.carMesh.setLivery?.(spec.player.livery ?? []);
    this.addRaceGhosts(spec.ghosts, spec.rivals);
    this.inputHold = false;
    if (spec.live) this.addLiveRival(spec.live.race);

    this.hud.setRaceMode(true, `${spec.label} · ${spec.player.name}`, spec.player.color);
    this.hud.setLaps(this.raceLaps);
    this.hud.setLast(null);
    this.hud.setBest(null);
    this.hud.setDelta(null);

    this.placeOnGrid();
    this.sound.reset();
    this.debris.clear();
    audio.cue('count');
    this.paused = false;
    this.accumulator = 0;
    this.lastFrame = performance.now();
  }

  /** competição: recomeça a tentativa atual da grelha (a anterior não conta nem chama o onDone) */
  restartRun(): void {
    if (!this.race || !this.runSpec || !this.runDone) return;
    this.startRun(this.runSpec, this.runDone);
  }

  /**
   * Competição: troca os fantasmas da tentativa a decorrer (mudou-se o modo na
   * pausa). Com fantasmas novos, ficam visíveis (anula o G).
   */
  setRunGhosts(ghosts: GhostLap[]): void {
    if (!this.race || !this.runSpec) return;
    this.runSpec = { ...this.runSpec, ghosts };
    this.clearRaceGhosts();
    this.addRaceGhosts(ghosts, this.runSpec.rivals);
    if (ghosts.length) this.showGhost = true;
  }

  /** fantasmas dos adversários (escondidos até ao verde) */
  private addRaceGhosts(ghosts: GhostLap[], rivals: GhostLap[] = []): void {
    if (!this.race) return;
    const all = [...ghosts, ...rivals.filter((r) => !ghosts.includes(r))];
    for (const lap of all) {
      const mesh = createVehicleMesh(this.track.disc, lap.color, true);
      mesh.setName?.(lap.carName);
      mesh.setLivery?.(lap.livery ?? []);
      // (os fantasmas ficam com o ambiente global: a sonda está no carro do jogador)
      hideFromReflections(mesh.root);
      mesh.setVisible(false);
      this.scene.add(mesh.root);
      this.raceGhosts.push({ lap, mesh, hint: { index: -1 }, ref: new RaceDeltaRef(this.track, lap, this.race.startReversed, this.race.flipAt), onTrack: ghosts.includes(lap) });
    }
    this.warmHidden(this.raceGhosts.map((g) => g.mesh.root));
    const fastest = this.raceGhosts.reduce<RaceGhost | null>((a, g) => (a == null || g.lap.time < a.lap.time ? g : a), null);
    this.gapRef = fastest && fastest.ref instanceof RaceDeltaRef ? { ref: fastest.ref, ghost: fastest.lap } : null;
    this.hud.setGhostLabels(this.raceGhosts.map((g) => ({ name: g.lap.carName, color: g.lap.color })));
  }

  /** corrida contra um amigo: o adversário ao vivo, como fantasma (sem colisões) */
  private addLiveRival(live: LiveRace): void {
    const lap = live.rival.lap;
    const mesh = createVehicleMesh(this.track.disc, lap.color, true);
    mesh.setName?.(lap.carName);
    mesh.setLivery?.(lap.livery ?? []);
    hideFromReflections(mesh.root);
    mesh.setVisible(false);
    this.scene.add(mesh.root);
    this.raceGhosts.push({ lap, mesh, hint: { index: -1 }, ref: live.rival.log, onTrack: true, live });
    this.warmHidden([mesh.root]);
    this.hud.setGhostLabels(this.raceGhosts.map((g) => ({ name: g.lap.carName, color: g.lap.color })));
  }

  /** corrida ao vivo: o cartão da pausa está aberto (o carro fica sem comandos, o tempo continua) */
  setInputHold(hold: boolean): void {
    this.inputHold = hold;
  }

  /** continua depois da pausa (os dois modos; na competição também a meio da contagem) */
  resume(): void {
    this.paused = false;
    this.lastFrame = performance.now();
  }

  /** competição: desiste da tentativa atual (DNF) e chama o onDone de startRun; o jogo fica em pausa */
  abortRun(): void {
    const result = this.race?.abort();
    this.paused = true;
    if (result) this.deliverRun(result);
  }

  /** volta ao contra-relógio (ao sair da competição): carro na partida, em pausa */
  exitRace(): void {
    if (!this.race) return;
    this.race = null;
    this.runSpec = null;
    this.runDone = null;
    this.raceGhost = null;
    this.clearRaceGhosts();
    this.hud.setRaceMode(false);
    this.carMesh.setColor(this.settings.color);
    this.carMesh.setName?.(this.settings.name);
    this.carMesh.setLivery?.([]);
    this.hud.setLaps(this.laps);
    this.hud.setLast(this.laps.at(-1)?.time ?? null);
    // fantasma e melhor volta do contra-relógio (o sentido pode ter mudado entretanto)
    this.applyBest();
    this.hud.setDelta(null);
    this.skidMarks.clear();
    this.placeAtStart();
    this.paused = true;
  }

  /** entrega o resultado da tentativa (uma só vez) e deixa o jogo em pausa */
  private deliverRun(result: RunResult): void {
    const done = this.runDone;
    this.runDone = null;
    this.paused = true;
    this.hud.setCountdown(null);
    done?.({ result, ghost: result.time != null ? this.raceGhost : null });
  }

  private clearRaceGhosts(): void {
    for (const g of this.raceGhosts) {
      g.mesh.root.removeFromParent();
      g.mesh.dispose();
    }
    this.raceGhosts = [];
    this.gapRef = null;
    this.hud.setGhostLabels([]);
  }

  /**
   * Pista com grelha pintada (kart, no sentido normal: trackMesh.kartGridMarks): o lugar da
   * pole, do lado direito de quem corre (m à esquerda do eixo, por isso negativo); sem grelha, 0 (ao centro)
   */
  private gridLateral(rev: boolean): number {
    const slot = this.runSpec?.gridSlot;
    const kartGrid = this.track.disc.id === 'kart' && !rev;
    // corrida contra um amigo: dois lugares lado a lado (no kart, a pole e o 2.º da grelha pintada)
    if (slot != null) return (kartGrid ? 0.5 : 0.35) * this.track.halfWidth * (slot === 0 ? -1 : 1);
    return kartGrid ? -this.track.halfWidth * 0.5 : 0;
  }

  /** competição: carro parado na grelha, GRID_BACK m antes da meta, alinhado com a pista (o kart no lugar da pole) */
  private placeOnGrid(): void {
    const rev = this.race?.reversed ?? false;
    const i = gridIndex(this.track, rev);
    const lat = this.gridLateral(rev);
    this.car.reset(this.track.px[i] + this.track.leftX(i) * lat, this.track.pz[i] + this.track.leftZ(i) * lat, raceHeading(this.track, i, rev));
    this.kerbRide.reset();
    this.carIndex = i;
    this.carY = this.track.py[i];
    this.hopY = this.hopV = 0;
    this.carMesh.root.position.y = 0;
    this.skidMarks.clear();
    this.rig.cut();
  }

  restart(): void {
    this.laps.length = 0;
    this.hud.setLaps(this.laps);
    this.hud.setLast(null);
    this.placeAtStart();
  }

  clearBest(): void {
    clearGhost(courseId(this.track.def.id, this.taReversed));
    this.best = null;
    this.applyBest();
  }

  private applyBest(): void {
    this.ghostMesh?.root.removeFromParent();
    this.ghostMesh?.dispose();
    this.ghostMesh = null;
    this.deltaRef = null;
    this.ghostHint.index = -1;
    if (this.best) {
      this.ghostMesh = createVehicleMesh(this.track.disc, this.best.color, true);
      this.ghostMesh.setName?.(this.best.carName);
      hideFromReflections(this.ghostMesh.root);
      this.scene.add(this.ghostMesh.root);
      this.warmHidden([this.ghostMesh.root]);
      this.deltaRef = new DeltaRef(this.track, this.best, this.taReversed);
    }
    this.hud.setBest(this.best?.time ?? null, this.best?.carName);
    this.loadKartGhosts();
  }

  /** recordes e fantasmas dos outros karts nesta pista e neste sentido (só no kart) */
  private loadKartGhosts(): void {
    const def = this.track.def;
    const key = `${def.id}|${this.taReversed}`;
    if (key !== this.kartGhostsKey) {
      this.kartGhostsKey = key;
      for (const g of this.kartGhosts) {
        g.mesh.root.removeFromParent();
        g.mesh.dispose();
      }
      this.kartGhosts = [];
      if (def.discipline === 'kart') {
        const base = kartBase(def);
        for (const kind of KART_KINDS) {
          if (kind === kartKindOf(def)) continue;
          const v = kartVariant(base, kind);
          const lap = loadGhost(courseId(v.id, this.taReversed));
          if (!lap) continue;
          const mesh = createVehicleMesh(disciplineOf(v), lap.color, true);
          mesh.setName?.(lap.carName);
          mesh.setVisible(false);
          hideFromReflections(mesh.root);
          this.scene.add(mesh.root);
          this.kartGhosts.push({ kind, lap, mesh, hint: { index: -1 } });
        }
        this.warmHidden(this.kartGhosts.map((g) => g.mesh.root));
      }
      this.hud.labelsTag = '';
    }
    if (def.discipline !== 'kart') {
      this.hud.setKartBests(null, []);
      return;
    }
    const base = kartBase(def);
    const others = KART_KINDS.filter((k) => k !== kartKindOf(def)).map((kind) => {
      const g = this.kartGhosts.find((x) => x.kind === kind);
      const lap = g?.lap ?? loadGhost(courseId(kartVariant(base, kind).id, this.taReversed));
      return { label: KART_KIND_LABELS[kind], time: lap?.time ?? null, who: lap?.carName, color: g ? lap!.color : undefined };
    });
    this.hud.setKartBests(KART_KIND_LABELS[kartKindOf(def)], others);
  }

  /** coloca o carro antes da meta, para fazer a volta lançada (na grelha, se a pista a tiver) */
  private placeAtStart(): void {
    const spacing = this.track.length / this.track.count;
    const back = Math.round(6 / spacing);
    // com grelha pintada (kart): no lugar da pole, como na competição; senão ao centro, 6 m antes da meta
    let lat = this.gridLateral(this.taReversed);
    let i = lat !== 0 ? gridIndex(this.track, this.taReversed) : indexAtProgress(this.track.count, -back, this.taReversed);
    // ?at=<m>: noutro ponto da volta (distância no sentido normal da pista), ao centro
    if (this.debugAt != null) {
      i = ((Math.round(this.debugAt / spacing) % this.track.count) + this.track.count) % this.track.count;
      lat = 0;
    }
    this.car.reset(this.track.px[i] + this.track.leftX(i) * lat, this.track.pz[i] + this.track.leftZ(i) * lat, raceHeading(this.track, i, this.taReversed));
    this.kerbRide.reset();
    this.carIndex = i;
    this.carY = this.track.py[i];
    this.timer.reset();
    this.rig.cut();
  }

  private resetCar(manual: boolean): void {
    // com o índice atual: no cruzamento fica no seu nível (ponte ou túnel)
    this.track.query(this.car.x, this.car.z, this.carIndex, this.q, this.carY);
    const i = this.q.index;
    // a meio da meia-volta (inversão na manga) fica virado para onde vinha: repor não dá a volta ao carro
    const rev = this.race?.turning ? !this.race.reversed : this.reversed;
    this.car.reset(this.track.px[i], this.track.pz[i], raceHeading(this.track, i, rev));
    this.kerbRide.reset();
    this.carIndex = i;
    this.carY = this.track.py[i];
    if (manual) {
      this.timer.invalidate();
      this.hud.toast('Carro reposto — volta anulada');
    }
  }

  /** a pista mudou (ou o jogo começou): avisa os efeitos que dependem dela */
  private onTrackChanged(): void {
    const disc = this.track.disc;
    this.kerbRide = new KerbRide(disc.id === 'kart' ? KART_KERB_RIDE : RC_KERB_RIDE);
    this.skidMarks.feel = disc.feel;
    this.skidMarks.fx = disc.fx;
    this.dust.scale = disc.fx.dustSize;
    // detritos à escala do pneu (kart = 1; o RC é ~1/3)
    this.debris.scale = disc.id === 'kart' ? 1 : 0.33;
    this.reflections.setScale({ height: disc.fx.reflectionHeight, near: disc.fx.reflectionNear, far: disc.fx.reflectionFar, maxLead: disc.fx.reflectionMaxLead });
    audio.scale = disc.audio;
    this.sound = createSoundModel(disc.audio);
    this.cockpitSound.reset();
    this.debris.clear();
    this.groundDamage.setTrack(this.track);
    this.ghostKeys.clear();
    this.shadows.onTrackScene(this.trackScene, this.track);
    this.puddles.setTrack(this.track);
    this.post.setTrack(this.track);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
    this.dust.setViewportHeight(h * Math.min(window.devicePixelRatio, 2));
    this.debris.setViewportHeight(h * Math.min(window.devicePixelRatio, 2));
    this.post.setSize(w, h);
  }

  private readonly frame = (now: number) => {
    requestAnimationFrame(this.frame);
    // o carimbo do rAF pode ser anterior ao performance.now() de start(): nunca negativo
    // (ao vivo contra um amigo aguenta frames mais lentos sem o relógio da corrida se atrasar em relação ao do outro)
    const dt = Math.max(0, Math.min(this.runSpec?.live ? 0.25 : 0.1, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    if (this.suspended) return;

    if (!this.paused) {
      this.keys.read(this.input);
      if (this.debugInput) Object.assign(this.input, this.debugInput);
      this.accumulator += dt;
      // pára a meio se a tentativa da competição acabar (o jogo fica em pausa)
      while (!this.paused && this.accumulator >= PHYSICS_DT) {
        this.accumulator -= PHYSICS_DT;
        this.physicsStep();
      }
      this.emitDust(dt);
    }
    this.dust.update(dt);
    this.debris.update(this.paused ? 0 : dt);
    this.adaptReflections(dt);
    this.render(dt);
  };

  /** em GPUs fracas (frames lentos durante ~3 s) baixa a qualidade dos reflexos: alta → baixa → desligados */
  private adaptReflections(dt: number): void {
    const q = this.reflections.currentQuality;
    if (this.reflectionsForced || q === 'off') return;
    this.slowTime = dt > SLOW_FRAME ? this.slowTime + dt : Math.max(0, this.slowTime - dt);
    if (this.slowTime < 3) return;
    this.slowTime = 0;
    const next = q === 'high' ? 'low' : 'off';
    this.reflections.setQuality(next);
    this.applyReflections();
    console.info(`Reflexos: qualidade ${q} → ${next} (frames lentos)`);
  }

  /**
   * aplica o mapa de reflexos atual (ou nenhum: scene.environment) ao carro do jogador;
   * os fantasmas estão noutros sítios da pista e ficam sempre com o ambiente global
   */
  private applyReflections(): void {
    this.envIntensity = probeIntensity(this.scene);
    this.carMesh.setEnvMap(this.reflections.texture, this.envIntensity);
  }
  /** intensidade aplicada à sonda (segue scene.environmentIntensity; ver light/probe.ts) */
  private envIntensity = -1;
  /** ?matdebug: os materiais novos (veículos, pista) trocam-se de 32 em 32 frames */
  private matDebugFrame = 0;

  private readonly events: LapEvent[] = [];
  /** som: modelo do carro, contacto com a barreira e maior impacto desde o último frame */
  private sound: CarSoundModel = new SoundModel();
  private readonly contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  private frameImpact = 0;
  private touching = false;
  /** salto visual depois de um toque na barreira (só gráfico, a física é plana) */
  private hopY = 0;
  private hopV = 0;
  /** atitude do chassis nos corretores (physics/kerbRide.ts) */
  private kerbRide = new KerbRide(RC_KERB_RIDE);

  private updateHop(dt: number): void {
    if (this.hopV === 0 && this.hopY === 0) return;
    this.hopY += this.hopV * dt;
    this.hopV -= 9.81 * dt;
    if (this.hopY <= 0) {
      this.hopY = 0;
      this.hopV = 0;
    }
  }

  /**
   * Assenta uma malha de carro no chão (depois de `CarMesh.update`): altura do
   * piso e inclinação da rampa no sentido em que o carro aponta. Numa pista
   * plana fica como antes (y = 0, sem inclinação).
   */
  private placeOnGround(mesh: VehicleMesh, y: number, distance: number, yaw: number): void {
    mesh.root.position.y = y;
    const g = this.track.hasElevation ? this.track.gradeAtDistance(distance) : 0;
    const i = this.gq.index;
    // declive ao longo da frente do carro (a pista não tem inclinação lateral)
    const along = Math.cos(yaw) * this.track.tx[i] - Math.sin(yaw) * this.track.tz[i];
    mesh.root.rotation.z = g === 0 ? 0 : Math.atan(g * along);
  }

  /** consulta à pista para um fantasma, a seguir o seu índice (no cruzamento fica no seu nível) */
  private ghostGround(x: number, z: number, hint: { index: number }): TrackQuery {
    // sem índice ainda (início da volta, junto à meta): pelo plano, ao nível do chão
    this.track.query(x, z, hint.index, this.gq, hint.index < 0 ? 0 : undefined);
    hint.index = this.gq.index;
    return this.gq;
  }

  private physicsStep(): void {
    const car = this.car;
    const surface = this.surfaces.update(car, this.carIndex, this.kerbRide.gripScale);
    const input = Object.assign(this.stepInput, this.input);
    // competição: carro preso na contagem e sem comandos depois da meta
    this.race?.applyInput(input);
    if (this.inputHold && this.race) input.throttle = input.brake = input.steer = 0;
    car.step(PHYSICS_DT, input, surface);
    // rampas: componente do peso ao longo do declive (nada numa pista plana); na contagem
    // da partida o piloto segura o carro (numa grelha em encosta não desce sozinho)
    if (this.race?.phase !== 'countdown') applySlope(car, this.track, this.carIndex, PHYSICS_DT);
    // corretores: pequeno salto do chassis, choque na aresta e roda descarregada
    this.kerbRide.step(PHYSICS_DT, car, this.surfaces.heights);
    const impact = collideWithBarriers(car, this.track, this.carIndex, this.contact);
    if (impact > this.frameImpact) this.frameImpact = impact;
    if ((this.contact.contacts ?? 0) > 0) this.touching = true;
    // pequeno salto visual nos toques (proporcional à força do impacto)
    const feel = this.track.disc.feel;
    if (impact > feel.hopFrom) this.hopV = Math.max(this.hopV, Math.min(feel.hopMax, (impact - feel.hopFrom) * feel.hopGain));

    this.track.query(car.x, car.z, this.carIndex, this.q);
    // se o carro se afastou demasiado (ex.: atravessou a barreira), repõe
    if (Math.abs(this.q.lateral) > this.track.barrierHalf + feel.resetBeyond) this.resetCar(false);
    this.carIndex = this.q.index;
    if (this.track.hasElevation) this.carY = this.track.heightAtDistance(this.q.distance);
    if (this.race) {
      this.raceStep(this.race);
      return;
    }
    this.events.length = 0;
    this.timer.update(PHYSICS_DT, this.carIndex, this.events);
    // tratado já, para o fantasma da volta seguinte começar no instante certo
    for (const e of this.events) this.onLapEvent(e);
    if (this.timer.running) this.recorder.sample(this.timer.lapTime, car.x, car.z, car.yaw, car.steer);
  }

  /** competição: cronometragem da tentativa e gravação do fantasma desde o verde */
  private raceStep(race: RaceSession): void {
    this.raceEvents.length = 0;
    const count = race.countdownNumber;
    race.update(PHYSICS_DT, this.carIndex, this.raceEvents);
    if (race.countdownNumber && race.countdownNumber !== count) audio.cue('count');
    for (const e of this.raceEvents) this.onRaceEvent(race, e);
    // até à meta (no passo da meta já não): o fantasma acaba no tempo total
    if (race.phase === 'racing') this.raceRecorder.sample(race.time, this.car.x, this.car.z, this.car.yaw, this.car.steer);
    // corrida ao vivo: a minha posição e distância de corrida para o outro browser
    const live = this.runSpec?.live;
    if (live && race.phase === 'racing') {
      const dist = raceDistance(this.track.length, race.lapsDone, race.legStarted, progressDistance(this.track.length, this.q, race.reversed));
      const out = live.race.local(race.time, this.car.x, this.car.z, this.car.yaw, this.car.steer, dist, race.lapTimes);
      if (out) live.send(out);
    }
  }

  private onRaceEvent(race: RaceSession, e: RaceEvent): void {
    const spec = this.runSpec!;
    switch (e.type) {
      case 'go':
        this.raceRecorder.start();
        audio.cue('go');
        break;
      case 'start':
        break;
      case 'flip':
        audio.cue('flip');
        this.hud.toast(`Volta ${race.lapsDone}/${race.laps}: ${formatTime(race.lapTimes.at(-1)!)} · inverte o sentido!`, 2600);
        break;
      case 'turned':
        this.hud.toast(race.lapsDone === race.laps - 1 ? 'Sentido invertido · última volta!' : 'Sentido invertido — continua!');
        break;
      case 'invalid':
        audio.cue('invalid');
        this.hud.toast('Volta não conta');
        break;
      case 'lap': {
        if (e.best) this.raceLaps.forEach((l) => (l.best = false));
        this.raceLaps.push({ lap: e.lap, time: e.time, sectors: [], valid: true, best: e.best && race.laps > 1 });
        // a última volta tem o som da meta; a da inversão, o aviso de inverter
        if (e.lap < race.laps && e.lap !== race.flipAt) audio.cue(e.best && e.lap > 1 ? 'best' : 'lap');
        this.hud.setLaps(this.raceLaps);
        this.hud.setLast(e.time);
        this.hud.setBest(race.bestLap);
        if (e.lap < race.laps && e.lap !== race.flipAt) {
          const last = e.lap === race.laps - 1 ? ' · última volta!' : '';
          this.hud.toast(`Volta ${e.lap}/${race.laps}: ${formatTime(e.time)}${last}`);
        }
        break;
      }
      case 'finish': {
        const total = e.result.time ?? race.time;
        this.raceGhost = this.raceRecorder.finish(courseId(this.track.def.id, race.startReversed, race.flipAt > 0), spec.player.name, spec.player.color, total, [...e.result.laps], spec.player.livery);
        this.hud.toast(`Meta! Tempo total ${formatTime(total)}`, 2600);
        audio.cue('finish');
        break;
      }
      case 'done':
        this.deliverRun(e.result);
        break;
    }
  }

  private onLapEvent(e: LapEvent): void {
    if (e.type === 'start') {
      audio.cue('start');
      this.recorder.start();
      this.hud.toast('Cronómetro a contar!');
      return;
    }
    if (e.type === 'sector') return;
    const isBest = e.valid && (this.best == null || e.time < this.best.time);
    const lapNo = this.laps.length + 1;
    this.laps.forEach((l) => isBest && (l.best = false));
    this.laps.push({ lap: lapNo, time: e.time, sectors: e.sectors, valid: e.valid, best: isBest });
    this.hud.setLaps(this.laps);
    this.hud.setLast(e.time);
    audio.cue(!e.valid ? 'invalid' : isBest ? 'best' : 'lap');
    if (!e.valid) {
      this.hud.toast(`Volta ${lapNo} anulada`);
    } else if (isBest) {
      const prev = this.best?.time;
      this.best = this.recorder.finish(courseId(this.track.def.id, this.taReversed), this.settings.name, this.settings.color, e.time, e.sectors);
      saveGhost(this.best);
      this.applyBest();
      this.hud.toast(prev ? `Melhor volta! ${formatTime(e.time)} (−${(prev - e.time).toFixed(3)})` : `Melhor volta! ${formatTime(e.time)}`, 2600);
    } else {
      this.hud.toast(`Volta ${lapNo}: ${formatTime(e.time)}`);
    }
    this.recorder.start();
  }

  /** fantasmas dos outros karts no contra-relógio, com uma etiqueta "kart · piloto" por cima */
  /**
   * Compila em segundo plano os materiais de veículos escondidos (fantasmas até ao verde ou
   * até passarem na meta). O three só compila um material quando o objeto aparece; com os
   * shaders dos pavilhões isso parava o jogo uns segundos nesse momento. Faz-se uns frames
   * depois de os criar: logo ao carregar a pista a luz ainda não está no estado final (os
   * programas compilados aí não serviam).
   */
  private warmHidden(roots: THREE.Object3D[]): void {
    // já (se o fantasma aparecer muito cedo) e outra vez daqui a uns frames, com a luz no
    // estado final; o que já estiver compilado não se repete
    this.compileHidden(roots);
    this.warmQueue.push(...roots);
    this.warmIn = 10;
  }

  private compileHidden(roots: THREE.Object3D[]): void {
    const hidden = roots.filter((r) => !r.visible && r.parent);
    if (!hidden.length) return;
    for (const r of hidden) r.visible = true;
    // a lista de programas faz-se já aqui (síncrono); só a compilação fica em segundo plano
    this.renderer.compileAsync(this.scene, this.rig.camera).catch(() => undefined);
    for (const r of hidden) r.visible = false;
  }

  private warmQueue: THREE.Object3D[] = [];
  private warmIn = 0;

  /** no ciclo de desenho: passa a fila à compilação em segundo plano quando chega a vez */
  private flushWarm(): void {
    if (!this.warmQueue.length || --this.warmIn > 0) return;
    const roots = this.warmQueue;
    this.warmQueue = [];
    this.compileHidden(roots);
  }

  private renderKartGhosts(): void {
    this.flushWarm();
    if (!this.kartGhosts.length) return;
    const tag = `kart:${this.kartGhostsKey}`;
    if (!this.race && this.hud.labelsTag !== tag) {
      this.hud.setGhostLabels(this.kartGhosts.map((g) => ({ name: `${KART_KIND_LABELS[g.kind]} · ${g.lap.carName}`, color: g.lap.color })), tag);
    }
    const cam = this.rig.camera;
    this.kartGhosts.forEach((g, i) => {
      const pose = !this.race && this.showGhost && this.timer.running ? ghostPoseAt(g.lap, this.timer.lapTime, this.ghostPose) : null;
      g.mesh.setVisible(pose != null);
      if (!pose) {
        if (!this.race) this.hud.placeGhostLabel(i, null);
        return;
      }
      this.dots.push({ x: pose.x, z: pose.z, color: g.lap.color });
      g.mesh.update(pose.x, pose.z, pose.yaw, pose.steer, null);
      let gy = 0;
      if (this.track.hasElevation) {
        const gq = this.ghostGround(pose.x, pose.z, g.hint);
        gy = this.track.heightAtDistance(gq.distance);
        this.placeOnGround(g.mesh, gy, gq.distance, pose.yaw);
      }
      const p = this.labelPos.set(pose.x, gy + 0.42, pose.z);
      const far = p.distanceToSquared(cam.position) > 45 * 45;
      p.project(cam);
      if (far || p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return this.hud.placeGhostLabel(i, null);
      this.hud.placeGhostLabel(i, ((p.x + 1) / 2) * window.innerWidth, ((1 - p.y) / 2) * window.innerHeight);
    });
  }

  private emitDust(dt: number): void {
    const car = this.car;
    // cada roda levanta o pó do piso que tem por baixo (nada na alcatifa)
    if (this.surfaces.blended.dust <= 0) return;
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    const feel = this.track.disc.feel;
    this.dustAcc += dt * feel.dustRate;
    const n = Math.floor(this.dustAcc);
    this.dustAcc -= n;
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        const s = this.surfaces.wheels[i];
        const intensity = (Math.max(0, w.slip - feel.dustSlipFrom) * feel.dustSlipGain + car.speed * feel.dustSpeedGain) * s.dust;
        if (intensity <= 0 || Math.random() > intensity * 0.5) continue;
        const lx = car.wheelX[i];
        const ly = car.wheelY[i];
        const x = car.x + lx * cos - ly * sin;
        const z = car.z - lx * sin - ly * cos;
        this.dust.emit(x, this.carY + 0.02, z, car.vx, car.vz, Math.min(1, intensity), s);
      }
    }
  }

  private render(dt: number): void {
    this.frameDt = dt;
    const car = this.car;
    this.carMesh.follow?.(car, { track: this.track, index: this.carIndex, wheelSurfaces: this.surfaces.wheels });
    this.carMesh.setOnboard?.(this.rig.mode === 'onboard' && !this.debugView);
    this.carMesh.update(car.x, car.z, car.yaw, car.steer, car.wheels.map((w) => w.spin), car.bodyPitch, car.bodyRoll, car.bodyHeave);
    this.updateHop(dt);
    const kr = this.kerbRide;
    if (this.track.hasElevation) {
      this.track.query(car.x, car.z, this.carIndex, this.gq);
      this.placeOnGround(this.carMesh, this.carY + this.hopY + kr.heave, this.gq.distance, car.yaw);
    } else {
      this.carMesh.root.position.y = this.hopY + kr.heave;
      this.carMesh.root.rotation.z = 0;
    }
    // inclinação nos corretores: à volta dos eixos do próprio carro (picar antes de rolar, depois o rumo)
    const root = this.carMesh.root;
    root.rotation.order = 'YXZ';
    root.rotation.x = kr.roll;
    root.rotation.z += kr.pitch;

    this.dots.length = 0;
    if (this.ghostMesh && this.best) {
      const pose = !this.race && this.showGhost && this.timer.running ? ghostPoseAt(this.best, this.timer.lapTime, this.ghostPose) : null;
      this.ghostMesh.setVisible(pose != null);
      if (pose) {
        this.dots.push({ x: pose.x, z: pose.z, color: this.best.color });
        this.ghostMesh.update(pose.x, pose.z, pose.yaw, pose.steer, null);
        if (this.track.hasElevation) {
          const gq = this.ghostGround(pose.x, pose.z, this.ghostHint);
          this.placeOnGround(this.ghostMesh, this.track.heightAtDistance(gq.distance), gq.distance, pose.yaw);
        }
      }
    }

    this.renderKartGhosts();

    this.skidMarks.update(car, this.surfaces.wheels, this.carY);
    this.updateGroundDamage(dt);

    this.rig.head = this.carMesh.head ?? null;
    this.rig.eyeSource = this.carMesh.eyeWorld ? this.carMesh : null;
    const signals = driverSignals(this.carMesh);
    this.rig.signals = signals;
    this.rig.update(dt, car, this.carY, this.carIndex);
    const onboard = this.rig.mode === 'onboard' && !this.debugView;
    if (this.debugView) {
      const [x, y, z, lx, ly, lz] = this.debugView;
      this.rig.camera.position.set(car.x + x, this.carY + y, car.z + z);
      this.rig.camera.lookAt(car.x + lx, this.carY + ly, car.z + lz);
    }
    this.skySystem.update(dt, this.rig.camera);
    // pavilhão parcial: a luz ambiente passa do céu à sala conforme a câmara entra (~0,4 s)
    const hall = this.track.def.venue?.hall;
    if (hall) {
      const want = hallInside(hall, this.rig.camera.position.x, this.rig.camera.position.z, 4);
      this.hallMix = this.hallMix < 0 ? want : this.hallMix + (want - this.hallMix) * (1 - Math.exp(-dt / 0.4));
      this.light.setIndoorMix(this.hallMix);
    }
    updateWind(dt);
    updateCrowd(dt, car.x, this.carY, car.z, car.speed);
    this.light.update();
    // câmara de bordo: o mapa de sombras do carro aperta-se à volta do cockpit (braços nas luvas e no painel)
    const fwdX = Math.cos(car.yaw);
    const fwdZ = -Math.sin(car.yaw);
    const cockpit = onboard ? this.cockpitPoint.set(car.x + fwdX * 0.15, this.carY + 0.45, car.z + fwdZ * 0.15) : null;
    this.shadows.update(this.rig.camera, this.shadowFocus.set(car.x, this.carY, car.z), cockpit);
    this.emitDebris(dt);
    // poças: o carro e as rodas (ondas e salpicos)
    const pc = this.puddleCar;
    pc.x = car.x;
    pc.z = car.z;
    pc.y = this.carY;
    pc.vx = car.vx;
    pc.vz = car.vz;
    pc.speed = car.speed;
    {
      const cos = Math.cos(car.yaw);
      const sin = Math.sin(car.yaw);
      for (let i = 0; i < 4; i++) {
        const lx = car.wheelX[i];
        const ly = car.wheelY[i];
        pc.wheels[i * 2] = car.x + lx * cos - ly * sin;
        pc.wheels[i * 2 + 1] = car.z - lx * sin - ly * cos;
      }
    }
    this.puddles.update(dt, pc);

    // som do carro (só com o jogo a correr), atenuado com a distância da câmara
    const st = this.sound.update(dt, car, this.surfaces.wheels, this.touching);
    const camDist = this.rig.camera.position.distanceTo(this.shadowFocus);
    audio.update(dt, st, camDist, !this.paused);
    if (signals && this.track.disc.audio.voice === 'twoStroke') {
      // som de bordo: os mesmos sinais da física que animam o piloto e a câmara
      const ws = this.surfaces.wheels;
      let off = 0;
      for (let i = 0; i < 4; i++) if (ws[i] && (ws[i].id === 'grass' || ws[i].id === 'looseDirt' || ws[i].id === 'clay')) off += 0.25;
      audio.cockpit(
        this.cockpitSound.update(dt, {
          onboard,
          speed: car.speed,
          rpm: signals.rpm,
          throttle: car.throttle,
          impact: signals.impact,
          surfaceRough: signals.surfaceRough,
          vibration: signals.vibration,
          frontSlip: signals.frontSlip,
          rearSlip: signals.rearSlip,
          steeringTorque: signals.steeringTorque,
          offTrack: off,
        }),
      );
    }
    if (this.frameImpact > 0 && !this.paused) audio.impact(impactGain(this.frameImpact, this.track.disc.audio));
    this.frameImpact = 0;
    this.touching = false;

    // HUD
    this.hud.setSpeed(car.speed);
    this.hud.setVehicleGauges(car, this.logStats);
    this.hud.setSurface(this.surfaces.dominant().name);
    if (this.race) {
      this.renderRace(this.race);
    } else {
      this.hud.setCurrent(this.timer.lapTime, this.timer.running, this.timer.valid);
      this.hud.setLap(this.timer.running ? this.timer.lap + 1 : 0);
      this.hud.setSectors(this.timer.sectorTimes, this.best?.sectors ?? null);
      let delta: number | null = null;
      if (this.deltaRef && this.timer.running && this.timer.valid) {
        this.track.query(car.x, car.z, this.carIndex, this.q);
        const ref = this.deltaRef.timeAt(progressDistance(this.track.length, this.q, this.taReversed));
        if (ref != null && this.timer.lapTime > 0.5) delta = this.timer.lapTime - ref;
      }
      this.hud.setDelta(delta);
    }
    this.dots.push({ x: car.x, z: car.z, color: this.race ? this.runSpec!.player.color : this.settings.color, me: true });
    this.minimap.draw(this.dots);
    const ti = this.carIndex;
    const along = (Math.cos(car.yaw) * this.track.tx[ti] - Math.sin(car.yaw) * this.track.tz[ti]) * directionSign(this.reversed);
    if (this.race?.turning && this.race.phase === 'racing') {
      // inversão a meio da manga: dar meia-volta e passar a meta no sentido novo
      this.hud.setWrongWay(true, along > 0.4 ? '→ PASSA A META' : '↺ INVERTE — DÁ MEIA-VOLTA', 'flip');
    } else {
      this.hud.setWrongWay(!this.paused && along < -0.4 && car.speed > 1.5);
    }

    // nível de detalhe das árvores digitalizadas, pela distância à câmara
    updateEnvironmentLod(this.rig.camera, this.track.disc.fx.vegetationLod);
    // luz fotorrealista: ?tune nos materiais, a sonda acompanha a intensidade do ambiente, ?matdebug
    updateMaterialTuning();
    if (this.reflections.texture && probeIntensity(this.scene) !== this.envIntensity) this.applyReflections();
    if (materialDebugMode && (this.matDebugFrame++ & 31) === 0) applyMaterialDebug(this.scene);
    this.renderer.info.reset();
    // ?stats: espera pela GPU antes/depois de cada passagem para medir o tempo real (ms)
    const t0 = this.gpuSync();
    this.post.render(this.postFrame(dt));
    const mainCalls = this.renderer.info.render.calls;
    const t1 = this.gpuSync();
    // reflexos depois do render principal: reaproveitam o mapa de sombras deste frame
    if (this.reflections.update(car.x, car.z, car.vx, car.vz, dt)) this.applyReflections();
    if (this.logStats) {
      const t2 = this.gpuSync();
      this.msMain += t1 - t0;
      this.msRefl += t2 - t1;
    }
    // ?stats: chamadas de desenho e triângulos (inclui sombras e reflexos), a cada 120 frames
    if (this.logStats && ++this.statsFrame % 120 === 0) {
      const info = this.renderer.info;
      const ms = { mainMs: +(this.msMain / 120).toFixed(2), reflectionsMs: +(this.msRefl / 120).toFixed(2) };
      this.msMain = this.msRefl = 0;
      console.log('STATS', JSON.stringify({ ...info.render, main: mainCalls, ...ms }), JSON.stringify(info.memory));
      console.log('REFLEXOS', JSON.stringify(this.reflections.stats));
    }
  }

  /** competição: fantasmas dos adversários, etiquetas, contagem e HUD da tentativa */
  private renderRace(race: RaceSession): void {
    const car = this.car;
    const cam = this.rig.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const live = this.showGhost && race.phase !== 'countdown';
    const wall = performance.now();
    this.raceGhosts.forEach((g, i) => {
      // no mapa os adversários aparecem sempre, mesmo com os fantasmas escondidos (G)
      const onMap =
        race.phase === 'countdown'
          ? null
          : g.live
            ? g.live.rivalPose(g.live.clock(race.time, wall), this.frameDt, this.ghostPose)
            : ghostPoseAt(g.lap, race.time, this.ghostPose);
      if (onMap) this.dots.push({ x: onMap.x, z: onMap.z, color: g.lap.color });
      const pose = live && g.onTrack ? onMap : null;
      g.mesh.setVisible(pose != null);
      if (!pose) return this.hud.placeGhostLabel(i, null);
      g.mesh.update(pose.x, pose.z, pose.yaw, pose.steer, null);
      let gy = 0;
      if (this.track.hasElevation) {
        const gq = this.ghostGround(pose.x, pose.z, g.hint);
        gy = this.track.heightAtDistance(gq.distance);
        this.placeOnGround(g.mesh, gy, gq.distance, pose.yaw);
      }
      // etiqueta com o nome, projetada para o ecrã por cima do carro
      const p = this.labelPos.set(pose.x, gy + 0.42, pose.z);
      const far = p.distanceToSquared(cam.position) > 45 * 45;
      p.project(cam);
      if (far || p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return this.hud.placeGhostLabel(i, null);
      this.hud.placeGhostLabel(i, ((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h);
    });

    if (race.phase === 'countdown') this.hud.setCountdown(String(race.countdownNumber), 'count');
    else if (race.showGo) this.hud.setCountdown('JÁ!', 'go');
    else if (race.phase === 'finished' && race.result?.time != null) this.hud.setCountdown(formatTime(race.result.time), 'finish', 'Tempo total');
    else this.hud.setCountdown(null);

    this.hud.setRaceTime(race.raceTime, race.lapTime, race.phase === 'racing');
    // painel do kart: diferença para a melhor volta da tentativa, em cada sector (o ecrã mostra a diferença para o fantasma)
    this.hud.dash.delta = race.splitDelta;
    this.hud.setLapOf(race.currentLap, race.laps);
    this.hud.setSectors(race.phase === 'racing' ? race.sectorTimes : [], null);

    // diferença para cada fantasma, pela distância de corrida (− = à frente)
    this.track.query(car.x, car.z, this.carIndex, this.q);
    const myDist = raceDistance(this.track.length, race.lapsDone, race.legStarted, progressDistance(this.track.length, this.q, race.reversed));
    const myTime = race.result?.time ?? null;
    const gapTo = (g: { ref: Pick<RaceDeltaRef, 'timeAt'>; lap: GhostLap; live?: LiveRace }): number | null => {
      if (g.live) return g.live.gap(myDist, myTime, race.time);
      if (myTime != null) return myTime - g.lap.time;
      if (race.phase !== 'racing' || race.time <= 0.5) return null;
      const at = g.ref.timeAt(myDist);
      return at == null ? null : race.time - at;
    };
    const ref = this.gapRef;

    // torre de tempos: posição na manga pela distância de corrida no mesmo instante
    // (quem já acabou fica à frente de quem ainda corre, por tempo total)
    const spec = this.runSpec!;
    // tempo total projetado: o real no fim; senão pelo fantasma mais rápido; senão pelo ritmo (depois de 15 % da manga)
    const total = this.track.length * race.laps;
    let projected: number | null = myTime;
    if (projected == null && race.phase === 'racing') {
      const g = ref ? gapTo({ ref: ref.ref, lap: ref.ghost }) : null;
      if (ref && g != null) projected = ref.ghost.time + g;
      else if (myDist > total * 0.15 && race.time > 1) projected = (race.time * total) / myDist;
    }
    const lastLap = race.currentLap === race.laps && race.phase === 'racing';
    // tabela provisória: 4 vezes por segundo chega (o DOM só muda quando a tabela muda)
    let heatPos: number | null = null;
    let heatOf = 0;
    if (spec.provisional) {
      const now = performance.now();
      if (now - this.provisionalAt > 250 || race.phase === 'finished') {
        this.provisionalAt = now;
        this.provisional = spec.provisional(projected);
        this.hud.setStandings(this.provisional.rows);
      }
      heatPos = this.provisional?.heatPosition ?? null;
      heatOf = this.provisional?.heatOf ?? 0;
    } else this.hud.setStandings(null);

    if (this.raceGhosts.length === 0) {
      this.hud.setTower(null);
      this.hud.setGap(null, '');
      // sem fantasmas: o lugar na manga entre quem já a correu, pelo tempo projetado
      this.hud.setCorner(heatPos, heatOf, race.currentLap, race.laps, lastLap);
      return;
    }
    const entries = [
      { row: { name: spec.player.name, color: spec.player.color, me: true, gap: null, done: myTime != null } as TowerRow, time: myTime, dist: myDist },
      ...this.raceGhosts.map((g) => {
        if (g.live) {
          // ao vivo: acabou quando chegou o resultado; desistiu = fica atrás de toda a gente
          const res = g.live.rival.result;
          const time = res?.time ?? null;
          return {
            row: { name: g.lap.carName, color: g.lap.color, me: false, gap: res && res.time == null ? null : gapTo(g), done: time != null } as TowerRow,
            time,
            dist: res && res.time == null ? -Infinity : g.live.rivalDistance,
          };
        }
        const done = race.time >= g.lap.time;
        return {
          row: { name: g.lap.carName, color: g.lap.color, me: false, gap: gapTo(g), done } as TowerRow,
          time: done ? g.lap.time : null,
          dist: g.ref.distanceAt(race.time),
        };
      }),
    ];
    entries.sort((a, b) => (a.time != null && b.time != null ? a.time - b.time : a.time != null ? -1 : b.time != null ? 1 : b.dist - a.dist));
    this.hud.setTower(entries.map((e) => e.row));
    const livePos = entries.findIndex((e) => e.row.me) + 1;
    // diferença no cronómetro: para o adversário logo à frente; em 1.º, para o que vem logo atrás
    const rival = entries[livePos >= 2 ? livePos - 2 : livePos];
    this.hud.setGap(rival ? rival.row.gap : null, rival?.row.name ?? '');
    this.hud.setCorner(livePos, entries.length, race.currentLap, race.laps, lastLap);
  }

  private readonly frameInfo = {
    dt: 0,
    track: null as unknown as Track,
    car: { x: 0, y: 0, z: 0, vx: 0, vz: 0, speed: 0 },
    onboard: false,
    adapt: false,
    exhaust: { x: 0, y: 0, z: 0, dx: 0, dy: 1, dz: 0, strength: 0 },
  };

  /** estado do frame para os efeitos de ecrã */
  private postFrame(dt: number) {
    const f = this.frameInfo;
    f.dt = dt;
    f.track = this.track;
    const c = this.car;
    f.car.x = c.x;
    f.car.y = this.carY;
    f.car.z = c.z;
    f.car.vx = c.vx;
    f.car.vz = c.vz;
    f.car.speed = c.speed;
    f.onboard = this.rig.mode === 'onboard' && !this.debugView;
    f.adapt = this.track.disc.fx.eyeAdaptation;
    // escape quente (kart): saída da ponteira e pluma para trás e para cima, pela carga
    const ex = this.track.disc.fx.exhaust;
    const e = f.exhaust;
    e.strength = 0;
    if (ex && !this.paused) {
      const cos = Math.cos(c.yaw);
      const sin = Math.sin(c.yaw);
      e.x = c.x + ex[0] * cos + ex[2] * sin;
      e.y = this.carY + ex[1];
      e.z = c.z - ex[0] * sin + ex[2] * cos;
      const rise = 0.6 / (1 + c.speed * 0.25);
      const n = Math.hypot(1, rise);
      e.dx = -cos / n;
      e.dy = rise / n;
      e.dz = sin / n;
      const rpm = (c as Vehicle & { rpm?: number }).rpm ?? 0;
      e.strength = Math.min(1, 0.45 + 0.55 * c.throttle * Math.min(1, rpm / 12000));
    }
    return f;
  }

  /** estragos dos pneus no chão: as quatro rodas do jogador (contacto, carga, deslize e piso) */
  private updateGroundDamage(dt: number): void {
    const car = this.car;
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    const staticLoad = (car.body.mass * 9.81) / 4;
    const feel = this.track.disc.feel;
    const fx = this.track.disc.fx;
    for (let i = 0; i < 4; i++) {
      const w = this.damageWheels[i];
      const lx = car.wheelX[i];
      const ly = car.wheelY[i];
      w.x = car.x + lx * cos - ly * sin;
      w.z = car.z - lx * sin - ly * cos;
      w.y = this.carY;
      w.load = car.wheels[i].load;
      w.contact = w.load > 0;
      w.loadNorm = w.load / staticLoad;
      w.vx = car.vx;
      w.vz = car.vz;
      w.yaw = car.yaw;
      w.slip = car.wheels[i].slip;
      w.width = i < 2 ? fx.skidWidthFront : feel.skidWidth;
      w.surface = this.surfaces.wheels[i];
    }
    this.groundDamage.update(this.paused ? 0 : dt, this.damageWheels, this.renderer);
  }

  /**
   * Detritos dos pneus: as quatro rodas do jogador (deslize, carga e piso de cada
   * uma, mais o que os estragos dizem que arrancaram do chão) e as dos fantasmas à
   * vista (sem física: pela velocidade e pelo piso por baixo; também calcam a relva
   * nos estragos do chão). O pó acumulado no cockpit vai para a malha do kart, se a
   * souber usar.
   */
  private emitDebris(dt: number): void {
    if (this.paused) return;
    const car = this.car;
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    for (let i = 0; i < 4; i++) {
      const w = this.debrisWheels[i];
      const lx = car.wheelX[i];
      const ly = car.wheelY[i];
      w.x = car.x + lx * cos - ly * sin;
      w.z = car.z - lx * sin - ly * cos;
      w.y = this.carY;
      w.slip = car.wheels[i].load > 0 ? car.wheels[i].slip : 0;
      w.surface = this.surfaces.wheels[i];
      const dw = this.damageWheels[i];
      w.load = dw.loadNorm;
      w.width = dw.width;
      w.grass = this.groundDamage.ejecta[i].grass;
      w.soil = this.groundDamage.ejecta[i].soil;
    }
    this.debris.emit(dt, this.debrisWheels, car.vx, car.vz, car.yaw, true);
    (this.carMesh as VehicleMesh & { setDirt?(v: number): void }).setDirt?.(this.debris.dirt);
    // fantasmas (competição e contra-relógio) que andem por fora levantam relva/terra também
    const ghosts: { mesh: VehicleMesh; hint: { index: number } }[] = this.raceGhosts.map((g) => ({ mesh: g.mesh, hint: g.hint }));
    if (this.ghostMesh) ghosts.push({ mesh: this.ghostMesh, hint: this.ghostHint });
    for (const g of ghosts) {
      const root = g.mesh.root;
      const last = this.ghostLast.get(g.mesh);
      const x = root.position.x;
      const z = root.position.z;
      this.ghostLast.set(g.mesh, { x, z });
      if (!root.visible || !last || dt <= 0) continue;
      let gk = this.ghostKeys.get(g.mesh);
      if (gk === undefined) this.ghostKeys.set(g.mesh, (gk = 100 + this.ghostKeys.size * 4));
      const vx = (x - last.x) / dt;
      const vz = (z - last.z) / dt;
      if (Math.hypot(vx, vz) > 60) continue; // salto (volta nova)
      const yaw = root.rotation.y;
      const gc = Math.cos(yaw);
      const gs = Math.sin(yaw);
      for (let i = 0; i < 4; i++) {
        const w = this.debrisWheels[i];
        const lx = car.wheelX[i];
        const ly = car.wheelY[i];
        w.x = x + lx * gc - ly * gs;
        w.z = z - lx * gs - ly * gc;
        w.y = root.position.y;
        w.slip = 0;
        w.surface = this.track.surfaceAtPoint(w.x, w.z, g.hint.index);
        w.load = 1;
        w.width = this.damageWheels[i].width;
        w.grass = w.soil = 0;
        // estragos: a passagem do fantasma calca a relva (sem física: carga estática, sem deslize)
        const dw = this.ghostDamage;
        dw.x = w.x;
        dw.z = w.z;
        dw.y = w.y;
        dw.vx = vx;
        dw.vz = vz;
        dw.yaw = yaw;
        dw.width = w.width;
        dw.surface = w.surface;
        this.groundDamage.stampGhost(gk + i, dw, dt);
      }
      this.debris.emit(dt, this.debrisWheels, vx, vz, yaw, false);
    }
  }

  private msMain = 0;
  private msRefl = 0;
  private readonly syncPixel = new Uint8Array(4);

  /** só com ?stats: lê um píxel (obriga a GPU a acabar o trabalho pendente) e devolve o instante */
  private gpuSync(): number {
    if (!this.logStats) return 0;
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.syncPixel);
    return performance.now();
  }
}

/**
 * Liberta as texturas desenhadas em canvas de uma cena antiga (as grandes:
 * chão, piso, faixas). As geometrias e os materiais podem ser partilhados entre
 * cenas (modelos do cenário), por isso ficam para o coletor de lixo.
 */
function disposeCanvasTextures(root: THREE.Object3D): void {
  const seen = new Set<THREE.Texture>();
  root.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
      for (const v of Object.values(m)) {
        if (v instanceof THREE.CanvasTexture && !seen.has(v)) {
          seen.add(v);
          v.dispose();
        }
      }
    }
  });
}
