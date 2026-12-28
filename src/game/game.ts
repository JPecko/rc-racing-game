import * as THREE from 'three';
import { BUGGY_1_10, Car, type CarInput } from '../physics/car';
import { collideWithBarriers } from '../physics/collision';
import { Track, type TrackDef, type TrackQuery } from '../track/track';
import { WheelSurfaceSampler } from '../track/surfaceSampler';
import { buildTrackScene } from '../render/trackMesh';
import { CarMesh } from '../render/carMesh';
import { Dust } from '../render/dust';
import { HAZE_COLOR, SkySystem, SUN_DIR } from '../render/sky';
import { SkidMarks } from '../render/skidMarks';
import { CarReflections, defaultReflectionQuality, excludeClutterFromReflections, hideFromReflections, NO_REFLECTION_LAYER, reflectionQualityFromUrl } from '../render/reflections';
import { CAMERA_LABELS, CameraRig } from '../render/cameraRig';
import { updateEnvironmentLod } from '../render/vegetation';
import { Keyboard } from './input';
import { LapTimer, type LapEvent, formatTime } from './timing';
import { GhostRecorder, ghostPoseAt, loadGhost, saveGhost, clearGhost, type GhostLap, type GhostPose } from './ghost';
import { DeltaRef } from './deltaRef';
import { Hud, type LapRecord } from './hud';
import type { PlayerSettings } from './settings';
import type { GameMode, RunOutcome, RunSpec } from './run';

/** passo fixo da física: determinístico e estável para os pneus */
const PHYSICS_DT = 1 / 360;
/** meia largura da zona com sombras em tempo real, à volta do carro (m) */
const SHADOW_HALF = 11;
/** base ortonormada do espaço da luz (direita, cima), para alinhar a sombra aos texels */
const SUN_RIGHT = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize();
const SUN_UP = new THREE.Vector3().crossVectors(SUN_RIGHT, SUN_DIR).normalize();
/** intensidade do mapa de reflexos dinâmicos nos materiais do carro (≈ scene.environmentIntensity) */
const CAR_ENV_INTENSITY = 0.75;
/** frames mais lentos do que isto (s) contam para baixar a qualidade dos reflexos */
const SLOW_FRAME = 1 / 40;

