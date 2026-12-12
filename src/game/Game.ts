import * as THREE from 'three';
import { InputManager } from './InputManager';
import { Player, dampAngle } from './Player';
import { ThirdPersonCamera } from './ThirdPersonCamera';
import { World, type WorldEnvironment } from '../world/World';
import { HUD, TIME_CHOICES, type GameScreen } from '../ui/HUD';
import type { BootScreen } from '../ui/BootScreen';
import { flyoverFrame } from './TitleFlyover';
import { AutoQuality, loadAutoState, saveAutoState, type Preset } from './AutoQuality';
import { applyLook, loadLook, saveLook, type Look } from './character/appearance';
import { loadWorldData } from '../data/loadWorldData';
import type { WorldData } from '../data/WorldData';
import { loadTerrainGrid, type TerrainGrid } from '../world/terrain/TerrainData';
import { CampusMap, mapLandmarkLabel } from '../ui/CampusMap';
import { MiniMap } from '../ui/MiniMap';
import { CampusClock } from '../ui/CampusClock';
import { MapRenderer } from '../ui/map/MapRenderer';
import { AreaTracker } from './AreaTracker';
import { CAMPUS_FALLBACK_PLACE } from '../data/campusAreas';
import {
  loadSettings,
  saveSettings,
  type GameSettings,
} from '../ui/Settings';
import { DETAIL_BY_QUALITY } from '../world/chunk/ChunkGrid';
import {
  Trailer,
  trailerRequested,
  trailerViewport,
  DATE as TRAILER_DATE,
  CROWD as TRAILER_CROWD,
  RENDER as TRAILER_RENDER,
} from '../trailer/trailer';
import { installCampusSky, SkyBuilder } from '../world/sky';
import { installTwoToneLighting, LIGHTING } from '../world/lightingUniforms';
import { parseHour } from '../world/timeOfDay';
import { CampusTime, campusLightingAt, type CampusLighting } from '../world/campusTime';

// Before any material compiles: painterly two-tone sun for every lit material.
installTwoToneLighting();

/** Hours the N key steps through: morning, noon, afternoon, golden hour, sunset, dusk, night. */
const TIME_PRESETS = TIME_CHOICES.map((t) => t.hour);
/** Sky rows rebuilt per frame during live drift (512 rows: about half a second). */
const SKY_ROWS_PER_FRAME = 12;
import { SkinnedStudent, loadSkinnedStudentAssets, useClassicBody } from './character/SkinnedStudent';
import { NpcCrowd, createCampusCrowd, loadNpcFemaleBody, makeNpcTemplate } from './npc/NpcCrowd';
import { DEFAULT_LIMITS } from './npc/crowdSim';
import { CampusAmbience, renderAmbienceWav } from '../audio/CampusAmbience';
import { TouchControls, prefersTouch } from '../ui/TouchControls';

/** Most NPC students alive at once, by applied preset. */
const NPC_MAX = { low: 14, medium: 26, high: 36 } as const;
/** Walkers kept on the Pollock Road sidewalks around the player, on top. */
const NPC_CORRIDOR = { low: 18, medium: 36, high: 56 } as const;

export interface GameOptions {
  canvas: HTMLCanvasElement;
  uiRoot: HTMLElement;
  environment?: WorldEnvironment;
  worldData?: WorldData;
  terrainGrid?: TerrainGrid;
  topDown?: boolean;
  detailedBuildings?: boolean;
  debugWindows?: boolean;
  /** Boot screen painted by index.html (progress and load errors). */
  boot?: BootScreen;
}

function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  // MSAA only on standard-density screens: at 1.5x+ pixels are small enough
  // that 4x MSAA mostly costs fill and resolve bandwidth (measured below).
  const msaa = (typeof window === 'undefined' ? 1 : window.devicePixelRatio) < 1.5
    || new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('msaa') === '1';
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: msaa,
    powerPreference: 'high-performance',
  });
  const context = renderer.getContext();
  if (!context) {
    renderer.dispose();
    throw new Error(
      'WebGL is not available in this browser or the context could not be created.',
    );
  }
  return renderer;
}

function resolveEnvironment(explicit?: WorldEnvironment): WorldEnvironment {
  if (explicit) return explicit;
  if (typeof window === 'undefined') return 'campus';
  return new URLSearchParams(window.location.search).get('env') === 'sandbox'
    ? 'sandbox'
    : 'campus';
}

function resolveTopDown(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('view') === 'top';
}

function resolveDetailedBuildings(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return true;
  return new URLSearchParams(window.location.search).get('style') !== 'basic';
}

function resolveDebugWindows(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('debugWindows') === '1';
}

/**
 * Top-level simulation loop. Campus is default; sandbox via ?env=sandbox.
 */
