import './style.css';
import type { AvatarBody } from './avatar/AvatarBody';
import { GltfAvatar } from './avatar/GltfAvatar';
import { createAvatar } from './avatar/createAvatar';
import { initMetrics, track } from './api';
import { config, params } from './config';
import { FlightFollower } from './flight';
import { Geofence, formatDistance, type FenceState } from './geofence';
import {
  applyPointOverride,
  clearPointOverride,
  loadInstance,
  savePointOverride,
  type GeoPoint,
  type InstanceConfig,
} from './instance';
import { DeviceOrientationTracker } from './orientation';
import {
  PermissionError,
  helpFor,
  requestCamera,
  requestLocation,
  requestMotionPermission,
  type ErrorHelp,
  type PermissionKind,
} from './permissions';
import { ArScene } from './scene';
import { OrientationTestObjects } from './testObjects';

const video = document.getElementById('camera') as HTMLVideoElement;
const canvas = document.getElementById('scene') as HTMLCanvasElement;
const startScreen = document.getElementById('start-screen')!;
const startButton = document.getElementById('start-button') as HTMLButtonElement;
const errorScreen = document.getElementById('error-screen')!;
const retryButton = document.getElementById('retry-button') as HTMLButtonElement;
const debugPanel = document.getElementById('debug')!;
const notice = document.getElementById('notice')!;
const noticeTitle = document.getElementById('notice-title')!;
const noticeDetail = document.getElementById('notice-detail')!;

const status = { motion: 'pendiente', camera: 'pendiente', location: 'pendiente' };

// La instancia se descarga mientras la persona lee la pantalla de inicio.
const instancePromise = loadInstance(config.instance);
instancePromise.catch(() => undefined); // el error se muestra al tocar "Comenzar"
// El avatar (y su .glb, si tiene) también se carga desde ya. Si el modelo falla, queda el procedural.
const avatarPromise = instancePromise.then((instance) => createAvatar(instance.avatar, config.size));
avatarPromise.catch(() => undefined);

let arScene: ArScene | null = null;
const orientation = new DeviceOrientationTracker();

startButton.addEventListener('click', onStart);
retryButton.addEventListener('click', () => window.location.reload());

function onStart(): void {
  // iOS: el permiso de movimiento debe pedirse aquí mismo, antes de cualquier await.
  const motion = requestMotionPermission();
  startButton.disabled = true;
  startButton.textContent = 'Preparando…';
  void runPermissionFlow(motion);
}

async function runPermissionFlow(motion: Promise<void>): Promise<void> {
  try {
    // Orden pedido: movimiento → cámara → ubicación.
    await motion;
    status.motion = 'ok';

    const stream = await requestCamera();
    await attachCamera(stream);
    status.camera = 'ok';

    await requestLocation();
    status.location = 'ok';
  } catch (error) {
    const kind: PermissionKind = error instanceof PermissionError ? error.kind : 'unsupported';
    if (kind === 'motion' || kind === 'camera' || kind === 'location') status[kind] = 'denegado';
    console.warn('[permisos]', error);
    showError(helpFor(kind));
    return;
  }

  let instance: InstanceConfig;
  let bird: AvatarBody;
  try {
    instance = await instancePromise;
    bird = await avatarPromise;
  } catch (error) {
    console.warn('[instancia]', error);
    showError({
      title: 'No encontramos este lugar',
      message: 'El enlace o el código QR apunta a un lugar que no existe o no se pudo cargar.',
      steps: ['Revisa tu conexión e inténtalo de nuevo.', 'Si escaneaste un QR, vuelve a escanearlo.'],
    });
    return;
  }

  startScreen.classList.add('hidden');
  startAr(instance, bird);
}

async function attachCamera(stream: MediaStream): Promise<void> {
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  video.classList.add('visible');
}