/** Sessão de contra-relógio com um carro e fantasma da melhor volta. */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly sun: THREE.DirectionalLight;
  private readonly track: Track;
  /** piso debaixo de cada roda (pistas mistas, corretores) */
  private readonly surfaces: WheelSurfaceSampler;
  private readonly car = new Car(BUGGY_1_10);
  private readonly carMesh: CarMesh;
  private ghostMesh: CarMesh | null = null;
  private readonly dust = new Dust();
  private readonly skySystem = new SkySystem();
  private readonly skidMarks = new SkidMarks();
  private readonly shadowCenter = new THREE.Vector3();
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
  private readonly timer: LapTimer;
  private readonly recorder = new GhostRecorder();
  private best: GhostLap | null;
  private deltaRef: DeltaRef | null = null;
  private showGhost = true;
  private paused = true;
  private settings: PlayerSettings;
  private readonly laps: LapRecord[] = [];
  private readonly input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  private readonly q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  private readonly ghostPose: GhostPose = { x: 0, z: 0, yaw: 0, steer: 0 };
  private carIndex = -1;
  private accumulator = 0;
  private lastFrame = performance.now();
  private dustAcc = 0;
  onPause: () => void = () => {};

  constructor(canvas: HTMLCanvasElement, trackDef: TrackDef, settings: PlayerSettings) {
    this.settings = settings;
    this.track = new Track(trackDef);
    this.surfaces = new WheelSurfaceSampler(this.track);
    this.timer = new LapTimer(this.track);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // vários renders por frame (reflexos): o contador de chamadas é reposto à mão em render()
    this.renderer.info.autoReset = false;

    // céu físico + mapa de ambiente (reflexos e luz ambiente), neblina da cor do horizonte
    this.scene.add(this.skySystem.sky);
    this.skySystem.applyEnvironment(this.renderer, this.scene);
    this.scene.fog = new THREE.Fog(HAZE_COLOR, 70, 480);
    this.scene.add(new THREE.HemisphereLight('#d6e8ff', '#4d5a34', 0.45));
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.6);
    this.sun.castShadow = true;
    // a sombra acompanha o carro: 2048² sobre 22 m dá ~1 cm por texel
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    sc.near = 1;
    sc.far = 60;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.015;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);

    this.scene.add(buildTrackScene(this.track));
    this.carMesh = new CarMesh(BUGGY_1_10, settings.color);
    this.scene.add(this.carMesh.root);
    this.scene.add(this.dust.points);
    this.scene.add(this.skidMarks.mesh);
    this.dust.setColor(this.track.surfaceAt(0).dustColor);

    // reflexos: o carro e o pó não entram na captura (a câmara principal continua a vê-los)
    hideFromReflections(this.carMesh.root);
    hideFromReflections(this.dust.points);
    excludeClutterFromReflections(this.scene);
    const forced = reflectionQualityFromUrl();
    this.reflectionsForced = forced != null;
    this.reflections = new CarReflections(this.renderer, this.scene, forced ?? defaultReflectionQuality(), this.skySystem.sky);

    this.rig = new CameraRig(this.track, 1);
    this.rig.camera.layers.enable(NO_REFLECTION_LAYER);
    this.hud.setCamera(CAMERA_LABELS[this.rig.mode]);

    this.best = loadGhost(this.track.def.id);
    this.applyBest();

    this.keys.on(['KeyR'], () => !this.paused && this.resetCar(true));
    this.keys.on(['KeyC'], () => this.hud.setCamera(CAMERA_LABELS[this.rig.cycle()]));
    this.keys.on(['KeyG'], () => {
      this.showGhost = !this.showGhost;
      this.hud.toast(this.showGhost ? 'Fantasma ligado' : 'Fantasma desligado');
    });
    this.keys.on(['Escape', 'KeyP'], () => {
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

  get bestTime(): number | null {
    return this.best?.time ?? null;
  }

  /** câmara fixa de depuração (?view=x,y,z,alvoX,alvoY,alvoZ, relativa ao carro) */
  debugView: number[] | null = null;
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
    return 'timeAttack';
  }

  /**
   * Competição: começa uma tentativa de manga (carro parado na grelha, contagem
   * 3-2-1, cronómetro desde o verde). `onDone` é chamado uma vez, quando acaba
   * as voltas ou desiste (abortRun). TODO: por implementar.
   */
  startRun(spec: RunSpec, onDone: (outcome: RunOutcome) => void): void {
    void spec;
    void onDone;
    throw new Error('startRun por implementar');
  }

  /** continua depois da pausa (os dois modos) */
  resume(): void {
    this.paused = false;
    this.lastFrame = performance.now();
  }

  /** competição: desiste da tentativa atual (DNF) e chama o onDone de startRun. TODO: por implementar. */
  abortRun(): void {}

  /** volta ao contra-relógio (ao sair da competição). TODO: por implementar. */
  exitRace(): void {}

  restart(): void {
    this.laps.length = 0;
    this.hud.setLaps(this.laps);
    this.hud.setLast(null);
    this.placeAtStart();
  }

  clearBest(): void {
    clearGhost(this.track.def.id);
    this.best = null;
    this.applyBest();
  }

  private applyBest(): void {
    this.ghostMesh?.root.removeFromParent();
    this.ghostMesh?.dispose();
    this.ghostMesh = null;
    this.deltaRef = null;
    if (this.best) {
      this.ghostMesh = new CarMesh(BUGGY_1_10, this.best.color, true);
      hideFromReflections(this.ghostMesh.root);
      this.ghostMesh.setEnvMap(this.reflections.texture, CAR_ENV_INTENSITY);
      this.scene.add(this.ghostMesh.root);
      this.deltaRef = new DeltaRef(this.track, this.best);
    }
    this.hud.setBest(this.best?.time ?? null, this.best?.carName);
  }

  /** coloca o carro uns metros antes da meta, para fazer a volta lançada */
  private placeAtStart(): void {
    const back = Math.round(6 / (this.track.length / this.track.count));
    const i = (this.track.count - back) % this.track.count;
    this.car.reset(this.track.px[i], this.track.pz[i], this.track.headingAt(i));
    this.carIndex = i;
    this.timer.reset();
    this.rig.cut();
  }

  private resetCar(manual: boolean): void {
    this.track.query(this.car.x, this.car.z, this.carIndex, this.q);
    const i = this.q.index;
    this.car.reset(this.track.px[i], this.track.pz[i], this.track.headingAt(i));
    if (manual) {
      this.timer.invalidate();
      this.hud.toast('Carro reposto — volta anulada');
    }
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
    this.dust.setViewportHeight(h * Math.min(window.devicePixelRatio, 2));
  }

  private readonly frame = (now: number) => {
    requestAnimationFrame(this.frame);
    // o carimbo do rAF pode ser anterior ao performance.now() de start(): nunca negativo
    const dt = Math.max(0, Math.min(0.1, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    if (!this.paused) {
      this.keys.read(this.input);
      if (this.debugInput) Object.assign(this.input, this.debugInput);
      this.accumulator += dt;
      while (this.accumulator >= PHYSICS_DT) {
        this.physicsStep();
        this.accumulator -= PHYSICS_DT;
      }
      this.emitDust(dt);
    }
    this.dust.update(dt);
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

  /** aplica o mapa de reflexos atual (ou nenhum: scene.environment) ao carro e ao fantasma */
  private applyReflections(): void {
    const tex = this.reflections.texture;
    this.carMesh.setEnvMap(tex, CAR_ENV_INTENSITY);
    this.ghostMesh?.setEnvMap(tex, CAR_ENV_INTENSITY);
  }

  private readonly events: LapEvent[] = [];
  /** salto visual depois de um toque na barreira (só gráfico, a física é plana) */
  private hopY = 0;
  private hopV = 0;

  private updateHop(dt: number): void {
    if (this.hopV === 0 && this.hopY === 0) return;
    this.hopY += this.hopV * dt;
    this.hopV -= 9.81 * dt;
    if (this.hopY <= 0) {
      this.hopY = 0;
      this.hopV = 0;
    }
    this.carMesh.root.position.y = this.hopY;
  }

  private physicsStep(): void {
    const car = this.car;
    const surface = this.surfaces.update(car, this.carIndex);
    car.step(PHYSICS_DT, this.input, surface);
    const impact = collideWithBarriers(car, this.track, this.carIndex);
    // pequeno salto visual nos toques (proporcional à força do impacto)
    if (impact > 0.6) this.hopV = Math.max(this.hopV, Math.min(0.7, (impact - 0.6) * 0.25));

    this.track.query(car.x, car.z, this.carIndex, this.q);
    // se o carro se afastou demasiado (ex.: atravessou a barreira), repõe
    if (Math.abs(this.q.lateral) > this.track.halfWidth + 1) this.resetCar(false);
    this.carIndex = this.q.index;
    this.events.length = 0;
    this.timer.update(PHYSICS_DT, this.carIndex, this.events);
    // tratado já, para o fantasma da volta seguinte começar no instante certo
    for (const e of this.events) this.onLapEvent(e);
    if (this.timer.running) this.recorder.sample(this.timer.lapTime, car.x, car.z, car.yaw, car.steer);
  }

  private onLapEvent(e: LapEvent): void {
    if (e.type === 'start') {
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
    if (!e.valid) {
      this.hud.toast(`Volta ${lapNo} anulada`);
    } else if (isBest) {
      const prev = this.best?.time;
      this.best = this.recorder.finish(this.track.def.id, this.settings.name, this.settings.color, e.time, e.sectors);
      saveGhost(this.best);
      this.applyBest();
      this.hud.toast(prev ? `Melhor volta! ${formatTime(e.time)} (−${(prev - e.time).toFixed(3)})` : `Melhor volta! ${formatTime(e.time)}`, 2600);
    } else {
      this.hud.toast(`Volta ${lapNo}: ${formatTime(e.time)}`);
    }
    this.recorder.start();
  }

  private emitDust(dt: number): void {
    const car = this.car;
    const surface = this.surfaces.blended;
    if (surface.dust <= 0) return;
    this.dust.setColor(surface.dustColor);
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    const p = car.params;
    const wl = [
      [p.cgToFront, p.trackWidth / 2],
      [p.cgToFront, -p.trackWidth / 2],
      [-p.cgToRear, p.trackWidth / 2],
      [-p.cgToRear, -p.trackWidth / 2],
    ];
    this.dustAcc += dt * 120;
    const n = Math.floor(this.dustAcc);
    this.dustAcc -= n;
    for (let k = 0; k < n; k++) {
      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        const intensity = (Math.max(0, w.slip - 0.5) * 0.8 + car.speed * 0.01) * surface.dust;
        if (Math.random() > intensity * 0.5) continue;
        const [lx, ly] = wl[i];
        const x = car.x + lx * cos - ly * sin;
        const z = car.z - lx * sin - ly * cos;
        this.dust.emit(x, 0.02, z, car.vx, car.vz, Math.min(1, intensity));
      }
    }
  }

  private render(dt: number): void {
    const car = this.car;
    this.carMesh.update(car.x, car.z, car.yaw, car.steer, car.wheels.map((w) => w.spin), car.accLong, car.accLat);
    this.updateHop(dt);

    if (this.ghostMesh && this.best) {
      const pose = this.showGhost && this.timer.running ? ghostPoseAt(this.best, this.timer.lapTime, this.ghostPose) : null;
      this.ghostMesh.setVisible(pose != null);
      if (pose) this.ghostMesh.update(pose.x, pose.z, pose.yaw, pose.steer, null);
    }

    this.skidMarks.update(car, this.track.surfaceAt(this.carIndex));

    this.rig.update(dt, car);
    if (this.debugView) {
      const [x, y, z, lx, ly, lz] = this.debugView;
      this.rig.camera.position.set(car.x + x, y, car.z + z);
      this.rig.camera.lookAt(car.x + lx, ly, car.z + lz);
    }
    this.skySystem.update(dt, this.rig.camera);
    // a luz do sol segue o carro, com o centro "agarrado" à grelha de texels da
    // sombra no espaço da luz (evita que as sombras tremam quando o carro anda)
    const texel = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const c = this.shadowCenter.set(car.x, 0, car.z);
    const r = Math.round(c.dot(SUN_RIGHT) / texel) * texel;
    const u = Math.round(c.dot(SUN_UP) / texel) * texel;
    const d = c.dot(SUN_DIR);
    c.copy(SUN_RIGHT).multiplyScalar(r).addScaledVector(SUN_UP, u).addScaledVector(SUN_DIR, d);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(SUN_DIR, 25);

    // HUD
    this.hud.setCurrent(this.timer.lapTime, this.timer.running, this.timer.valid);
    this.hud.setLap(this.timer.running ? this.timer.lap + 1 : 0);
    this.hud.setSpeed(car.speed);
    this.hud.setSurface(this.surfaces.dominant().name);
    this.hud.setSectors(this.timer.sectorTimes, this.best?.sectors ?? null);
    let delta: number | null = null;
    if (this.deltaRef && this.timer.running && this.timer.valid) {
      this.track.query(car.x, car.z, this.carIndex, this.q);
      const ref = this.deltaRef.timeAt(this.q.distance);
      if (ref != null && this.timer.lapTime > 0.5) delta = this.timer.lapTime - ref;
    }
    this.hud.setDelta(delta);
    const ti = this.carIndex;
    const along = Math.cos(car.yaw) * this.track.tx[ti] - Math.sin(car.yaw) * this.track.tz[ti];
    this.hud.setWrongWay(!this.paused && along < -0.4 && car.speed > 1.5);

    // nível de detalhe das árvores digitalizadas, pela distância à câmara
    updateEnvironmentLod(this.rig.camera);
    this.renderer.info.reset();
    // ?stats: espera pela GPU antes/depois de cada passagem para medir o tempo real (ms)
    const t0 = this.gpuSync();
    this.renderer.render(this.scene, this.rig.camera);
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
