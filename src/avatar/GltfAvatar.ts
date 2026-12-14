import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarBody, type FlightMotion } from './AvatarBody';

export interface GltfAvatarOptions {
  /** Dirección del .glb (relativa a la app o absoluta). */
  url: string;
  /** Largo del pájaro de pico a cola, en metros (escala el modelo). */
  lengthMeters: number;
  /** Giro del modelo (grados) alrededor del eje vertical; 0 = el pico mira al usuario (+Z). */
  yawOffsetDeg: number;
  /** Velocidad del aleteo (timeScale del clip) con el pájaro quieto frente al usuario. */
  flapSpeed: number;
}

/**
 * Clips que el avatar sabe usar, por nombre. Si el .glb no trae uno, se usa el movimiento simulado.
 * "aleteo_camara_lenta" es el aleteo del modelo T05 v2 (8 s, en cámara lenta a propósito).
 */
const CLIP_NAMES = {
  flap: ['vuelo_aleteo', 'aleteo_camara_lenta'],
  glide: ['vuelo_planeo'],
  arrive: ['llegada'],
  greet: ['saludo'],
  talk: ['hablar'],
  think: ['pensar'],
  blink: ['parpadeo'],
  leave: ['despedida'],
} as const;
type ClipRole = keyof typeof CLIP_NAMES;
/** Clips que se reproducen una vez y se mezclan encima del aleteo. */
type OneShotRole = 'arrive' | 'greet' | 'leave' | 'blink';

const DEG = THREE.MathUtils.DEG2RAD;
/** Con el esfuerzo máximo (persiguiéndote) aletea hasta un 50 % más rápido. */
const EFFORT_SPEEDUP = 0.5;
/** El saludo simulado acelera el aleteo un 60 % durante 1,6 s. */
const GREET_SPEEDUP = 0.6;
const GREET_SECONDS = 1.6;

