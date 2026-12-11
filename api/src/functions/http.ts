import type { HttpRequest } from '@azure/functions';

/**
 * El cuerpo como JSON (sendBeacon lo manda como text/plain). null si no es JSON o pasa de maxBytes.
 */
export async function readJson(request: HttpRequest, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * En Static Web Apps la página y /api comparten dominio. Si ALLOWED_ORIGINS está definido
 * (lista separada por comas), se rechazan peticiones de otros sitios que traen Origin.
 */
export function originAllowed(request: HttpRequest): boolean {
  const allowed = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  return allowed.length === 0 || !origin || allowed.includes(origin);
}
