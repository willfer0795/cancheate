/**
 * Reglas de negocio puras: sin base de datos ni framework, fáciles de probar.
 * Horas en minutos desde la medianoche local; dinero siempre en centavos enteros.
 */
import { DateTime } from 'luxon';

export const STEP = 30;
/** Toda reserva dura al menos una hora y crece de 30 en 30 minutos. */
export const MIN_MINUTES = 60;
/** La tarifa de noche empieza a las 18:00. */
export const NIGHT = 1080;

export interface Interval { start: number; end: number }
export interface Rule { name: string; weekdays: number[]; startMin: number; endMin: number; cents: number; sort: number }
export interface PricePart { minutes: number; rate: number; label: string }

// ───── Fechas ─────

/** Convierte fecha local + minuto a instante UTC. Acepta 1440 como medianoche siguiente. */
export function toInstant(date: string, minute: number, zone: string): Date {
  const days = Math.floor(minute / 1440);
  const m = minute - days * 1440;
  return DateTime.fromISO(date, { zone }).plus({ days })
    .set({ hour: Math.floor(m / 60), minute: m % 60, second: 0, millisecond: 0 }).toUTC().toJSDate();
}
export const localDate = (d: Date, zone: string) => DateTime.fromJSDate(d, { zone }).toISODate()!;
export function minuteOf(d: Date, zone: string, baseDate?: string): number {
  const dt = DateTime.fromJSDate(d, { zone });
  const m = dt.hour * 60 + dt.minute;
  if (!baseDate) return m;
  return m + Math.round(DateTime.fromISO(dt.toISODate()!, { zone: 'utc' }).diff(DateTime.fromISO(baseDate, { zone: 'utc' }), 'days').days) * 1440;
}
export const weekdayOf = (date: string) => DateTime.fromISO(date, { zone: 'utc' }).weekday;
export const addDays = (date: string, n: number) => DateTime.fromISO(date, { zone: 'utc' }).plus({ days: n }).toISODate()!;
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
export const shortDate = (date: string) => `${+date.slice(8)} ${MONTHS[+date.slice(5, 7) - 1]}`;
export const dayName = (date: string) => DAYS[weekdayOf(date) - 1];
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ───── Dinero ─────

