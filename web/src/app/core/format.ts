/** Formatos de dinero, fechas y textos en español de Ecuador. */
import { Pipe, PipeTransform } from '@angular/core';
import { API_URL } from './config';

export const TZ = 'America/Guayaquil';
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
export const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function money(n: number | null | undefined, short = false) {
  const v = Math.abs(n ?? 0), whole = short && Math.abs(v - Math.round(v)) < 0.005;
  const [i, d] = (whole ? String(Math.round(v)) : v.toFixed(2)).split('.');
  return `${(n ?? 0) < -0.004 ? '-' : ''}$${i.replace(/\B(?=(\d{3})+$)/g, '.')}${d ? `,${d}` : ''}`;
}
export const num = (n: number | null | undefined, d = 0) => { const [i, f] = (n ?? 0).toFixed(d).split('.'); return i.replace(/\B(?=(\d{3})+$)/g, '.') + (f && +f ? `,${f.replace(/0+$/, '')}` : ''); };
export const pct = (n: number | null | undefined, d = 1) => (n == null ? 'Sin datos' : `${num(n, d)} %`);
export const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

/** Fechas «AAAA-MM-DD» tratadas como días de calendario, sin zona. */
export const at = (d: string) => new Date(`${d}T12:00:00Z`);
export const addDays = (d: string, n: number) => new Date(at(d).getTime() + n * 86400_000).toISOString().slice(0, 10);
export const weekday = (d: string) => at(d).getUTCDay() || 7;
export const monday = (d: string) => addDays(d, 1 - weekday(d));
export const day = (d: string) => at(d).getUTCDate();
export const monthName = (d: string) => cap(MONTHS[at(d).getUTCMonth()]);
export const dow = (d: string) => DAYS[at(d).getUTCDay()];
export const longDate = (d: string) => `${cap(dow(d))} ${day(d)} de ${MONTHS[at(d).getUTCMonth()]}`;
export const midDate = (d: string) => `${cap(dow(d))} ${shortDay(d)}`;
export const shortDate = (d: string) => `${cap(dow(d).slice(0, 3))} ${shortDay(d)}`;
export const shortDay = (d: string) => `${day(d)} ${MONTHS[at(d).getUTCMonth()].slice(0, 3)}`;
export const today = (zone = TZ) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
/** Fecha y minuto local de un instante. */
export function local(iso: string | Date, zone = TZ) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p['year']}-${p['month']}-${p['day']}`, min: +p['hour'] * 60 + +p['minute'] };
}
export const hm = (m: number) => { const v = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };
/** Igual que hm, pero el fin del día se lee 24:00. */
export const hmEnd = (m: number) => (m === 1440 ? '24:00' : hm(m));
export const toMin = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + (m || 0); };
export const span = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ') || '0 min'; };
/** «1 hora», «2 horas» o «1 hora 30 min». */
export const hoursLabel = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return [h && `${h} ${h === 1 ? 'hora' : 'horas'}`, m && `${m} min`].filter(Boolean).join(' '); };
export const range = (s: number, e: number) => `${hm(s)} a ${hmEnd(e)}`;
export const stamp = (iso: string | Date, zone = TZ) => { const l = local(iso, zone); return `${midDate(l.date)}, ${hm(l.min)}`; };
export const dateOf = (iso: string | Date, zone = TZ) => shortDay(local(iso, zone).date);
export const half = (from = 0, to = 1440) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => from + i * 30);
/** «Todos los días», «Lunes a viernes» o la lista de días. */
export function daysLabel(w: number[]) {
  const s = [...w].sort((a, b) => a - b);
  if (s.length === 7) return 'Todos los días';
  if (s.length > 2 && s[s.length - 1] - s[0] === s.length - 1) return `${cap(WEEKDAYS[s[0] - 1])} a ${WEEKDAYS[s[s.length - 1] - 1]}`;
  return cap(join(s.map((x) => WEEKDAYS[x - 1])));
}
export const join = (l: string[]) => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} ${/^h?i(?!e)/i.test(l[l.length - 1]) ? 'e' : 'y'} ${l[l.length - 1]}`);
/** «Fútbol 5 y 7» */
export const typesLabel = (t: string[]) => { const w = t[0]?.split(' ')[0] ?? ''; return t.length > 1 && w && t.every((x) => x.startsWith(`${w} `)) ? `${w} ${join(t.map((x) => x.slice(w.length + 1)))}` : join(t); };
export const spacesLabel = (s: { name: string }[]) => (s.length > 1 && s.every((x) => /^Cancha \S+$/.test(x.name)) ? `Canchas ${join(s.map((x) => x.name.slice(7)))}` : join(s.map((x) => x.name)));
export const spaceKind = (s: { type: string; covered: boolean }, open = false) => `${s.type}${s.covered ? ', techada' : open ? ', al aire libre' : ''}`;
export const phone = (p: string | null | undefined) => { const m = p?.match(/^\+?593(\d{2})(\d{3})(\d{4})$/); return m ? `+593 ${m[1]} ${m[2]} ${m[3]}` : (p ?? ''); };
/** Formato local, como lo dicta la gente: 098 555 0142 */
export const cell = (p: string | null | undefined) => { const m = p?.match(/^\+?593(\d{2})(\d{3})(\d{4})$/); return m ? `0${m[1]} ${m[2]} ${m[3]}` : (p ?? ''); };
export const initials = (n: string) => n.trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() ?? '').join('');
export const img = (u: string | null | undefined) => (!u ? 'art/scene-night.svg' : u.startsWith('scene:') ? `art/scene-${u.slice(6)}.svg` : `${API_URL}${u}`);
export const pitch = (a: string) => `art/pitch-${a}.svg`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Algo salió mal. Vuelve a intentar.');