function startAr(instance: InstanceConfig, bird: AvatarBody): void {
  const ar = new ArScene(canvas);
  arScene = ar;
  const birdName = instance.avatar.name;

  // Métricas anónimas (T06): sin IP, sin ubicación y sin texto.
  initMetrics(instance.id, config.debug);
  track('sesion_iniciada', { avatar: bird instanceof GltfAvatar ? 'gltf' : 'procedural-kingfisher' });

  // La cámara virtual gira con el teléfono.
  orientation.start();
  ar.onFrame((dt) => orientation.apply(ar.camera, dt));

  // Objetos de prueba del paso 2 (solo con ?test=1).
  if (config.test) {
    const testObjects = new OrientationTestObjects(ar.scene);
    ar.onFrame((dt) => {
      if (orientation.hasData) testObjects.placeOnce(ar.camera);
      testObjects.update(dt);
    });
  }

  // El pájaro: oculto hasta que entras en la geocerca.
  bird.root.visible = false;
  ar.scene.add(bird.root);
  const follower = new FlightFollower(bird, ar.camera, {
    distance: config.distance ?? instance.avatar.distance ?? 0.85,
    smoothTime: config.lag,
    heightOffset: -0.06,
  });

  // Geocerca: un punto de prueba local (URL o botón del modo debug) reemplaza a los de la instancia.
  let override = applyPointOverride(instance, params);
  const geofence = new Geofence(override ? [override] : instance.points);
  /** Cambia el punto de prueba sin recargar la página (botones del modo debug). */
  function setOverride(point: GeoPoint | null, fix?: GeolocationPosition): void {
    override = point;
    geofence.setPoints(point ? [point] : instance.points);
    if (fix) geofence.handlePosition(fix);
    updateNotice();
  }

  /** Lo que la geocerca pide: que el pájaro esté presente o no. */
  let wantPresent = false;
  /** Lo que se ve: 'away' oculto, 'here' volando contigo, 'leaving' despidiéndose. */
  let presence: 'away' | 'here' | 'leaving' = 'away';

  geofence.onChange = (state: FenceState) => {
    wantPresent = state === 'inside';
    updateNotice();
  };
  geofence.onReading = () => updateNotice();
  geofence.onError = (error) => {
    if (error.code === error.PERMISSION_DENIED) {
      status.location = 'denegado';
      showError(helpFor('location'));
    } else {
      updateNotice();
    }
  };
  geofence.start();

  ar.onFrame((dt, time) => {
    // Llegada: hace falta una lectura del giroscopio para saber hacia dónde miras.
    if (wantPresent && presence !== 'here' && orientation.hasData) {
      follower.arrive(Math.random() < 0.5 ? -1 : 1);
      bird.arrive();
      bird.greet();
      bird.root.visible = true;
      presence = 'here';
      track('pajaro_aparecio');
    } else if (!wantPresent && presence === 'here') {
      bird.greet(); // aletazo de despedida
      follower.leave(Math.random() < 0.5 ? -1 : 1);
      bird.leave();
      presence = 'leaving';
    }
    if (presence === 'leaving' && (follower.leavingFor ?? 0) > 2.6) {
      bird.root.visible = false;
      presence = 'away';
    }
    if (presence === 'away') return;
    follower.update(dt, time);
    bird.update(dt, time, { effort: follower.currentEffort });
  });

  function updateNotice(): void {
    if (geofence.current === 'inside') {
      notice.classList.add('hidden');
      return;
    }
    const reading = geofence.last;
    const error = geofence.lastError;
    if (!override && instance.points.length === 0) {
      // Instancia publicada sin coordenadas (demo): el punto se fija en este teléfono.
      noticeTitle.textContent = 'Falta fijar el punto de prueba';
      noticeDetail.textContent = 'Abre el enlace con ?debug=1 y toca «Fijar punto aquí» donde quieras que aparezca el pájaro.';
    } else if (!reading) {
      noticeTitle.textContent = 'Buscando tu ubicación…';
      noticeDetail.textContent = error
        ? 'No hay señal de GPS. Prueba al aire libre, lejos de edificios altos.'
        : `En cuanto la tengamos, sabremos si ${birdName} anda cerca.`;
    } else {
      const toEdge = Math.max(0, reading.distance - reading.point.radius);
      noticeTitle.textContent = `${birdName} está en ${override ? reading.point.name : instance.placeName}`;
      noticeDetail.textContent = `Te faltan unos ${formatDistance(toEdge)} para llegar (${reading.point.name}).`;
    }
    notice.classList.remove('hidden');
  }
  updateNotice();

  ar.start();
  if (config.debug) {
    document.body.classList.add('debug');
    debugPanel.classList.remove('hidden');
    ar.onFrame((dt) => updateDebug(dt, geofence, () => override !== null, () => presence, bird));
    setupDebugActions(bird, geofence, instance.id, setOverride);
    if (bird instanceof GltfAvatar) setupModelTuning(bird);
  }
}