export const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
export const dollars = (c: number) => c / 100;
/** Porcentaje con redondeo al centavo más cercano (medio hacia arriba). */
export const percentOf = (c: number, pct: number) => Math.floor((c * Math.round(pct * 100) + 5000) / 10000);
export function usd(c: number): string {
  const [i, d] = (Math.abs(c) / 100).toFixed(2).split('.');
  return `${c < 0 ? '-' : ''}$${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
}

// ───── Disponibilidad ─────

/** Intervalos semiabiertos [inicio, fin): 19:00–20:00 y 20:00–21:00 no chocan. */
export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
export const isFree = (busy: Interval[], slot: Interval) => !busy.some((b) => overlaps(b, slot));

export function mergeIntervals(list: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const i of [...list].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function freeStarts(open: Interval | null, busy: Interval[], minutes: number, from = 0, step = 60): number[] {
  if (!open) return [];
  const out: number[] = [];
  const first = Math.max(open.start, Math.ceil(from / step) * step);
  for (let s = first; s + minutes <= open.end; s += step) if (isFree(busy, { start: s, end: s + minutes })) out.push(s);
  return out;
}

export interface HourRow { spaceId: string | null; weekday: number; open: boolean; openMin: number; closeMin: number }
export interface SpecialRow { date: string; name: string; closed: boolean; openMin: number | null; closeMin: number | null }

/** Horario de una cancha en una fecha: día especial > horario propio > horario general. */
export function openingFor(spaceId: string | null, date: string, hours: HourRow[], specials: SpecialRow[]): Interval | null {
  const wd = weekdayOf(date);
  const base = (spaceId && hours.find((h) => h.spaceId === spaceId && h.weekday === wd)) || hours.find((h) => !h.spaceId && h.weekday === wd);
  const special = specials.find((s) => s.date === date);
  if (special?.closed) return null;
  if (special && special.openMin != null && special.closeMin != null) return { start: special.openMin, end: special.closeMin };
  if (!base?.open) return null;
  const r = { start: special?.openMin ?? base.openMin, end: special?.closeMin ?? base.closeMin };
  return r.end > r.start ? r : null;
}

// ───── Precio ─────

/** Precio por hora en un minuto dado. Si dos reglas coinciden gana la de menor `sort`. */
export function rateAt(baseCents: number, rules: Rule[], weekday: number, minute: number): { rate: number; label: string } {
  let best: Rule | null = null;
  for (const r of rules) {
    if (r.weekdays.includes(weekday) && minute >= r.startMin && minute < r.endMin && (!best || r.sort < best.sort)) best = r;
  }
  return best ? { rate: best.cents, label: best.name } : { rate: baseCents, label: 'Precio base' };
}

export function quote(baseCents: number, rules: Rule[], weekday: number, slot: Interval): { cents: number; parts: PricePart[] } {
  const parts: PricePart[] = [];
  for (let m = slot.start; m < slot.end; m += STEP) {
    const { rate, label } = rateAt(baseCents, rules, weekday, m);
    const last = parts[parts.length - 1];
    if (last && last.rate === rate && last.label === label) last.minutes += STEP;
    else parts.push({ minutes: STEP, rate, label });
  }
  return { cents: Math.round(parts.reduce((t, p) => t + p.rate * p.minutes, 0) / 60), parts };
}

export function priceBands(baseCents: number, rules: Rule[], weekday: number, open: Interval) {
  const bands: { start: number; end: number; rate: number }[] = [];
  for (let m = open.start; m < open.end; m += STEP) {
    const { rate } = rateAt(baseCents, rules, weekday, m);
    const last = bands[bands.length - 1];
    if (last && last.rate === rate) last.end = m + STEP;
    else bands.push({ start: m, end: m + STEP, rate });
  }
  return bands;
}

// ───── Cancelación y comisión ─────

export const FREE_CANCEL_HOURS = { FLEXIBLE: 4, MODERATE: 12, STRICT: 48 } as const;
export const freeCancelUntil = (start: Date, policy: keyof typeof FREE_CANCEL_HOURS) =>
  new Date(start.getTime() - FREE_CANCEL_HOURS[policy] * 3600_000);

export interface CommissionRuleLike { id: string; percent: unknown; validFrom: Date; validTo: Date | null; priority: number; active: boolean }
/** Regla vigente en un instante: mayor prioridad y, a igualdad, la que empezó más tarde. */
export function pickCommissionRule<T extends CommissionRuleLike>(rules: T[], at: Date): T | null {
  return rules.filter((r) => r.active && r.validFrom <= at && (!r.validTo || at < r.validTo))
    .sort((a, b) => b.priority - a.priority || b.validFrom.getTime() - a.validFrom.getTime())[0] ?? null;
}

// ───── Estados ─────

export const SOLD = ['CONFIRMED', 'IN_PLAY', 'COMPLETED', 'NO_SHOW'] as const;
export const BLOCKING = ['HOLD', 'PENDING', 'CONFIRMED', 'IN_PLAY', 'COMPLETED', 'NO_SHOW'] as const;
export const ONLINE = ['WEB', 'MOBILE'] as const;

/** Estado visible ahora mismo, aunque la tarea periódica aún no lo haya guardado. */
export function liveStatus<S extends string>(b: { status: S; startAt: Date; endAt: Date }, now = new Date()): S | 'IN_PLAY' | 'COMPLETED' {
  if (b.status !== 'CONFIRMED' && b.status !== 'IN_PLAY') return b.status;
  if (b.endAt <= now) return 'COMPLETED';
  return b.startAt <= now ? 'IN_PLAY' : ('CONFIRMED' as S);
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
