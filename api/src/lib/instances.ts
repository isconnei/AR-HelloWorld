// Lee las instancias desde la copia del servidor (api/instances, generada por scripts/copy-instances.mjs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ServerInstance {
  id: string;
  placeName: string;
  avatarName: string;
  species?: string;
  personality: string;
  ai: { enabled: boolean; maxTurns: number };
  /** Respuestas del guion: datos que la IA puede usar para no contradecir al guion. */
  facts: string[];
}

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const DEFAULT_MAX_TURNS = 12;

const cache = new Map<string, ServerInstance | null>();
/** dist/src/lib → api/instances */
let instancesDir = join(__dirname, '..', '..', '..', 'instances');

/** Solo para pruebas. */
export function setInstancesDir(dir: string): void {
  instancesDir = dir;
  cache.clear();
}

export function getInstance(id: string): ServerInstance | null {
  if (!SLUG.test(id) || id.length > 60) return null;
  if (cache.has(id)) return cache.get(id)!;
  let instance: ServerInstance | null = null;
  try {
    const raw = JSON.parse(readFileSync(join(instancesDir, `${id}.json`), 'utf8'));
    if (raw.schemaVersion === 1 && raw.id === id && typeof raw.personality === 'string') {
      const maxTurns = Number(raw.ai?.maxTurns);
      instance = {
        id,
        placeName: String(raw.placeName ?? ''),
        avatarName: String(raw.avatar?.name ?? ''),
        species: raw.avatar?.species,
        personality: raw.personality,
        ai: {
          enabled: raw.ai?.enabled === true,
          maxTurns: Number.isInteger(maxTurns) && maxTurns > 0 ? Math.min(maxTurns, 30) : DEFAULT_MAX_TURNS,
        },
        facts: Array.isArray(raw.script?.faq) ? raw.script.faq.map((f: { answer?: unknown }) => String(f.answer ?? '')).filter(Boolean) : [],
      };
    }
  } catch {
    instance = null;
  }
  cache.set(id, instance);
  return instance;
}