/** Botones para probar sin moverse ni chatear (solo con ?debug=1). */
function setupDebugActions(
  bird: AvatarBody,
  geofence: Geofence,
  instanceId: string,
  setOverride: (point: GeoPoint | null, fix?: GeolocationPosition) => void,
): void {
  const panel = document.getElementById('debug-actions')!;
  panel.classList.remove('hidden');
  panel.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest('button');
    if (!button) return;
    switch (button.dataset.action) {
      case 'greet':
        bird.greet();
        break;
      case 'talk':
        bird.talking = !bird.talking;
        button.classList.toggle('active', bird.talking);
        break;
      case 'think':
        bird.thinking = !bird.thinking;
        button.classList.toggle('active', bird.thinking);
        break;
      case 'simulate':
        geofence.setSimulated(!geofence.isSimulated);
        button.classList.toggle('active', geofence.isSimulated);
        break;
      case 'pin':
        void pinHere(button, geofence, instanceId, setOverride);
        break;
      case 'unpin':
        clearPointOverride(instanceId);
        setOverride(null);
        flash(button, 'Punto quitado');
        break;
    }
  });
}

/**
 * Controles del modelo GLB (solo con ?debug=1): velocidad del aleteo y giro del modelo, para
 * ajustarlos mirando el iPhone. Los valores no se guardan: anótalos y pásalos al JSON de la instancia.
 */
function setupModelTuning(bird: GltfAvatar): void {
  const panel = document.getElementById('model-tuning')!;
  panel.classList.remove('hidden');
  const bind = (id: string, initial: number, apply: (value: number) => void, format: (value: number) => string) => {
    const input = document.getElementById(id) as HTMLInputElement;
    const output = document.querySelector(`output[for="${id}"]`) as HTMLOutputElement;
    input.value = String(initial);
    output.value = format(initial);
    input.addEventListener('input', () => {
      const value = Number(input.value);
      apply(value);
      output.value = format(value);
    });
  };
  if (bird.hasFlapClip) bind('flap-speed', bird.flapSpeed, (v) => (bird.flapSpeed = v), (v) => v.toFixed(2));
  else document.getElementById('flap-speed')!.closest('label')!.classList.add('hidden'); // modelo sin aleteo
  bind('yaw-offset', bird.yawOffsetDeg, (v) => (bird.yawOffsetDeg = v), (v) => `${v}°`);
}

/**
 * "Fijar punto aquí": pide una lectura de GPS nueva y la guarda como punto de prueba (solo en este
 * teléfono). Sin recargar la página y sin alert(), que algunos navegadores de Android bloquean.
 * El radio crece con la imprecisión del GPS (30–100 m): en Android la primera lectura suele venir
 * de la red (±100 m o más) y, con un radio fijo de 30 m, la siguiente lectura caía fuera.
 */
