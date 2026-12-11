// Lógica de /api/event (T06): métricas anónimas hacia Application Insights.
//
// Petición: POST /api/event  { "name": "pajaro_aparecio", "instanceId": "demo", "sessionId": "<uuid>", "props": { … } }
// Respuesta: 204 sin cuerpo (también si las métricas no están configuradas).
//
// Solo pasan 4 eventos, con campos de una lista cerrada. No se envía la IP (se fuerza 0.0.0.0, así
// Application Insights tampoco deduce ciudad o país), ni ubicación, ni texto de la conversación.
// sessionId es un número al azar por visita: no se guarda en el teléfono ni identifica a nadie.
import type { FetchLike } from './anthropic';
import { SLUG } from './instances';
import { anonymousKey, RateLimiter } from './rateLimit';

export const EVENT_NAMES = ['sesion_iniciada', 'pajaro_aparecio', 'conversacion_completada', 'conversacion_abandonada'] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export interface TrackedEvent {
  name: EventName;
  instanceId: string;
  sessionId: string;
  properties: Record<string, string>;
  measurements: Record<string, number>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const perIp = new RateLimiter(60, 2000);

/** Devuelve el evento limpio, o un texto con el problema. Campos desconocidos se descartan. */
export function parseEvent(raw: unknown): TrackedEvent | string {
  if (typeof raw !== 'object' || raw === null) return 'cuerpo JSON no válido';
  const body = raw as Record<string, unknown>;
  if (!EVENT_NAMES.includes(body.name as EventName)) return 'evento desconocido';
  if (typeof body.instanceId !== 'string' || !SLUG.test(body.instanceId) || body.instanceId.length > 60) return 'instanceId no válido';
  if (typeof body.sessionId !== 'string' || !UUID.test(body.sessionId)) return 'sessionId no válido';
  const props = (typeof body.props === 'object' && body.props !== null ? body.props : {}) as Record<string, unknown>;

  const properties: Record<string, string> = { instancia: body.instanceId };
  const measurements: Record<string, number> = {};
  if (props.modo === 'ia' || props.modo === 'guion') properties.modo = props.modo;
  if (props.avatar === 'gltf' || props.avatar === 'procedural-kingfisher') properties.avatar = props.avatar;
  if (props.plataforma === 'ios' || props.plataforma === 'android' || props.plataforma === 'otra') properties.plataforma = props.plataforma;
  if (props.debug === true) properties.debug = 'si';
  if (typeof props.version === 'string' && /^[0-9a-z.+-]{1,20}$/i.test(props.version)) properties.version = props.version;
  if (Number.isInteger(props.turnos) && (props.turnos as number) >= 0 && (props.turnos as number) <= 100) measurements.turnos = props.turnos as number;
  if (Number.isFinite(props.segundos) && (props.segundos as number) >= 0 && (props.segundos as number) <= 86_400) {
    measurements.segundos = Math.round(props.segundos as number);
  }
  return { name: body.name as EventName, instanceId: body.instanceId, sessionId: body.sessionId, properties, measurements };
}

export function parseConnectionString(cs: string | undefined): { iKey: string; endpoint: string } | null {
  if (!cs) return null;
  const parts = new Map(
    cs.split(';').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()] as [string, string];
    }),
  );
  const iKey = parts.get('instrumentationkey');
  if (!iKey) return null;
  const endpoint = (parts.get('ingestionendpoint') || 'https://dc.services.visualstudio.com/').replace(/\/?$/, '/');
  return { iKey, endpoint };
}

/** Sobre de Application Insights (EventData) sin IP ni datos del dispositivo. */
export function toEnvelope(event: TrackedEvent, iKey: string, now: Date) {
  return {
    name: 'Microsoft.ApplicationInsights.Event',
    time: now.toISOString(),
    iKey,
    tags: {
      'ai.location.ip': '0.0.0.0',
      'ai.session.id': event.sessionId,
      'ai.cloud.role': 'avatares-webar',
    },
    data: {
      baseType: 'EventData',
      baseData: { ver: 2, name: event.name, properties: event.properties, measurements: event.measurements },
    },
  };
}

export interface EventInput {
  body: unknown;
  ip: string;
  connectionString?: string;
  now?: number;
  fetchFn?: FetchLike;
}

export async function handleEvent(input: EventInput): Promise<{ status: number; logNote: string }> {
  const event = parseEvent(input.body);
  if (typeof event === 'string') return { status: 400, logNote: event };
  const now = input.now ?? Date.now();
  if (!perIp.take(anonymousKey(input.ip), now)) return { status: 429, logNote: 'rate_limited' };
  const target = parseConnectionString(input.connectionString);
  if (!target) return { status: 204, logNote: `sin Application Insights: ${event.name}` };
  try {
    const response = await (input.fetchFn ?? fetch)(`${target.endpoint}v2/track`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([toEnvelope(event, target.iKey, new Date(now))]),
    });
    return { status: 204, logNote: `${event.name} → ${response.status}` };
  } catch {
    // Una métrica perdida no debe molestar a la persona.
    return { status: 204, logNote: `${event.name} → error de red` };
  }
}