let sharedDraco: DRACOLoader | null = null;
function dracoLoader(): DRACOLoader {
  if (!sharedDraco) {
    // El decodificador se sirve desde la propia app (public/draco), no desde un CDN: así funciona sin red.
    sharedDraco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`).setDecoderConfig({ type: 'wasm' });
  }
  return sharedDraco;
}

/**
 * Avatar cargado desde un .glb, con esqueleto y animaciones (primero: el martín pescador de T05).
 *
 * Capas, de afuera hacia adentro:
 *   root      → la mueve y orienta el seguimiento (+Z mira al usuario) e inclina en las curvas.
 *   motion    → movimientos de cuerpo entero simulados: vaivén, sacudón al saludar, cabeceo al hablar.
 *   container → escala (lengthMeters) y giro (yawOffsetDeg). Es un SkinnedMesh: no se toca la malla.
 *   offset    → centra el modelo en el origen.
 *   gltf.scene
 * Encima del clip de aleteo, la cabeza (hueso "cabeza") se ladea al pensar y cabecea al hablar.
 */
export class GltfAvatar extends AvatarBody {
  /** Velocidad del aleteo (timeScale), ajustable en vivo desde el modo debug. */
  flapSpeed: number;
  readonly clipNames: string[];

  private readonly motion = new THREE.Group();
  private readonly container = new THREE.Group();
  private readonly offset = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<ClipRole, THREE.AnimationAction>();
  private readonly head: THREE.Object3D | null;
  private _yawOffsetDeg = 0;
  private _lengthMeters = 0.3;
  /** Largo del modelo sin escalar (unidades del .glb), medido sobre la envolvente del aleteo. */
  private readonly modelLength: number;

  private greetTime = -1;
  private talkBlend = 0;
  private thinkBlend = 0;
  private glideBlend = 0;
  private gliding = false;
  private nextBlink = 3;

  // Temporales para no crear objetos en cada frame.
  private readonly qRoot = new THREE.Quaternion();
  private readonly qParent = new THREE.Quaternion();
  private readonly qHead = new THREE.Quaternion();
  private readonly qExtra = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();

  static async load(options: GltfAvatarOptions): Promise<GltfAvatar> {
    const loader = new GLTFLoader().setDRACOLoader(dracoLoader());
    const gltf = await loader.loadAsync(options.url);
    return new GltfAvatar(gltf, options);
  }

  private constructor(
    private readonly gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] },
    options: GltfAvatarOptions,
  ) {
    super();
    this.flapSpeed = options.flapSpeed;
    const scene = gltf.scene;

    scene.traverse((object) => {
      if ((object as THREE.SkinnedMesh).isSkinnedMesh) {
        // La caja del SkinnedMesh es la de la pose de reposo; con las alas en movimiento podría
        // "desaparecer" en el borde de la pantalla. Es un solo objeto: no vale la pena recortarlo.
        object.frustumCulled = false;
      }
    });
    this.head = scene.getObjectByName('cabeza') ?? null;

    this.mixer = new THREE.AnimationMixer(scene);
    this.clipNames = gltf.animations.map((clip) => clip.name);
    for (const role of Object.keys(CLIP_NAMES) as ClipRole[]) {
      const clip = CLIP_NAMES[role].map((name) => THREE.AnimationClip.findByName(gltf.animations, name)).find(Boolean);
      if (clip) this.actions.set(role, this.mixer.clipAction(clip));
    }
    // Si no hay ningún clip conocido pero el .glb trae alguno, se usa el primero como aleteo.
    if (!this.actions.has('flap') && gltf.animations[0]) this.actions.set('flap', this.mixer.clipAction(gltf.animations[0]));

    for (const [role, action] of this.actions) {
      if (role === 'arrive' || role === 'greet' || role === 'leave' || role === 'blink') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = false;
      } else {
        // Bucles: siempre corriendo; su peso decide cuánto se ven.
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.setEffectiveWeight(role === 'flap' ? 1 : 0);
        action.play();
      }
    }

    // Centrar sobre la envolvente del aleteo (no solo la pose de reposo, que tiene las alas arriba).
    const box = this.measure(scene);
    const center = box.getCenter(new THREE.Vector3());
    this.modelLength = Math.max(0.001, box.max.z - box.min.z);
    this.offset.position.copy(center).negate();
    this.offset.add(scene);
    this.container.add(this.offset);
    this.motion.add(this.container);
    this.root.add(this.motion);

    this.lengthMeters = options.lengthMeters;
    this.yawOffsetDeg = options.yawOffsetDeg;
  }

  get yawOffsetDeg(): number {
    return this._yawOffsetDeg;
  }
  set yawOffsetDeg(value: number) {
    this._yawOffsetDeg = value;
    this.container.rotation.y = value * DEG;
  }

  get lengthMeters(): number {
    return this._lengthMeters;
  }
  set lengthMeters(value: number) {
    this._lengthMeters = value;
    this.container.scale.setScalar(value / this.modelLength);
  }

  /** true si el .glb trae un clip de aleteo (los modelos rígidos, como el v3, no traen ninguno). */
  get hasFlapClip(): boolean {
    return this.actions.has('flap');
  }

  /** Qué clips del .glb se están usando (para el panel debug). */
  get usedClips(): string {
    return [...this.actions].map(([role, action]) => `${role}=${action.getClip().name}`).join(', ') || 'ninguno';
  }

  greet(): void {
    this.greetTime = 0;
    this.playOnce('greet');
  }

  arrive(): void {
    this.gliding = false;
    this.playOnce('arrive');
  }

  leave(): void {
    // Sin clip de despedida, se aleja planeando (si el .glb trae "vuelo_planeo").
    if (!this.playOnce('leave')) this.gliding = true;
  }

  update(dt: number, time: number, motion: FlightMotion): void {
    this.talkBlend = moveTowards(this.talkBlend, this.talking ? 1 : 0, dt * 4);
    this.thinkBlend = moveTowards(this.thinkBlend, this.thinking ? 1 : 0, dt * 3);
    this.glideBlend = moveTowards(this.glideBlend, this.gliding && this.actions.has('glide') ? 1 : 0, dt * 2);

    // Saludo simulado (sacudón + aleteo más rápido) si no hay clip "saludo".
    let greet = 0;
    if (this.greetTime >= 0) {
      this.greetTime += dt;
      const p = this.greetTime / GREET_SECONDS;
      greet = smoothstep(Math.min(1, p * 6)) * smoothstep(Math.min(1, (1 - p) * 4));
      if (p >= 1) this.greetTime = -1;
      if (this.actions.has('greet')) greet = 0;
    }

    this.updateClips(dt, motion.effort, greet);
    this.updateBody(time, greet);
    this.updateHead(time);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.gltf.scene);
    this.gltf.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
        material.dispose();
      }
    });
  }

  /** Pesos y velocidades de los clips, y avance del mezclador. */
  private updateClips(dt: number, effort: number, greet: number): void {
    // Clips de una vez (llegada, saludo, despedida, parpadeo): entran y salen suave encima del resto.
    let oneShot = 0;
    for (const role of ['arrive', 'greet', 'leave'] as OneShotRole[]) oneShot = Math.max(oneShot, this.oneShotWeight(role));
    this.actions.get('blink')?.setEffectiveWeight(this.oneShotWeight('blink'));
    for (const role of ['arrive', 'greet', 'leave'] as OneShotRole[]) this.actions.get(role)?.setEffectiveWeight(this.oneShotWeight(role));

    if (this.actions.has('blink')) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.playOnce('blink');
        this.nextBlink = THREE.MathUtils.randFloat(2, 6);
      }
    }

    const talk = this.actions.has('talk') ? this.talkBlend : 0;
    const think = this.actions.has('think') ? this.thinkBlend : 0;
    this.actions.get('talk')?.setEffectiveWeight(talk * (1 - oneShot));
    this.actions.get('think')?.setEffectiveWeight(think * (1 - oneShot));
    this.actions.get('glide')?.setEffectiveWeight(this.glideBlend * (1 - oneShot));
    const rest = Math.max(0, 1 - oneShot - Math.max(talk, think) - this.glideBlend);

    const flap = this.actions.get('flap');
    if (flap) {
      flap.setEffectiveWeight(rest);
      // Más rápido cuando te persigue o saluda; a la velocidad base cuando está quieto frente a ti.
      flap.timeScale = this.flapSpeed * (1 + EFFORT_SPEEDUP * effort) * (1 + GREET_SPEEDUP * greet);
    }
    this.mixer.update(dt);
  }

  /** Vaivén vertical y sacudón del saludo, sobre el cuerpo entero. */
  private updateBody(time: number, greet: number): void {
    // Modelo rígido (sin clips ni huesos, como el v3): que se note vivo moviendo el cuerpo entero,
    // con un vaivén vertical más marcado y un leve balanceo de alas y cabeceo, sin aleteo.
    const rigid = !this.hasFlapClip;
    const bob = rigid ? 0.018 * Math.sin(time * 1.6) + 0.006 * Math.sin(time * 3.7) : 0.012 * Math.sin(time * 1.3);
    this.motion.position.y = bob + 0.015 * greet * Math.abs(Math.sin(time * 9));
    const sway = rigid ? 5 * DEG * Math.sin(time * 1.1) + 2 * DEG * Math.sin(time * 2.3 + 1) : 0;
    const pitch = rigid ? 3 * DEG * Math.sin(time * 1.6 + 0.8) : 0;
    const shake = 10 * DEG * greet * Math.sin(time * 14);

    // Cabeceo del cuerpo al hablar (si no hay clip "hablar"); más marcado si no hay hueso de cabeza.
    const talkNod = this.actions.has('talk') ? 0 : (this.head ? 3 : 6) * DEG * this.talkBlend * Math.sin(time * 7);
    // Sin hueso "cabeza" ni clip "pensar", al pensar se ladea el cuerpo entero.
    const think = this.head || this.actions.has('think') ? 0 : this.thinkBlend;
    this.motion.rotation.set(talkNod + pitch - 6 * DEG * think, 12 * DEG * think, sway + shake + 14 * DEG * think, 'YXZ');
  }

  /** Cabeza encima del clip: ladeo al pensar y cabeceo al hablar, en ejes del avatar. */
  private updateHead(time: number): void {
    const head = this.head;
    if (!head || !head.parent) return;
    const think = this.actions.has('think') ? 0 : this.thinkBlend;
    const talk = this.actions.has('talk') ? 0 : this.talkBlend;
    if (think === 0 && talk === 0) return;

    // Rotación deseada en los ejes del avatar (X lado, Y arriba, Z hacia el usuario):
    // pensar = ladear la cabeza y mirar un poco hacia arriba; hablar = cabecear.
    const nod = 8 * DEG * talk * Math.sin(time * 7);
    this.euler.set(-12 * DEG * think + nod, 15 * DEG * think, 28 * DEG * think, 'YXZ');
    this.qExtra.setFromEuler(this.euler);

    // Pasarla al espacio local del hueso: nuevo = padre⁻¹ · (root · extra · root⁻¹) · cabeza_mundo.
    // (getWorldQuaternion actualiza las matrices de los padres, que el mezclador acaba de cambiar).
    this.root.getWorldQuaternion(this.qRoot);
    head.parent.getWorldQuaternion(this.qParent);
    head.getWorldQuaternion(this.qHead);
    this.qExtra.premultiply(this.qRoot).multiply(this.qRoot.invert());
    head.quaternion.copy(this.qParent.invert().multiply(this.qExtra).multiply(this.qHead));
  }

  /** Reproduce un clip de una vez desde el principio. Devuelve false si el .glb no lo trae. */
  private playOnce(role: OneShotRole): boolean {
    const action = this.actions.get(role);
    if (!action) return false;
    action.reset().play();
    return true;
  }

  /** Peso de un clip de una vez: entra en 0,2 s y sale en los últimos 0,3 s. */
  private oneShotWeight(role: OneShotRole): number {
    const action = this.actions.get(role);
    if (!action || !action.isRunning()) return 0;
    const duration = action.getClip().duration;
    return smoothstep(Math.min(action.time / 0.2, (duration - action.time) / 0.3));
  }

  /** Caja del modelo sin escalar: unión de 4 poses del aleteo (o la de reposo si no hay clip). */
  private measure(scene: THREE.Group): THREE.Box3 {
    const box = new THREE.Box3();
    const flap = this.actions.get('flap');
    const cycle = flap ? flap.getClip().duration / 2 : 0;
    const samples = flap ? [0, 0.25, 0.5, 0.75].map((f) => f * cycle) : [0];
    const meshBox = new THREE.Box3();
    for (const t of samples) {
      if (flap) this.mixer.setTime(t);
      scene.updateMatrixWorld(true);
      scene.traverse((object) => {
        const mesh = object as THREE.SkinnedMesh;
        if (!mesh.isMesh) return;
        if (mesh.isSkinnedMesh) mesh.computeBoundingBox();
        else mesh.geometry.computeBoundingBox();
        const local = mesh.isSkinnedMesh ? mesh.boundingBox : mesh.geometry.boundingBox;
        if (local) box.union(meshBox.copy(local).applyMatrix4(mesh.matrixWorld));
      });
    }
    this.mixer.setTime(0);
    return box;
  }
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  return Math.abs(target - current) <= maxDelta ? target : current + Math.sign(target - current) * maxDelta;
}

function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}