async function pinHere(
  button: HTMLButtonElement,
  geofence: Geofence,
  instanceId: string,
  setOverride: (point: GeoPoint | null, fix?: GeolocationPosition) => void,
): Promise<void> {
  if (button.disabled) return;
  button.dataset.label ??= button.textContent ?? '';
  button.disabled = true;
  button.textContent = 'Buscando GPS…';
  let fix: GeolocationPosition | null = null;
  try {
    fix = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }),
    );
  } catch (error) {
    console.warn('[fijar punto]', error);
  }
  const lat = fix?.coords.latitude ?? geofence.last?.lat;
  const lon = fix?.coords.longitude ?? geofence.last?.lon;
  const accuracy = fix?.coords.accuracy ?? geofence.last?.accuracy ?? 30;
  button.disabled = false;
  if (lat === undefined || lon === undefined) {
    flash(button, 'Sin GPS, reintenta');
    return;
  }
  const radius = Math.round(Math.min(100, Math.max(30, accuracy)));
  const point: GeoPoint = { id: 'local', name: 'Punto de prueba', lat, lon, radius };
  savePointOverride(instanceId, point); // se guarda solo en este teléfono
  setOverride(point, fix ?? undefined);
  flash(button, `Fijado · r ${radius} m`);
}

/** Muestra un texto breve en el botón y luego vuelve al original. */
function flash(button: HTMLButtonElement, text: string): void {
  const original = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = original;
  button.textContent = text;
  window.setTimeout(() => (button.textContent = original), 2500);
}

let debugTimer = 0;
let orientationRate = 0;
function updateDebug(dt: number, geofence: Geofence, localPoint: () => boolean, presence: () => string, bird: AvatarBody): void {
  debugTimer += dt;
  if (debugTimer < 0.5 || !arScene) return;
  orientationRate = Math.round(orientation.takeEventCount() / debugTimer);
  debugTimer = 0;
  const { alpha, beta, gamma } = orientation.raw;
  const reading = geofence.last;
  const fenceState = { searching: 'buscando GPS', outside: 'fuera', inside: 'dentro' }[geofence.current];
  debugPanel.textContent = [
    `FPS ${arScene.fps} · pájaro: ${presence()}`,
    bird instanceof GltfAvatar
      ? `Modelo GLB · ${bird.hasFlapClip ? `aleteo ×${bird.flapSpeed.toFixed(2)}` : 'sin animación'} · giro ${bird.yawOffsetDeg}° · ${bird.lengthMeters.toFixed(2)} m`
      : 'Modelo procedural',
    `Movimiento: ${status.motion} · Cámara: ${status.camera} · Ubicación: ${status.location}`,
    orientation.hasData
      ? `Giroscopio ${orientationRate}/s · α ${alpha.toFixed(0)}° β ${beta.toFixed(0)}° γ ${gamma.toFixed(0)}°`
      : 'Giroscopio: sin datos todavía',
    reading
      ? `Punto: ${reading.point.name}${localPoint() ? ' (local)' : ''}${reading.point.pending ? ' (provisional)' : ''} · r ${reading.point.radius} m`
      : 'Punto: esperando GPS',
    reading
      ? `Distancia ${formatDistance(reading.distance)} · precisión ±${Math.round(reading.accuracy)} m`
      : geofence.lastError
        ? `GPS: error ${geofence.lastError.code} (${geofence.lastError.message})`
        : 'GPS: buscando…',
    `Geocerca: ${fenceState}${geofence.isSimulated ? ' (simulado)' : ''}`,
  ].join('\n');
}

function showError(help: ErrorHelp): void {
  document.getElementById('error-title')!.textContent = help.title;
  document.getElementById('error-message')!.textContent = help.message;
  const steps = document.getElementById('error-steps')!;
  steps.replaceChildren(
    ...help.steps.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }),
  );
  startScreen.classList.add('hidden');
  errorScreen.classList.remove('hidden');
}

// Aviso temprano si la página no es https (los permisos fallarían igual).
if (!window.isSecureContext) showError(helpFor('insecure'));
