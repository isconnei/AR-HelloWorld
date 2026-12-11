// T06 · Cliente del backend: conversación con IA (/api/chat) y métricas anónimas (/api/event).
// Todo es opcional: sin backend (GitHub Pages, sin red, instancia sin IA) la app sigue con el guion.
import type { InstanceConfig } from './instance';

/** Dónde vive el backend. En Static Web Apps es /api, en el mismo dominio que la página. */
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type AvatarReply =
  | { source: 'ia'; text: string; turnsLeft: number }
  /** Usa el guion. `reason` sirve para el modo debug: sin-ia, sin-red, max-turnos, limite, error. */
  | { source: 'guion'; reason: string };

/**
 * Pide una respuesta a la IA. Nunca lanza errores: si algo falla, devuelve { source: 'guion' } y la
 * conversación sigue con el guion (wireframe 06 de T04). Solo envía el texto de esta conversación.
 */
export async function askAvatar(instance: InstanceConfig, history: ChatTurn[], timeoutMs = 12_000): Promise<AvatarReply> {
  if (!instance.ai?.enabled) return { source: 'guion', reason: 'sin-ia' };
  if (!navigator.onLine) return { source: 'guion', reason: 'sin-red' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instanceId: instance.id, messages: history }),
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => ({}))) as { reply?: string; turnsLeft?: number; error?: string };
    if (response.ok && typeof data.reply === 'string') {
      return { source: 'ia', text: data.reply, turnsLeft: data.turnsLeft ?? 0 };
    }
    const reason = data.error === 'max_turns' ? 'max-turnos' : data.error === 'rate_limited' ? 'limite' : `error-${response.status}`;
    return { source: 'guion', reason };
  } catch {
    return { source: 'guion', reason: 'sin-red' };
  } finally {
    clearTimeout(timer);
  }
}

// --- Métricas anónimas ---------------------------------------------------------------------------
// Cuatro eventos, sin IP, sin ubicación y sin texto. El id de sesión es al azar y dura solo esta
// visita (no se guarda en el teléfono). Con ?nometrics=1 no se envía nada.

export type MetricName = 'sesion_iniciada' | 'pajaro_aparecio' | 'conversacion_completada' | 'conversacion_abandonada';

export interface MetricProps {
  modo?: 'ia' | 'guion';
  turnos?: number;
  segundos?: number;
  avatar?: 'gltf' | 'procedural-kingfisher';
}

const sessionId = randomId();
let metricsOn = new URLSearchParams(window.location.search).get('nometrics') !== '1';
let metricsInstance = '';
let metricsDebug = false;
const platform = /iphone|ipad|ipod/i.test(navigator.userAgent) ? 'ios' : /android/i.test(navigator.userAgent) ? 'android' : 'otra';

export function initMetrics(instanceId: string, debug: boolean): void {
  metricsInstance = instanceId;
  metricsDebug = debug;
}

export function track(name: MetricName, props: MetricProps = {}): void {
  if (!metricsOn || !metricsInstance) return;
  const body = JSON.stringify({
    name,
    instanceId: metricsInstance,
    sessionId,
    props: { ...props, plataforma: platform, ...(metricsDebug ? { debug: true } : {}) },
  });
  const url = `${API_BASE}/event`;
  // sendBeacon sobrevive al cierre de la pestaña (para conversacion_abandonada).
  if (name === 'conversacion_abandonada' && navigator.sendBeacon?.(url, body)) return;
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true })
    .then((response) => {
      // Sin backend (por ejemplo, GitHub Pages): no seguir intentando en esta visita.
      if (response.status === 404 || response.status === 405) metricsOn = false;
    })
    .catch(() => undefined);
}

function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Safari antiguo (antes de 15.4) o páginas sin HTTPS: UUID v4 con getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
