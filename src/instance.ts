// Configuración de una instancia (un lugar con su avatar), cargada desde public/instances/<id>.json.

export interface GeoPoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Radio de la geocerca en metros (por defecto 30). */
  radius: number;
  /** Si existe, las coordenadas son provisionales y esto explica por qué. */
  pending?: string;
}

export interface FaqEntry {
  /** Id estable (para métricas y para migrar a tablas en la fase 2). */
  id: string;
  keywords: string[];
  answer: string;
  /** Se muestra como pregunta sugerida en el chat (wireframe 05 de T04). */
  suggested?: boolean;
  /** Texto del botón de pregunta sugerida. */
  question?: string;
}

/** Conversación libre con IA (T06). Sin este bloque, o con enabled false, solo responde el guion. */
export interface AiConfig {
  enabled: boolean;
  /** Preguntas por conversación con IA (por defecto 12); después responde el guion. */
  maxTurns?: number;
}

/** Avatar de la instancia. `type` elige la implementación de AvatarBody. */
export interface AvatarConfig {
  type: 'procedural-kingfisher' | 'gltf';
  name: string;
  species?: string;
  /** Distancia (m) a la que vuela frente al usuario. */
  distance?: number;
  /** procedural-kingfisher: tamaño respecto al real (17 cm). */
  size?: number;
  /** gltf: archivo .glb, relativo a public/ (por ejemplo "avatars/martin-pescador/x.glb"). */
  model?: string;
  /** gltf: largo de pico a cola, en metros. */
  lengthMeters?: number;
  /** gltf: giro del modelo en grados (0 = el pico mira al usuario). */
  yawOffsetDeg?: number;
  /** gltf: velocidad del clip de aleteo (timeScale). */
  flapSpeed?: number;
}

export interface InstanceConfig {
  /** Versión del formato de este JSON (schemas/instance.schema.json; para migrar después a PostgreSQL/PostGIS). */
  schemaVersion: 1;
  id: string;
  placeName: string;
  city?: string;
  /** Puede venir vacío: la instancia "demo" se publica sin coordenadas y el punto se fija en el teléfono. */
  points: GeoPoint[];
  avatar: AvatarConfig;
  ai?: AiConfig;
  /** System prompt de la IA (T06): solo lo lee /api/chat, desde su propia copia de la instancia. */
  personality: string;
  /** Guion sin conexión (paso 5). */
  script: {
    greeting: string[];
    farewell: string[];
    faq: FaqEntry[];
    fallback: string[];
  };
}

const DEFAULT_RADIUS = 30;

export async function loadInstance(id: string): Promise<InstanceConfig> {
  if (!/^[a-z0-9-]+$/i.test(id)) throw new Error(`Id de instancia no válido: ${id}`);
  const response = await fetch(`${import.meta.env.BASE_URL}instances/${id}.json`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`No se encontró la instancia "${id}" (${response.status}).`);
  const data = (await response.json()) as InstanceConfig;
  if (data.schemaVersion !== 1) throw new Error(`La instancia "${id}" usa un formato no soportado (schemaVersion ${data.schemaVersion}).`);
  if (!Array.isArray(data.points)) throw new Error(`La instancia "${id}" no tiene la lista de puntos.`);
  for (const point of data.points) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) throw new Error(`Punto sin coordenadas en "${id}".`);
    point.radius = Number.isFinite(point.radius) && point.radius > 0 ? point.radius : DEFAULT_RADIUS;
  }
  return data;
}

// --- Punto de prueba local ---------------------------------------------------------------------
// Para probar en casa sin escribir coordenadas en el repo: el botón "Fijar punto aquí" (modo debug)
// guarda un punto solo en este teléfono (localStorage). También se puede pasar por URL: ?lat=..&lon=..&r=..

const overrideKey = (instanceId: string) => `geofence-override:${instanceId}`;

export function applyPointOverride(instance: InstanceConfig, params: URLSearchParams): GeoPoint | null {
  const lat = Number(params.get('lat'));
  const lon = Number(params.get('lon'));
  if (params.has('lat') && params.has('lon') && Number.isFinite(lat) && Number.isFinite(lon)) {
    const radius = Number(params.get('r'));
    return { id: 'url', name: 'Punto de la URL', lat, lon, radius: radius > 0 ? radius : DEFAULT_RADIUS };
  }
  try {
    const saved = localStorage.getItem(overrideKey(instance.id));
    if (saved) return JSON.parse(saved) as GeoPoint;
  } catch {
    // Sin almacenamiento (modo privado): se usan los puntos de la instancia.
  }
  return null;
}

export function savePointOverride(instanceId: string, point: GeoPoint): void {
  try {
    localStorage.setItem(overrideKey(instanceId), JSON.stringify(point));
  } catch {
    // Ignorar: sin almacenamiento solo dura esta visita.
  }
}

export function clearPointOverride(instanceId: string): void {
  try {
    localStorage.removeItem(overrideKey(instanceId));
  } catch {
    // Ignorar.
  }
}