export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world: World;
  private readonly player: Player;
  private readonly cameraRig: ThirdPersonCamera;
  private readonly input: InputManager;
  private readonly hud: HUD;
  private readonly campusMap: CampusMap | null;
  private readonly miniMap: MiniMap | null = null;
  private readonly campusClock: CampusClock | null = null;
  private readonly areaTracker: AreaTracker | null = null;
  private settings: GameSettings;

  private screen: GameScreen = 'title';
  private previousScreen: GameScreen = 'title';
  /** Birdsong and breeze: starts on the first Play, audible while playing. */
  private readonly ambience = new CampusAmbience();
  private animationFrame = 0;
  private lastTimeMs: number | null = null;
  private disposed = false;
  private skyDispose: (() => void) | null = null;
  private topDown = false;
  private freeLook = false;
  private mapOpen = false;
  private readonly topDownCamera: THREE.PerspectiveCamera;
  private readonly titleCamera: THREE.PerspectiveCamera;
  private readonly worldData: WorldData | null;
  private worldBuildMs = 0;
  private detailTick = 0;

  private readonly onResize = (): void => {
    let width = Math.max(window.innerWidth, 1);
    let height = Math.max(window.innerHeight, 1);
    if (this.trailer) {
      // Trailer: a centred 16:9 frame at the window's size (CSS letterboxes it).
      ({ width, height } = trailerViewport(width, height));
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }
    this.renderer.setSize(width, height, false);
    this.cameraRig.setAspect(width / height);
    this.topDownCamera.aspect = width / Math.max(height, 1);
    this.topDownCamera.updateProjectionMatrix();
    this.titleCamera.aspect = width / Math.max(height, 1);
    this.titleCamera.updateProjectionMatrix();
    // The pixel cap depends on the window size.
    if (this.trailer) this.applyTrailerQuality();
    else if (this.world) this.applyGraphicsQuality(this.settings.graphicsQuality);
  };

  private readonly onCanvasClick = (): void => {
    if (this.touchMode || this.screen !== 'playing' || this.topDown || this.mapOpen) return;
    this.lockPointer();
  };

  /** Mouse look needs pointer lock; touch play never asks for it. */
  private lockPointer(): void {
    if (!this.touchMode) void this.input.requestPointerLock();
  }

  /** Phones and tablets (or ?touch=1): on-screen stick, look drags and buttons. */
  private touchMode = prefersTouch();
  private touch: TouchControls | null = null;
  private touchHintShown = false;

  /** A finger on a touchscreen laptop turns the touch controls on too (unless ?touch=0). */
  private readonly onFirstTouch = (event: PointerEvent): void => {
    if (event.pointerType !== 'touch' || this.touchMode) return;
    if (new URLSearchParams(window.location.search).get('touch') === '0') return;
    this.setTouchMode(true);
  };

  private setTouchMode(on: boolean): void {
    this.touchMode = on;
    document.documentElement.classList.toggle('touch-ui', on);
    this.hud.setTouchMode(on);
    if (on) this.input.releasePointerLock();
  }

  /** V or the View button: first or third person. */
  private toggleCameraMode(): void {
    const mode = this.cameraRig.toggleMode();
    this.player.setFirstPersonVisible(mode === 'first');
    this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'KeyM' && (this.screen === 'playing' || this.mapOpen)) {
      event.preventDefault();
      this.toggleMap();
      return;
    }
    if (this.screen !== 'playing' || this.mapOpen) return;
    if (event.code === 'KeyR') {
      this.player.reset();
      this.cameraRig.setYaw(this.player.getYaw());
      if (!this.topDown) {
        this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
      }
    }
    if (event.code === 'KeyV') {
      this.toggleCameraMode();
    }
    if (event.code === 'KeyB' && !this.topDown) {
      this.toggleBike();
    }
    if (event.code === 'KeyN') {
      // Preview the look at set times; after the last one, back to live time.
      const held = this.campusTime.getPreviewHour();
      const next = held === null ? TIME_PRESETS[0]! : TIME_PRESETS.find((h) => h > held + 0.01);
      if (next === undefined) this.setLiveTime();
      else this.setTimeOfDay(next);
    }
    if (event.code === 'KeyL' && this.campusTime.getMode() === 'preview') {
      this.setLiveTime();
    }
    if (event.code === 'KeyT') {
      this.topDown = !this.topDown;
      this.freeLook = false;
      if (this.topDown) {
        this.input.setEnabled(false);
        document.exitPointerLock?.();
        this.syncTopDownCamera();
      } else {
        this.input.setEnabled(true);
        this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
        this.lockPointer();
      }
    }
  };

  static async create(options: GameOptions): Promise<Game> {
    const environment = resolveEnvironment(options.environment);
    const boot = options.boot;
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      let worldData = options.worldData;
      let terrainGrid = options.terrainGrid;
      if (environment === 'campus') {
        performance.mark('psu:fetch-start');
        boot?.setProgress(0.12, 'Downloading the campus map and terrain…');
        const [world, terrain] = await Promise.all([
          worldData ? Promise.resolve(worldData) : loadWorldData('/data/world.json'),
          terrainGrid
            ? Promise.resolve(terrainGrid)
            : loadTerrainGrid('/data/terrain.json', '/data/terrain.bin'),
        ]);
        worldData = world;
        terrainGrid = terrain;
        performance.mark('psu:data-ready');
        boot?.setProgress(
          0.55,
          `Raising ${world.buildings.length.toLocaleString()} buildings, paths and trees…`,
        );
        // Two frames so the message paints before the main thread is busy.
        await nextFrame();
        await nextFrame();
      }
      const next: GameOptions = { ...options, environment };
      if (worldData) next.worldData = worldData;
      if (terrainGrid) next.terrainGrid = terrainGrid;
      const game = new Game(next);
      boot?.setProgress(0.92, 'Lighting the sky…');
      return game;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to load campus world data.';
      boot?.fail(`Could not load the campus: ${message}`, 'Check your connection, then reload the page.');
      throw error;
    }
  }

  constructor(options: GameOptions) {
    this.canvas = options.canvas;
    this.settings = loadSettings();
    this.ambience.setVolume(this.settings.ambienceVolume, this.settings.ambienceMuted);
    this.renderer = createRenderer(this.canvas);
    this.renderer.shadowMap.enabled = true;
    // three r0.187 removed PCFSoftShadowMap; PCFShadowMap now filters softly
    // using shadow.radius, so ask for it directly instead of the fallback.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setClearColor(0xa8c8e4);

    const environment = resolveEnvironment(options.environment);
    const detailedBuildings = resolveDetailedBuildings(options.detailedBuildings);
    const debugWindows = resolveDebugWindows(options.debugWindows);
    const buildStarted = performance.now();
    const worldOptions: {
      environment: WorldEnvironment;
      worldData?: WorldData;
      terrainGrid?: TerrainGrid;
      detailedBuildings: boolean;
      debugWindows: boolean;
    } = { environment, detailedBuildings, debugWindows };
    if (options.worldData) worldOptions.worldData = options.worldData;
    if (options.terrainGrid) worldOptions.terrainGrid = options.terrainGrid;
    this.world = new World(worldOptions);
    if (environment === 'campus') {
      // Live State College time unless ?time= asks for a preview.
      this.isCampus = true;
      const asked = new URLSearchParams(window.location.search).get('time');
      if (asked) this.campusTime.setPreview(parseHour(asked));
      this.applyCampusTime(true);
      document.addEventListener('visibilitychange', this.onVisibility);
    }
    this.worldData = options.worldData ?? null;
    const buildMs = performance.now() - buildStarted;
    performance.mark('psu:world-built');
    this.worldBuildMs = buildMs;
    console.info(
      `[Game] world build ${buildMs.toFixed(0)} ms (${environment}, style=${detailedBuildings ? 'detailed' : 'basic'})`,
    );

    // Default avatar: the rigged CC0 student (walk / jog / sprint clips). The
    // stylized rig shows until it loads and stays if loading fails;
    // ?avatar=stylized or ?avatar=classic keep a procedural rig instead.
    const avatarParam = new URLSearchParams(window.location.search).get('avatar');
    this.player = new Player(this.world.spawn, {}, {
      spawnYaw: this.world.spawnYaw,
      bounds: this.world.bounds,
      groundSampler: (x, z) => this.world.sampleGround(x, z),
      surfaceSampler: (x, z, refY) => this.world.sampleSurface(x, z, refY),
      rig: avatarParam === 'classic' ? 'classic' : 'stylized',
    });
    this.world.scene.add(this.player.object);
    if (avatarParam !== 'stylized' && avatarParam !== 'classic') {
      void this.loadStudentAvatar();
    }

    this.cameraRig = new ThirdPersonCamera(
      window.innerWidth / Math.max(window.innerHeight, 1),
      {
        mouseSensitivity: this.settings.mouseSensitivity,
        distance: this.settings.cameraDistance,
      },
    );
    this.cameraRig.setGroundSampler((x, z) => this.world.sampleGround(x, z));
    this.cameraRig.setYaw(this.world.spawnYaw);
    this.topDownCamera = new THREE.PerspectiveCamera(
      50,
      window.innerWidth / Math.max(window.innerHeight, 1),
      1,
      2000,
    );
    this.titleCamera = new THREE.PerspectiveCamera(
      48,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.5,
      2000,
    );
    this.composeTitleCamera();
    this.input = new InputManager(this.canvas);

    this.hud = new HUD(options.uiRoot, {
      onPlay: () => this.startPlaying(),
      onResume: () => this.resume(),
      onReturnToTitle: () => this.returnToTitle(),
      onOpenCustomize: () => this.openCustomize(),
      onOpenSettings: () => this.openSettings(),
      onCloseOverlay: () => this.closeOverlay(),
      onSettingsChanged: (settings) => this.applySettings(settings),
      onLookChanged: (look) => this.setLook(look),
      onTimeOfDay: (hour) => (hour === 'live' ? this.setLiveTime() : this.setTimeOfDay(hour)),
    });
    this.hud.setLook(this.look);
    this.hud.setTimeOfDay(this.campusTime.getPreviewHour() ?? 'live');
    applyLook(this.player.rig, this.look);
    // Create map after HUD so uiRoot.innerHTML wipe does not remove the canvas.
    const mapRenderer =
      environment === 'campus' && this.worldData
        ? new MapRenderer(this.worldData, (id, name) => mapLandmarkLabel({ id, name }))
        : null;
    this.campusMap =
      environment === 'campus' && this.worldData
        ? new CampusMap(this.worldData, options.uiRoot, {
            onClose: () => {
              if (this.mapOpen) this.toggleMap();
            },
          }, mapRenderer ?? undefined)
        : null;
    if (environment === 'campus' && this.worldData && mapRenderer) {
      this.miniMap = new MiniMap(mapRenderer, options.uiRoot);
      this.hud.addPlayingWidget(this.miniMap, true);
      this.campusClock = new CampusClock(options.uiRoot, this.campusTime);
      this.hud.addPlayingWidget(this.campusClock);
      this.areaTracker = new AreaTracker(this.worldData);
      const start = this.player.getPosition();
      this.areaTracker.reset(start.x, start.z);
      this.miniMap.setPlace(this.areaTracker.getCurrent()?.title ?? CAMPUS_FALLBACK_PLACE);
    }
    this.touch = new TouchControls(options.uiRoot, this.input, {
      onBike: () => {
        if (this.screen === 'playing' && !this.topDown && !this.mapOpen) this.toggleBike();
      },
      onMap: () => {
        if (this.screen === 'playing') this.toggleMap();
      },
      onPause: () => this.pause(),
      onCamera: () => {
        if (this.screen === 'playing' && !this.topDown && !this.mapOpen) this.toggleCameraMode();
      },
      lookSensitivity: () => this.settings.mouseSensitivity,
    });
    this.setTouchMode(this.touchMode);
    window.addEventListener('pointerdown', this.onFirstTouch, { capture: true, passive: true });
    this.hud.setSettings(this.settings);
    this.applyGraphicsQuality(this.settings.graphicsQuality);
    this.hud.setEnvironmentCopy(environment);
    if (this.world.attribution) {
      const osm = this.world.attribution.text;
      const elev = this.world.terrainAttribution?.text;
      this.hud.setAttribution({
        text: elev ? `${osm} · ${elev}` : osm,
        url: this.world.attribution.url,
      });
    }
    this.hud.setScreen('title');
    this.topDown = resolveTopDown(options.topDown);
    this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
    if (this.topDown) this.syncTopDownCamera();

    if (trailerRequested()) this.startTrailer();
    this.onResize();
    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('click', this.onCanvasClick);
    window.addEventListener('keydown', this.onKeyDown);

    this.tick = this.tick.bind(this);
    this.animationFrame = requestAnimationFrame(this.tick);

    (window as Window & { __pennStateDebug?: unknown }).__pennStateDebug = {
      environment,
      detailedBuildings,
      debugWindows,
      stats: this.world.campusStats,
      worldBuildMs: this.worldBuildMs,
      spawn: {
        x: this.world.spawn.x,
        y: this.world.spawn.y,
        z: this.world.spawn.z,
        yaw: this.world.spawnYaw,
      },
      settings: this.settings,
      rendererInfo: this.renderer.info,
      getFps: () => this.hud.getShownFps(),
      sampleGround: (x: number, z: number) => this.world.sampleGround(x, z),
      setCameraView: (opts: {
        x: number;
        y: number;
        z: number;
        lookX: number;
        lookY: number;
        lookZ: number;
      }) => {
        this.topDown = true;
        this.freeLook = true;
        this.input.setEnabled(false);
        document.exitPointerLock?.();
        this.topDownCamera.up.set(0, 1, 0);
        this.topDownCamera.near = 0.5;
        this.topDownCamera.far = 2000;
        this.topDownCamera.fov = 55;
        this.topDownCamera.updateProjectionMatrix();
        this.topDownCamera.position.set(opts.x, opts.y, opts.z);
        this.topDownCamera.lookAt(opts.lookX, opts.lookY, opts.lookZ);
        this.topDownCamera.updateMatrixWorld(true);
      },
      setGameplayView: (opts: {
        x: number;
        z: number;
        yaw?: number;
        pitch?: number;
      }) => {
        this.screen = 'playing';
        this.hud.setScreen('playing');
        this.topDown = false;
        this.freeLook = false;
        this.input.setEnabled(false);
        document.exitPointerLock?.();
        const y = this.world.sampleGround(opts.x, opts.z);
        this.player.teleport(opts.x, y, opts.z, opts.yaw);
        this.cameraRig.setYaw(opts.yaw ?? this.player.getYaw());
        if (opts.pitch !== undefined) this.cameraRig.setPitch(opts.pitch);
        this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
      },
      npcs: {
        stats: () => (this.crowd ? { ...this.crowd.stats(), buildMs: this.crowdBuildMs } : null),
        setEnabled: (on: boolean) => this.crowd?.setEnabled(on),
        crowd: () => this.crowd,
      },
      ambience: {
        stats: () => this.ambience.stats(),
        renderWav: (seconds: number, sunElevationDeg: number, seed?: number) => renderAmbienceWav(seconds, sunElevationDeg, seed),
      },
      /** Load milestones (ms since navigation start) from performance marks. */
      loadTimeline: () =>
        Object.fromEntries(
          performance
            .getEntriesByType('mark')
            .filter((m) => m.name.startsWith('psu:'))
            .map((m) => [m.name.slice(4), Math.round(m.startTime)]),
        ),
      /** Record real frames: start(), walk or wait, then stop() for the stats. */
      frameStats: {
        start: () => {
          this.frameLog = { cpu: [], interval: [], last: null };
        },
        stop: () => {
          const log = this.frameLog;
          this.frameLog = null;
          if (!log || log.interval.length === 0) return null;
          const stat = (v: number[]) => {
            const a = [...v].sort((x, y) => x - y);
            const q = (f: number) => Number(a[Math.min(a.length - 1, Math.floor(a.length * f))]!.toFixed(2));
            return { median: q(0.5), p95: q(0.95), p99: q(0.99), max: Number(a[a.length - 1]!.toFixed(2)) };
          };
          return {
            frames: log.interval.length,
            interval: stat(log.interval),
            cpu: stat(log.cpu),
            over33ms: log.interval.filter((x) => x > 33.4).length,
            over50ms: log.interval.filter((x) => x > 50).length,
          };
        },
      },
      getRenderStats: () => ({
        fps: this.hud.getShownFps(),
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        animState: this.player.getAnimatorState(),
        pixelRatio: this.renderer.getPixelRatio(),
        worldBuildMs: this.worldBuildMs,
      }),
      paintTerrain: (hex = 0xff00aa) => {
        const chunks = this.world.scene.getObjectByName('TerrainChunks');
        if (!chunks) return false;
        chunks.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const mat = obj.material as THREE.MeshStandardMaterial;
          if (!mat?.color) return;
          mat.color.setHex(hex);
          mat.emissive?.setHex(0x330022);
          mat.needsUpdate = true;
        });
        return true;
      },
      /**
       * Dev measurement: render `frames` frames synchronously with a GPU sync
       * (1-pixel readPixels) after each, from the current camera. Returns ms per frame.
       */
      ...(import.meta.env.DEV ? { scene: this.world.scene, sun: this.world.getSun() } : {}),
      benchmark: (frames = 120) => {
        const gl = this.renderer.getContext();
        const camera = this.topDown ? this.topDownCamera : this.cameraRig.camera;
        const times: number[] = [];
        const pixel = new Uint8Array(4);
        for (let i = 0; i < frames + 10; i++) {
          const t0 = performance.now();
          this.followSunFor(camera);
          this.renderer.render(this.world.scene, camera);
          // readPixels forces the whole frame to finish (gl.finish may not).
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          if (i >= 10) times.push(performance.now() - t0);
        }
        times.sort((a, b) => a - b);
        const avg = times.reduce((a, b) => a + b, 0) / times.length;
        return {
          avgMs: Number(avg.toFixed(2)),
          p95Ms: Number(times[Math.floor(times.length * 0.95)]!.toFixed(2)),
          calls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          pixelRatio: this.renderer.getPixelRatio(),
          size: [this.renderer.domElement.width, this.renderer.domElement.height],
        };
      },
      /**
       * Dev check: step the real Player/camera with synthetic input (forward,
       * sprint, jump on the first step, turning yaw rate) at 60 Hz, then render.
       */
      simulate: (opts: {
        seconds: number;
        forward?: number;
        right?: number;
        sprint?: boolean;
        jump?: boolean;
        yawRate?: number;
      }) => {
        const dt = 1 / 60;
        const steps = Math.round(opts.seconds / dt);
        const states = new Set<string>();
        const clips = new Set<string>();
        for (let i = 0; i < steps; i++) {
          if (opts.yawRate) this.cameraRig.setYaw(this.cameraRig.getYaw() + opts.yawRate * dt);
          this.player.update(
            dt,
            {
              axes: { forward: opts.forward ?? 0, right: opts.right ?? 0 },
              sprint: opts.sprint ?? false,
              jumpPressed: (opts.jump ?? false) && i === 0,
              escapePressed: false,
              mouseDeltaX: 0,
              mouseDeltaY: 0,
              wheelDelta: 0,
              pointerLocked: true,
            },
            this.cameraRig.getYaw(),
            this.world.getFootprints(),
            this.world.getCollisionIndex(),
          );
          this.followBikeWithCamera(dt, 0);
          this.cameraRig.update(dt, this.player, this.cameraObstacles());
          states.add(this.player.getAnimatorState());
          const clip = this.player.getAvatarClip();
          if (clip) clips.add(clip);
        }
        this.followSunFor(this.cameraRig.camera);
        this.renderer.render(this.world.scene, this.cameraRig.camera);
        const p = this.player.getPosition();
        return {
          states: [...states],
          state: this.player.getAnimatorState(),
          avatar: this.player.getAvatarKind(),
          clips: [...clips],
          pos: [p.x, p.y, p.z].map((v) => Number(v.toFixed(2))),
          footGap: Number((p.y - this.world.sampleSurface(p.x, p.z, p.y)).toFixed(3)),
          yaw: Number(this.player.getYaw().toFixed(2)),
        };
      },
      // TEMPORARY (sidewalk green strip): remove once the cause is known.
      ...(import.meta.env.DEV ? { pavementXray: this.createPavementXray() } : {}),
      /** Switch avatar: 'stylized' (default), 'classic' or 'student' (rigged CC0). */
      setAvatar: async (kind: 'stylized' | 'classic' | 'student') => {
        if (kind === 'student') await this.loadStudentAvatar();
        else this.player.setProceduralRig(kind);
        return this.player.getAvatarKind();
      },
      setChunkDebug: (visible: boolean) => this.world.setChunkDebugVisible(visible),
      setTimeOfDay: (hour: number) => this.setTimeOfDay(hour),
      getTimeOfDay: () => this.timeOfDay,
      setLiveTime: () => this.setLiveTime(),
      /** Lighting and clock as they are now (for checks). */
      getCampusTime: () => {
        const l = this.lastLighting;
        return l && {
          mode: this.campusTime.getMode(),
          clock: document.querySelector('.campus-clock-time')?.textContent ?? null,
          localHour: l.local.hour,
          zone: l.local.zone,
          elevationDeg: l.elevationDeg,
          phase: l.phase,
          paletteHour: l.paletteHour,
          night: l.sample.night,
          sunIntensity: l.sample.sunIntensity,
        };
      },
      /** Pin the shared clock to an instant (ISO string) for checks; null for live. */
      setClockOverride: (iso: string | null) => {
        this.clockOverride = iso ? new Date(iso) : null;
        this.applyCampusTime(true);
        this.campusClock?.refresh();
      },
      toggleBike: () => this.toggleBike(),
      touch: {
        mode: () => this.touchMode,
        visible: () => this.touch?.isVisible() ?? false,
        setMode: (on: boolean) => this.setTouchMode(on),
      },
      getBike: () => ({ riding: this.player.isRiding(), speed: this.player.getBikeSpeed() }),
      setGraphicsQuality: (q: GameSettings['graphicsQuality']) => {
        this.applySettings({ ...this.settings, graphicsQuality: q });
      },
      toggleMap: () => this.toggleMap(),
      openMap: () => {
        if (!this.campusMap) return false;
        if (!this.mapOpen) this.toggleMap();
        return this.mapOpen;
      },
      goTitle: () => this.returnToTitle(),
      getCamera: () => ({
        pitch: this.cameraRig.getPitch(),
        yaw: this.cameraRig.getYaw(),
        distance: this.cameraRig.getDistance(),
        mode: this.cameraRig.getMode(),
        fov: this.cameraRig.camera.fov,
        lookAtHeight: this.cameraRig.config.lookAtHeight,
        pos: this.cameraRig.camera.position.toArray(),
      }),
      /** Live framing A/B helper for polish passes (does not persist). */
      setFraming: (opts: {
        lookAtHeight?: number;
        pitch?: number;
        yaw?: number;
        fov?: number;
        distance?: number;
      }) => {
        if (opts.lookAtHeight !== undefined) {
          this.cameraRig.config.lookAtHeight = opts.lookAtHeight;
        }
        if (opts.pitch !== undefined) this.cameraRig.setPitch(opts.pitch);
        if (opts.yaw !== undefined) this.cameraRig.setYaw(opts.yaw);
        if (opts.fov !== undefined) {
          this.cameraRig.camera.fov = opts.fov;
          this.cameraRig.camera.updateProjectionMatrix();
        }
        if (opts.distance !== undefined) {
          this.cameraRig.setDistance(opts.distance);
          this.settings.cameraDistance = this.cameraRig.getDistance();
        }
        this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
        return {
          pitch: this.cameraRig.getPitch(),
          yaw: this.cameraRig.getYaw(),
          fov: this.cameraRig.camera.fov,
          lookAtHeight: this.cameraRig.config.lookAtHeight,
          distance: this.cameraRig.getDistance(),
        };
      },
    };
  }

  /**
   * TEMPORARY (sidewalk green strip): terrain turns flat magenta and Paths flat
   * cyan with depth testing off. Cyan in the strip means pavement geometry is
   * there; magenta means it is not. Call with false to restore.
   */
  private createPavementXray(): (enabled?: boolean) => object {
    const flat = { fog: false, toneMapped: false, side: THREE.DoubleSide };
    const terrainMat = new THREE.MeshBasicMaterial({ ...flat, color: 0xff00ff });
    const pathMat = new THREE.MeshBasicMaterial({
      ...flat,
      color: 0x00ffff,
      depthTest: false,
      depthWrite: false,
    });
    const originals = new Map<THREE.Mesh, Pick<THREE.Mesh, 'material' | 'renderOrder'>>();

    return (enabled = true) => {
      for (const [mesh, original] of originals) Object.assign(mesh, original);
      originals.clear();

      const swap = (mesh: THREE.Mesh, material: THREE.Material) => {
        originals.set(mesh, { material: mesh.material, renderOrder: mesh.renderOrder });
        mesh.material = material;
      };
      if (enabled) {
        this.world.scene.getObjectByName('TerrainChunks')?.traverse((obj) => {
          if (obj instanceof THREE.Mesh) swap(obj, terrainMat);
        });
        const paths = this.world.scene.getObjectByName('Paths');
        if (paths instanceof THREE.Mesh) {
          swap(paths, pathMat);
          paths.renderOrder = 999;
        }
      }

      const round = (values: number[]) => values.map((v) => Number(v.toFixed(2)));
      return {
        enabled,
        meshesChanged: originals.size,
        player: round(this.player.getPosition().toArray()),
        camera: round(this.cameraRig.camera.position.toArray()),
        cameraYaw: Number(this.cameraRig.getYaw().toFixed(3)),
        cameraPitch: Number(this.cameraRig.getPitch().toFixed(3)),
      };
    };
  }

  /** Seconds the title flyover has run. */
  private titleTime = 0;
  private look: Look = loadLook();

  /** Title: drift around each landmark in turn (see TitleFlyover.ts). */
  private composeTitleCamera(): void {
    this.titleCamera.fov = 42;
    this.titleCamera.updateProjectionMatrix();
    const frame = flyoverFrame(this.titleTime, this.titleCamera, (x, z) => this.world.sampleGround(x, z));
    this.hud?.setTitleShot(frame.shot.name, frame.shot.caption, frame.fade);
  }

  /**
   * Customize: the camera turns to face the student, framed left of the panel,
   * and the student sways slowly so its sides show.
   */
  private composeCustomizeCamera(): void {
    const p = this.player.getPosition();
    const yaw = this.player.getYaw();
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    // Camera's right when facing the student is the student's left.
    const rx = -Math.cos(yaw);
    const rz = Math.sin(yaw);
    this.titleCamera.fov = 34;
    this.titleCamera.updateProjectionMatrix();
    this.titleCamera.up.set(0, 1, 0);
    if (this.titleCamera.aspect < 0.9) {
      // Portrait phone: the panel is the bottom half, so the student stands
      // centred in the top half (a little further back to fit head to toe).
      this.titleCamera.position.set(p.x + fx * 7.2, p.y + 1.35, p.z + fz * 7.2);
      this.titleCamera.lookAt(p.x, p.y - 0.25, p.z);
    } else {
      this.titleCamera.position.set(p.x + fx * 4.4 - rx * 0.1, p.y + 1.35, p.z + fz * 4.4 - rz * 0.1);
      this.titleCamera.lookAt(p.x + rx * 0.8, p.y + 0.9, p.z + rz * 0.8);
    }
    this.titleCamera.updateMatrixWorld(true);
    this.player.object.rotation.y = yaw + Math.sin(this.titleTime * 0.6) * 0.55;
    this.player.object.visible = true;
  }

  /** Settings opened from the title keeps the flyover running behind it. */
  private titleBackdrop(): boolean {
    return this.screen === 'settings' && this.previousScreen === 'title';
  }

  private openCustomize(): void {
    this.previousScreen = this.screen;
    this.screen = 'customize';
    this.input.setEnabled(false);
    this.player.reset();
    this.cameraRig.setMode('third');
    this.player.setFirstPersonVisible(false);
    this.hud.setScreen('customize');
  }

  private student: SkinnedStudent | null = null;

  private setLook(look: Look): void {
    this.look = look;
    applyLook(this.player.rig, look);
    if (this.player.getAvatarKind() === 'student') this.student?.setLook(look);
    saveLook(look);
  }

  private applySettings(settings: GameSettings): void {
    this.settings = { ...settings };
    saveSettings(settings);
    this.cameraRig.setMouseSensitivity(settings.mouseSensitivity);
    this.cameraRig.setDistance(settings.cameraDistance);
    this.applyGraphicsQuality(settings.graphicsQuality);
    this.ambience.setVolume(settings.ambienceVolume, settings.ambienceMuted);
    this.hud.setSettings(settings);
  }

  /** Auto mode's controller (see AutoQuality.ts); idle on fixed presets. */
  private readonly autoQuality = new AutoQuality(loadAutoState());
  /** Preset actually applied (Auto picks one of the three). */
  private activePreset: Preset = 'high';

  private applyGraphicsQuality(quality: GameSettings['graphicsQuality']): void {
    if (quality === 'auto') {
      const s = this.autoQuality.state;
      this.applyPreset(s.preset, s.scale);
    } else {
      this.applyPreset(quality, 1);
    }
  }

  /**
   * Presets after the performance pass. Pixel ratio is capped by pixels, not
   * by DPR alone (High at most ~3.7 M scene pixels), then scaled by Auto.
   */
  private applyPreset(preset: Preset, scale: number): void {
    const sun = this.world.getSun();
    this.activePreset = preset;
    this.crowd?.setLimits({ max: NPC_MAX[preset], corridor: NPC_CORRIDOR[preset] });
    const cfg = {
      low: { dpr: 1, maxPixels: 1.0e6, shadow: 0, extent: 120, far: 280 },
      medium: { dpr: 1.5, maxPixels: 2.3e6, shadow: 1024, extent: 180, far: 400 },
      high: { dpr: 2, maxPixels: 3.7e6, shadow: 2048, extent: 220, far: 500 },
    }[preset];
    const cssPixels = Math.max(1, window.innerWidth * window.innerHeight);
    const byPixels = Math.sqrt(cfg.maxPixels / cssPixels);
    const ratio = Math.max(0.5, Math.min(window.devicePixelRatio, cfg.dpr, byPixels) * scale);
    this.renderer.setPixelRatio(ratio);

    const shadows = cfg.shadow > 0;
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      // Shadow on/off changes every lit shader.
      this.world.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
      });
    }
    sun.castShadow = shadows;
    const size = Math.max(512, cfg.shadow);
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.camera.left = -cfg.extent;
    sun.shadow.camera.right = cfg.extent;
    sun.shadow.camera.top = cfg.extent;
    sun.shadow.camera.bottom = -cfg.extent;
    sun.shadow.camera.far = cfg.far;
    sun.shadow.camera.updateProjectionMatrix();
    const pos = this.player.getPosition();
    this.world.applyDetailDistances(DETAIL_BY_QUALITY[preset], { x: pos.x, z: pos.z });
  }

  /** Auto: feed the frame time; apply and remember a new level. */
  private tickAutoQuality(dt: number): void {
    if (this.settings.graphicsQuality !== 'auto') return;
    const next = this.autoQuality.update(dt);
    if (!next) return;
    this.applyPreset(next.preset, next.scale);
    saveAutoState(next);
  }

  private syncTopDownCamera(): void {
    const pos = this.player.getPosition();
    const ground = this.world.sampleGround(pos.x, pos.z);
    this.topDownCamera.position.set(pos.x, ground + 280, pos.z + 0.01);
    this.topDownCamera.up.set(0, 0, -1);
    this.topDownCamera.lookAt(pos.x, ground, pos.z);
  }

  /** Minimap, area tracking and area titles (campus only, while walking or riding). */
  private updateCampusHud(deltaSeconds: number): void {
    if (!this.areaTracker || !this.miniMap) return;
    const p = this.player.getPosition();
    const entered = this.areaTracker.update(p.x, p.z, deltaSeconds);
    if (entered) this.hud.showAreaTitle(entered.title, entered.subtitle);
    this.miniMap.setPlace(this.areaTracker.getCurrent()?.title ?? CAMPUS_FALLBACK_PLACE);
    this.miniMap.update({ x: p.x, z: p.z, yaw: this.player.getYaw() }, this.cameraRig.getYaw());
  }

  private toggleMap(): void {
    if (!this.campusMap) return;
    this.mapOpen = this.campusMap.toggle();
    this.miniMap?.setVisible(!this.mapOpen && this.screen === 'playing');
    if (this.mapOpen) {
      this.input.setEnabled(false);
      document.exitPointerLock?.();
      this.hud.setPointerHintVisible(false);
      const p = this.player.getPosition();
      this.campusMap.setPlayer({ x: p.x, z: p.z, yaw: this.player.getYaw() });
    } else if (this.screen === 'playing' && !this.topDown) {
      this.input.setEnabled(true);
      this.lockPointer();
    }
  }

  private cameraObstacles() {
    return this.world.cameraObstacles(this.player.getPosition(), this.cameraRig.config.maxDistance + 2);
  }

  private startPlaying(): void {
    performance.mark('psu:play');
    this.awaitingControl = true;
    // Inside the Play click, so the browser lets the audio start.
    this.ambience.start();
    this.screen = 'playing';
    this.hud.setScreen('playing');
    this.player.reset();
    this.cameraRig.setYaw(this.player.getYaw());
    // Restore the default over-shoulder pitch so Play is not stuck from free-look.
    this.cameraRig.setPitch(0.05);
    if (this.topDown) {
      this.input.setEnabled(false);
      this.syncTopDownCamera();
    } else {
      this.input.setEnabled(true);
      this.cameraRig.snapToPlayer(this.player, this.cameraObstacles());
      this.lockPointer();
    }
    this.lastTimeMs = null;
    if (this.touchMode && !this.touchHintShown) {
      this.touchHintShown = true;
      this.syncTouchControls();
      this.touch?.showHint();
    }
  }

  private pause(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.input.setEnabled(false);
    this.hud.setScreen('paused');
  }

  private resume(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'playing';
    this.hud.setScreen('playing');
    this.lastTimeMs = null;
    this.applyCampusTime(true);
    if (this.mapOpen) return;
    if (this.topDown) {
      this.input.setEnabled(false);
      this.syncTopDownCamera();
    } else {
      this.input.setEnabled(true);
      this.lockPointer();
    }
  }

  private returnToTitle(): void {
    this.screen = 'title';
    this.mapOpen = false;
    this.campusMap?.setOpen(false);
    this.input.setEnabled(false);
    this.player.reset();
    this.cameraRig.setMode('third');
    this.player.setFirstPersonVisible(false);
    this.cameraRig.setYaw(this.player.getYaw());
    this.composeTitleCamera();
    this.hud.setPointerHintVisible(false);
    this.hud.setScreen('title');
  }

  private openSettings(): void {
    this.previousScreen = this.screen;
    this.screen = 'settings';
    this.input.setEnabled(false);
    this.hud.setScreen('settings');
  }

  private closeOverlay(): void {
    if (this.screen === 'customize') {
      saveLook(this.look);
      this.player.reset();
      this.screen = 'title';
      this.hud.setScreen('title');
      return;
    }
    if (this.previousScreen === 'paused') {
      this.screen = 'paused';
      this.hud.setScreen('paused');
      return;
    }
    if (this.previousScreen === 'playing') {
      this.resumeFromOverlay();
      return;
    }
    this.screen = 'title';
    this.hud.setScreen('title');
  }

  private resumeFromOverlay(): void {
    this.screen = 'playing';
    this.hud.setScreen('playing');
    this.lastTimeMs = null;
    if (!this.mapOpen && !this.topDown) {
      this.input.setEnabled(true);
      this.lockPointer();
    }
  }

  /** Frame timing for checks (debug API frameStats). */
  private frameLog: { cpu: number[]; interval: number[]; last: number | null } | null = null;
  private firstFrameMarked = false;
  private awaitingControl = false;

  private tick(timeMs: number): void {
    if (this.disposed) return;
    const tickStart = performance.now();

    const deltaSeconds =
      this.lastTimeMs === null
        ? 0
        : Math.min(0.05, Math.max(0, (timeMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = timeMs;

    if (this.trailer) {
      // Trailer mode runs its own script; none of the game's screens tick.
      this.worldClock = timeMs / 1000;
      this.trailer.frame(performance.now(), deltaSeconds);
      this.animationFrame = requestAnimationFrame(this.tick);
      return;
    }

    if (this.screen === 'playing' && !this.mapOpen) {
      const snapshot = this.input.beginFrame();
      if (snapshot.escapePressed) {
        this.pause();
      } else if (!this.topDown) {
        if (snapshot.pointerLocked) {
          this.cameraRig.applyMouseDelta(snapshot.mouseDeltaX, snapshot.mouseDeltaY);
        }
        const touchYaw = snapshot.touchLookYaw ?? 0;
        const touchPitch = snapshot.touchLookPitch ?? 0;
        if (touchYaw !== 0 || touchPitch !== 0) this.cameraRig.applyLookRadians(touchYaw, touchPitch);
        if (snapshot.wheelDelta !== 0 && this.cameraRig.getMode() === 'third') {
          this.cameraRig.adjustDistance(snapshot.wheelDelta * 0.01);
          this.settings.cameraDistance = this.cameraRig.getDistance();
          saveSettings(this.settings);
        }
        this.player.update(
          deltaSeconds,
          snapshot,
          this.cameraRig.getYaw(),
          this.world.getFootprints(),
          this.world.getCollisionIndex(),
        );
        this.followBikeWithCamera(
          deltaSeconds,
          (snapshot.pointerLocked ? Math.abs(snapshot.mouseDeltaX) : 0) +
            // A touch drag holds off the swing-behind like a mouse turn does.
            Math.abs(touchYaw) / Math.max(1e-6, this.settings.mouseSensitivity),
        );
        this.cameraRig.update(deltaSeconds, this.player, this.cameraObstacles());
        if (this.crowd) {
          const p = this.player.getPosition();
          this.crowd.update(deltaSeconds, this.cameraRig.camera, { x: p.x, y: p.y, z: p.z });
        }
        this.hud.setPointerHintVisible(!snapshot.pointerLocked && !this.touchMode);
        this.hud.setCompassYaw(this.player.getYaw());
        this.updateCampusHud(deltaSeconds);
        this.applyCampusTime();
        this.stepSkyBuild();
        this.hud.updateFps(deltaSeconds);
        this.detailTick += 1;
        if (this.detailTick % 15 === 0) {
          const p = this.player.getPosition();
          this.world.applyDetailDistances(
            DETAIL_BY_QUALITY[this.activePreset],
            { x: p.x, z: p.z },
          );
        }
      } else {
        if (!this.freeLook) this.syncTopDownCamera();
        this.hud.setPointerHintVisible(false);
        this.hud.updateFps(deltaSeconds);
      }
    } else if (this.screen === 'playing' && this.mapOpen) {
      this.hud.setPointerHintVisible(false);
      const p = this.player.getPosition();
      this.campusMap?.setPlayer({ x: p.x, z: p.z, yaw: this.player.getYaw() });
      this.hud.updateFps(deltaSeconds);
    } else if (this.screen === 'title' || this.titleBackdrop()) {
      this.titleTime += deltaSeconds;
      this.composeTitleCamera();
    } else if (this.screen === 'customize') {
      this.titleTime += deltaSeconds;
      this.composeCustomizeCamera();
    } else if (!this.topDown) {
      this.cameraRig.update(deltaSeconds, this.player, this.cameraObstacles());
    } else if (!this.freeLook) {
      this.syncTopDownCamera();
    }

    const camera =
      this.screen === 'title' || this.screen === 'customize' || this.titleBackdrop()
        ? this.titleCamera
        : this.topDown
          ? this.topDownCamera
          : this.cameraRig.camera;
    this.syncTouchControls();
    this.followSunFor(camera);
    if (camera === this.titleCamera && ++this.detailTick % 30 === 0) {
      // Flyover: draw detail around the landmark being shown, not the player.
      this.world.applyDetailDistances(DETAIL_BY_QUALITY[this.activePreset], {
        x: camera.position.x,
        z: camera.position.z,
      });
    }
    if (this.screen === 'playing' || this.screen === 'title') this.tickAutoQuality(deltaSeconds);
    if (this.crowd) {
      this.crowd.group.visible = this.screen === 'playing' && this.crowd.isEnabled();
      if (this.screen !== 'playing') this.crowd.warm();
    }
    this.updateWorldAround(camera, timeMs / 1000);
    this.tickAmbience();
    const feet = this.player.getPosition();
    const radius = this.player.isRiding() ? 1.05 : 0.74;
    LIGHTING.uFootContact.value.set(feet.x, feet.y, feet.z, camera === this.titleCamera ? -1 : radius);
    this.renderer.render(this.world.scene, camera);
    if (!this.firstFrameMarked) {
      this.firstFrameMarked = true;
      performance.mark('psu:first-frame');
    }
    if (this.awaitingControl && this.screen === 'playing') {
      this.awaitingControl = false;
      performance.mark('psu:first-controllable');
    }
    if (this.frameLog) {
      const log = this.frameLog;
      log.cpu.push(performance.now() - tickStart);
      if (log.last !== null) log.interval.push(timeMs - log.last);
      log.last = timeMs;
    }
    this.animationFrame = requestAnimationFrame(this.tick);
  }

  private touchRiding = false;

  /** Touch controls show only while walking or riding in touch mode. */
  private syncTouchControls(): void {
    if (!this.touch) return;
    this.touch.setVisible(this.touchMode && this.screen === 'playing' && !this.mapOpen && !this.topDown);
    const riding = this.player.isRiding();
    if (riding !== this.touchRiding) {
      this.touchRiding = riding;
      this.touch.setRiding(riding);
    }
  }

  /**
   * Ambience is heard while playing (and in Settings opened from play, so
   * volume changes can be heard); paused, title and customise are silent.
   */
  private tickAmbience(): void {
    const s = this.screen;
    this.ambience.setActive(s === 'playing' || (s === 'settings' && this.previousScreen === 'playing'));
    this.ambience.setSunElevation(this.lastLighting?.elevationDeg ?? 30);
    this.ambience.update();
  }

  /** NPC students (off with ?npcs=0, or from the debug API). */
  private crowd: NpcCrowd | null = null;
  private crowdBuildMs = 0;

  private npcsWanted(): boolean {
    return this.worldData !== null && new URLSearchParams(window.location.search).get('npcs') !== '0';
  }

  private async loadStudentAvatar(): Promise<void> {
    try {
      const wantNpcs = this.npcsWanted();
      const [assets, female] = await Promise.all([
        loadSkinnedStudentAssets(),
        // Women in the crowd; without the model the crowd is men only.
        wantNpcs && !useClassicBody()
          ? loadNpcFemaleBody().catch((error: unknown) => {
              console.warn('[Game] female NPC model unavailable', error);
              return null;
            })
          : null,
      ]);
      if (this.disposed) return;
      // The crowd copies the assets before the player's build edits them.
      const npcTemplate = wantNpcs ? makeNpcTemplate(assets, female) : null;
      const student = new SkinnedStudent(assets, 1.72);
      student.setLook(this.look);
      this.student = student;
      this.player.attachSkinnedAvatar(student);
      performance.mark('psu:avatar-ready');
      if (npcTemplate && this.worldData && student.modelled) {
        const t0 = performance.now();
        this.crowd = createCampusCrowd(npcTemplate, this.world, this.worldData.paths, {
          ...DEFAULT_LIMITS,
          max: NPC_MAX[this.activePreset],
          corridor: NPC_CORRIDOR[this.activePreset],
        });
        this.crowdBuildMs = performance.now() - t0;
        const crowd = this.crowd;
        this.player.setBlockers((x, z, y) => crowd.bodiesNear(x, z, y));
        this.crowd.group.visible = this.screen === 'playing';
        this.world.scene.add(this.crowd.group);
        performance.mark('psu:crowd-ready');
      }
    } catch (error) {
      console.warn('[Game] student avatar unavailable; keeping fallback rig', error);
    } finally {
      this.avatarSettled = true;
    }
  }

  // ── Trailer mode (?trailer=1; all scripting lives in src/trailer/) ─────────
  private trailer: Trailer | null = null;
  private trailerSkies: Array<{ hour: number; env: THREE.Texture | null; bg: THREE.Scene['background']; dispose: () => void }> = [];
  private avatarSettled = false;
  private worldClock = 0;

  private startTrailer(): void {
    this.input.setEnabled(false);
    if (new URLSearchParams(window.location.search).get('avatar') === 'stylized') this.avatarSettled = true;
    if (TRAILER_DATE) {
      const [y, m, d] = TRAILER_DATE.split('-').map(Number);
      this.clockOverride = new Date(y!, (m ?? 1) - 1, d ?? 1, 12);
    }
    this.player.reset();
    this.trailer = new Trailer({
      ready: () => this.avatarSettled,
      ground: (x, z) => this.world.sampleGround(x, z),
      bakeSkies: (hours) => {
        for (const sky of this.trailerSkies) sky.dispose();
        this.trailerSkies = [];
        for (const hour of hours) {
          this.campusTime.setPreview(hour);
          this.lastLightApply = -Infinity;
          this.applyCampusTime(true);
          const scene = this.world.scene;
          this.trailerSkies.push({ hour, env: scene.environment, bg: scene.background, dispose: this.skyDispose ?? (() => {}) });
          // The baked domes belong to the trailer now, not the live sky.
          this.skyDispose = null;
        }
        // No live sky rebuilds during the take (they hitch); only baked swaps.
        this.lastSkyApply = Infinity;
      },
      setHour: (hour) => {
        this.campusTime.setPreview(hour);
        this.lastLightApply = -Infinity;
        this.applyCampusTime(false);
        let best = this.trailerSkies[0];
        for (const sky of this.trailerSkies) if (Math.abs(sky.hour - hour) < Math.abs(best!.hour - hour)) best = sky;
        if (best) {
          this.world.scene.environment = best.env;
          this.world.scene.background = best.bg;
        }
      },
      ride: (dt, x, z, yaw, speed, lean) => this.player.scriptRide(dt, x, z, yaw, speed, lean),
      stepWorld: (dt, camera, detailAt, crowd) => {
        if (this.crowd) {
          this.crowd.group.visible = crowd && this.crowd.isEnabled();
          if (crowd && dt > 0) {
            const p = this.player.getPosition();
            this.crowd.update(dt, camera, { x: p.x, y: p.y, z: p.z });
          }
        }
        if (++this.detailTick % 6 === 0) this.world.applyDetailDistances(DETAIL_BY_QUALITY.high, detailAt);
        this.followSunFor(camera);
        this.stepSkyBuild();
        this.updateWorldAround(camera, this.worldClock);
      },
      warmCrowd: (at, seconds) => {
        const crowd = this.crowd;
        if (!crowd) return;
        crowd.setLimits(TRAILER_CROWD);
        while (crowd.warm()) {
          /* build the pooled students up front */
        }
        // A camera looking straight up sees nothing, so students may spawn anywhere.
        const blind = new THREE.PerspectiveCamera(10, 1, 0.5, 2);
        blind.position.set(at.x, this.world.sampleGround(at.x, at.z) + 2, at.z);
        blind.lookAt(at.x, blind.position.y + 10, at.z);
        blind.updateMatrixWorld(true);
        const y = this.world.sampleGround(at.x, at.z);
        for (let t = 0; t < seconds; t += 0.1) crowd.update(0.1, blind, { x: at.x, y, z: at.z });
      },
      render: (camera) => this.renderer.render(this.world.scene, camera),
    });
  }

  /** Trailer: High preset, full device resolution and a sharper sun shadow. */
  private applyTrailerQuality(): void {
    this.applyPreset('high', 1);
    this.crowd?.setLimits(TRAILER_CROWD);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, TRAILER_RENDER.maxPixelRatio));
    const sun = this.world.getSun();
    const size = TRAILER_RENDER.shadowMapSize;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
  }

  /** Walking camera distance, restored when getting off the bike. */
  private walkCameraDistance: number | null = null;
  /** Seconds since the mouse last turned the camera (riding). */
  private mouseIdle = 0;

  /** B: get on or off the bike; the camera pulls back while riding. */
  private toggleBike(): boolean {
    const riding = this.player.toggleBike();
    if (riding) {
      this.walkCameraDistance = this.cameraRig.getDistance();
      this.cameraRig.setDistance(Math.max(this.walkCameraDistance + 1.8, 7.2));
      this.mouseIdle = 1;
    } else if (this.walkCameraDistance !== null) {
      this.cameraRig.setDistance(this.walkCameraDistance);
      this.walkCameraDistance = null;
    }
    return riding;
  }

  /**
   * Riding: swing the camera in behind the bike when the mouse is left alone,
   * faster at speed, so steering with A/D keeps the road ahead in view.
   */
  private followBikeWithCamera(dt: number, mouseMove: number): void {
    if (!this.player.isRiding() || this.cameraRig.getMode() !== 'third') return;
    this.mouseIdle = mouseMove > 0.5 ? 0 : this.mouseIdle + dt;
    if (this.mouseIdle < 0.8) return;
    const speed = Math.abs(this.player.getBikeSpeed());
    const rate = 0.6 + Math.min(1, speed / 6) * 2.4;
    this.cameraRig.setYaw(dampAngle(this.cameraRig.getYaw(), this.player.getYaw(), rate, dt));
  }

  private readonly grassFwd = new THREE.Vector3();
  /** Grass patch centred a little ahead of the camera, where it is seen. */
  private timeOfDay = 16.5;
  /** The one clock the HUD and the lighting share. */
  private clockOverride: Date | null = null;
  private readonly campusTime = new CampusTime(() => this.clockOverride ?? new Date());
  private lastLighting: CampusLighting | null = null;
  private isCampus = false;
  private lastLightApply = -Infinity;
  private lastSkyApply = -Infinity;
  private lastSkyElevation = NaN;
  private skyBuild: SkyBuilder | null = null;

  private readonly onVisibility = (): void => {
    // A phone sent to the home screen comes back paused, not walking.
    if (document.hidden && this.touchMode && this.screen === 'playing' && !this.mapOpen) this.pause();
    // Back from a background tab: catch up at once.
    if (document.visibilityState === 'visible') this.applyCampusTime(true);
  };

  /** Hold a preview hour (N, Settings, debug). The HUD clock shows the same time, marked Preview. */
  setTimeOfDay(hour: number): void {
    this.campusTime.setPreview(hour);
    this.applyCampusTime(true);
  }

  /** Back to the real State College clock. */
  setLiveTime(): void {
    this.campusTime.setLive();
    this.applyCampusTime(true);
  }

  /**
   * Light the campus for the shared clock: sun and moon, shadows, fog and
   * lamp glow every few seconds; the sky dome and environment (a PMREM
   * rebuild) when the sun has moved enough to see, or at once when forced.
   */
  applyCampusTime(force = false): void {
    if (!this.isCampus) return;
    const nowMs = performance.now();
    if (!force && nowMs - this.lastLightApply < 4000) return;
    this.lastLightApply = nowMs;
    const l = campusLightingAt(this.campusTime.now());
    this.lastLighting = l;
    const s = l.sample;
    this.timeOfDay = l.local.hour;
    this.hud?.setTimeOfDay(this.campusTime.getPreviewHour() ?? 'live');
    this.campusClock?.refresh();
    this.world.applyTimeOfDay(s);
    this.renderer.toneMappingExposure = s.exposure;
    const params = {
      sunDir: s.sunDir,
      colors: { top: s.skyTop, mid: s.skyMid, horizon: s.horizon, horizonSun: s.horizonSun, sun: s.sunColor, night: s.night },
    };
    if (force) {
      // A jump (load, resume, tab back, preview): rebuild at once.
      this.skyBuild = null;
      this.lastSkyApply = nowMs;
      this.lastSkyElevation = l.elevationDeg;
      this.skyDispose?.();
      this.skyDispose = installCampusSky(this.renderer, this.world.scene, params);
      return;
    }
    // Live drift: once the sun has moved enough to see, rebuild over a few frames.
    const moved = !(Math.abs(l.elevationDeg - this.lastSkyElevation) < 0.4);
    if (!this.skyBuild && moved && nowMs - this.lastSkyApply > 30000) {
      this.skyBuild = new SkyBuilder(params);
      this.lastSkyElevation = l.elevationDeg;
    }
  }

  /** Advance a sky rebuild started by live drift (a band of rows per frame). */
  private stepSkyBuild(): void {
    if (!this.skyBuild) return;
    const tex = this.skyBuild.step(SKY_ROWS_PER_FRAME);
    if (!tex) return;
    const params = this.skyBuild.params;
    this.skyBuild = null;
    this.lastSkyApply = performance.now();
    this.skyDispose?.();
    this.skyDispose = installCampusSky(this.renderer, this.world.scene, params, tex);
  }

  private updateWorldAround(camera: THREE.Camera, timeSeconds: number): void {
    camera.getWorldDirection(this.grassFwd);
    this.grassFwd.y = 0;
    if (this.grassFwd.lengthSq() < 1e-6) this.grassFwd.set(0, 0, -1);
    this.grassFwd.normalize();
    const ahead = this.topDown ? 0 : 9;
    this.world.update(
      camera.position.x + this.grassFwd.x * ahead,
      camera.position.z + this.grassFwd.z * ahead,
      timeSeconds,
    );
  }

  private readonly sunFwd = new THREE.Vector3();
  /** Centre sun shadows a little ahead of the view so what is seen is shadowed. */
  private followSunFor(camera: THREE.Camera): void {
    camera.getWorldDirection(this.sunFwd);
    this.sunFwd.y = 0;
    if (this.sunFwd.lengthSq() < 1e-6) this.sunFwd.set(0, 0, -1);
    this.sunFwd.normalize();
    const ahead = this.topDown ? 0 : 70;
    const x = camera.position.x + this.sunFwd.x * ahead;
    const z = camera.position.z + this.sunFwd.z * ahead;
    this.world.followSun(x, this.world.sampleGround(x, z), z);
  }

  dispose(): void {
    this.trailer?.dispose();
    for (const sky of this.trailerSkies) sky.dispose();
    this.disposed = true;
    cancelAnimationFrame(this.animationFrame);
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('click', this.onCanvasClick);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointerdown', this.onFirstTouch, { capture: true });
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.touch?.dispose();
    this.campusMap?.dispose();
    this.miniMap?.dispose();
    this.campusClock?.dispose();
    this.input.dispose();
    this.player.disposeVisual();
    this.skyDispose?.();
    this.world.dispose();
    this.renderer.dispose();
  }
}
