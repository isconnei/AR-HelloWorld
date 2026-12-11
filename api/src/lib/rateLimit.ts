// Límite de peticiones en memoria, por IP. La IP nunca se guarda: se usa un hash con una sal
// aleatoria que vive solo en la memoria de este proceso (cambia en cada reinicio).
// Es un límite "de buena fe": cada instancia de la función lleva su propia cuenta.
import { createHash, randomBytes } from 'node:crypto';

const salt = randomBytes(16).toString('hex');

export function anonymousKey(ip: string): string {
  return createHash('sha256').update(salt).update(ip).digest('base64url').slice(0, 22);
}

/** Primera IP de x-forwarded-for, sin el puerto (Static Web Apps la envía como "1.2.3.4:5678"). */
export function clientIp(forwardedFor: string | null | undefined): string {
  const first = (forwardedFor ?? '').split(',')[0].trim();
  if (!first) return 'desconocida';
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(first);
  if (v4WithPort) return v4WithPort[1];
  const v6WithPort = /^\[([^\]]+)\](?::\d+)?$/.exec(first);
  return v6WithPort ? v6WithPort[1] : first;
}

interface Bucket {
  minute: number;
  minuteCount: number;
  day: number;
  dayCount: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(
    private readonly perMinute: number,
    private readonly perDay: number,
  ) {}

  /** true si la petición entra; la cuenta solo sube cuando entra. */
  take(key: string, now = Date.now()): boolean {
    const minute = Math.floor(now / 60_000);
    const day = Math.floor(now / 86_400_000);
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size > 10_000) this.prune(day);
      b = { minute, minuteCount: 0, day, dayCount: 0 };
      this.buckets.set(key, b);
    }
    if (b.minute !== minute) {
      b.minute = minute;
      b.minuteCount = 0;
    }
    if (b.day !== day) {
      b.day = day;
      b.dayCount = 0;
    }
    if (b.minuteCount >= this.perMinute || b.dayCount >= this.perDay) return false;
    b.minuteCount++;
    b.dayCount++;
    return true;
  }

  private prune(today: number): void {
    for (const [key, b] of this.buckets) if (b.day !== today) this.buckets.delete(key);
    if (this.buckets.size > 10_000) this.buckets.clear();
  }
}

/** Tope diario global (todas las IPs): acota el gasto en la API aunque alguien rote IPs. */
export class DailyCap {
  private day = -1;
  private count = 0;
  constructor(private readonly max: number) {}
  take(now = Date.now()): boolean {
    const day = Math.floor(now / 86_400_000);
    if (day !== this.day) {
      this.day = day;
      this.count = 0;
    }
    if (this.count >= this.max) return false;
    this.count++;
    return true;
  }
}
