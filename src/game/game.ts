import * as THREE from 'three';
import { BUGGY_1_10, Car, type CarInput } from '../physics/car';
import { collideWithBarriers } from '../physics/collision';
import { Track, type TrackDef, type TrackQuery } from '../track/track';
import { WheelSurfaceSampler } from '../track/surfaceSampler';
import { buildTrackScene } from '../render/trackMesh';
import { CarMesh } from '../render/carMesh';
import { Dust } from '../render/dust';
import { CAMERA_LABELS, CameraRig } from '../render/cameraRig';
import { Keyboard } from './input';
import { LapTimer, type LapEvent, formatTime } from './timing';
import { GhostRecorder, ghostPoseAt, loadGhost, saveGhost, clearGhost, type GhostLap, type GhostPose } from './ghost';
import { DeltaRef } from './deltaRef';
import { Hud, type LapRecord } from './hud';
import type { PlayerSettings } from './settings';

/** passo fixo da física: determinístico e estável para os pneus */
const PHYSICS_DT = 1 / 360;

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

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene.background = new THREE.Color('#a9cbe6');
    this.scene.fog = new THREE.Fog('#a9cbe6', 60, 160);
    this.scene.add(new THREE.HemisphereLight('#dcefff', '#5b4a32', 1.1));
    this.sun = new THREE.DirectionalLight('#fff4e0', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -8;
    sc.right = sc.top = 8;
    sc.near = 1;
    sc.far = 60;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    this.scene.add(buildTrackScene(this.track));
    this.carMesh = new CarMesh(BUGGY_1_10, settings.color);
    this.scene.add(this.carMesh.root);
    this.scene.add(this.dust.points);
    this.dust.setColor(this.track.surfaceAt(0).dustColor);

    this.rig = new CameraRig(this.track, 1);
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
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    if (!this.paused) {
      this.keys.read(this.input);
      this.accumulator += dt;
      while (this.accumulator >= PHYSICS_DT) {
        this.physicsStep();
        this.accumulator -= PHYSICS_DT;
      }
      this.emitDust(dt);
    }
    this.dust.update(dt);
    this.render(dt);
  };

  private readonly events: LapEvent[] = [];

  private physicsStep(): void {
    const car = this.car;
    const surface = this.surfaces.update(car, this.carIndex);
    car.step(PHYSICS_DT, this.input, surface);
    collideWithBarriers(car, this.track, this.carIndex);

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

    if (this.ghostMesh && this.best) {
      const pose = this.showGhost && this.timer.running ? ghostPoseAt(this.best, this.timer.lapTime, this.ghostPose) : null;
      this.ghostMesh.setVisible(pose != null);
      if (pose) this.ghostMesh.update(pose.x, pose.z, pose.yaw, pose.steer, null);
    }

    this.rig.update(dt, car);
    this.sun.position.set(car.x + 6, 14, car.z + 4);
    this.sun.target.position.set(car.x, 0, car.z);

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

    this.renderer.render(this.scene, this.rig.camera);
  }
}