export const STATUS: Record<string, [string, string, string]> = {
  PENDING: ['Pendiente', 'warn', 'clock'], CONFIRMED: ['Confirmada', 'ok', 'check-circle'], IN_PLAY: ['En juego', 'info', 'play-circle'], COMPLETED: ['Completada', '', 'flag'],
  CANCELLED: ['Cancelada', 'bad', 'x-circle'], NO_SHOW: ['No asistió', 'bad', 'user-minus'], HOLD: ['Sin pagar', 'warn', 'hourglass'], EXPIRED: ['Vencida', '', 'clock'],
};
export const PAY: Record<string, [string, string, string]> = { PAID: ['Pagado', 'ok', 'check-circle'], VALIDATING: ['Por validar', 'warn', 'hourglass'], DEPOSIT: ['Anticipo', 'info', 'coins'], DUE: ['Por cobrar', 'warn', 'clock'] };
export const CHANNEL: Record<string, [string, string]> = { WEB: ['Web', 'globe'], MOBILE: ['App', 'device-mobile'], WHATSAPP: ['WhatsApp', 'whatsapp-logo'], PHONE: ['Teléfono', 'phone'], WALK_IN: ['En persona', 'person-simple-walk'], ADMIN: ['Panel', 'desktop'], OTHER: ['Otro', 'dots-three'] };
export const METHOD: Record<string, [string, string]> = { CARD: ['Tarjeta', 'credit-card'], TRANSFER: ['Transferencia', 'bank'], CASH: ['Efectivo', 'money'], OTHER: ['Otro', 'coins'] };
export const ROLE: Record<string, string> = { OWNER: 'Propietaria', MANAGER: 'Administrador', STAFF: 'Recepción', CUSTOMER: 'Jugador', SUPPORT: 'Soporte', SUPER_ADMIN: 'Superadministradora' };
export const AMENITY: Record<string, [string, string]> = { parqueo: ['Parqueo', 'car-profile'], duchas: ['Duchas', 'shower'], bar: ['Bar', 'coffee'], wifi: ['Wifi', 'wifi-high'], petos: ['Petos', 't-shirt'], tribuna: ['Tribuna', 'users-three'] };
export const CANCEL_HOURS: Record<string, number> = { FLEXIBLE: 4, MODERATE: 12, STRICT: 48 };

/** Todos los formatos accesibles desde las plantillas: `F.money(x)`. */
export const F = { money, num, pct, plural, longDate, midDate, shortDate, shortDay, monthName, day, dow, hm, hmEnd, span, hoursLabel, range, stamp, dateOf, local, daysLabel, join, typesLabel, spacesLabel, spaceKind, phone, cell, initials, img, pitch, cap, STATUS, PAY, CHANNEL, METHOD, ROLE, AMENITY, WEEKDAYS };

@Pipe({ name: 'usd' })
export class UsdPipe implements PipeTransform { transform(n: number | null | undefined, short = false) { return money(n, short); } }

/** Descarga un CSV que Excel en español abre bien (separador ; y BOM). */
export function csv(name: string, head: string[], rows: (string | number | null | undefined)[][]) {
  // Un texto que empieza con =, +, - o @ se ejecutaría como fórmula en la hoja de cálculo.
  const cell = (v: string | number | null | undefined) => { const s = typeof v === 'number' ? String(Math.round(v * 100) / 100).replace('.', ',') : String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&"); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  save(name, new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
}
export function save(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
