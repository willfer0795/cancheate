/** Piezas de dominio que comparten las pantallas del jugador. */
import { computed, DestroyRef, inject, Injectable, signal, untracked } from '@angular/core';
import { Api } from './api';
import { SITE_URL } from './config';
import type { Option } from './pick';
import { addDays, hm, local, longDate, range, save, spacesLabel, today, weekday } from './format';

/** Encabezado del celular: en pantallas internas muestra «atrás» y el título en lugar del logo. */
@Injectable({ providedIn: 'root' })
export class Chrome {
  readonly back = signal<{ title: string; to: () => void; share?: () => void } | null>(null);
  /** La pantalla tiene su propia barra inferior; se oculta la navegación. */
  readonly bar = signal(false);
  /** Se llama en el constructor de la página y se limpia solo al salir. */
  use(o: { title?: string; to?: () => void; share?: () => void; bar?: boolean }) {
    const mine = o.title ? { title: o.title, to: o.to ?? (() => history.back()), share: o.share } : null;
    this.back.set(mine); this.bar.set(!!o.bar);
    inject(DestroyRef).onDestroy(() => { if (this.back() === mine || this.back()?.to === mine?.to) this.back.set(null); this.bar.set(false); });
    // Sin rastrear: se llama desde efectos y leer la señal que se escribe los repetiría sin fin.
    return { title: (t: string) => untracked(() => { const b = this.back(); if (b && mine && b.title !== t) this.back.set({ ...b, title: t }); }) };
  }
}

const ORDER = ['futbol', 'tenis', 'padel', 'basquet', 'voley'];
export interface Catalog { sports: { id: string; name: string; icon: string; active: boolean; types: { id: string; name: string; players: number }[] }[]; sectors: { name: string; city: string; lat: number; lng: number }[]; plans: any[]; paymentProvider: string | null }
@Injectable({ providedIn: 'root' })
export class CatalogStore {
  private api = inject(Api);
  readonly value = signal<Catalog | null>(null);
  constructor() { void this.load(); }
  async load() { try { this.value.set(await this.api.get<Catalog>('/catalog')); } catch { setTimeout(() => void this.load(), 5000); } }
  readonly cities = computed<Option[]>(() => [...new Set((this.value()?.sectors ?? []).map((s) => s.city))].sort((a, b) => a.localeCompare(b, 'es')).map((c) => ({ value: c, label: c })));
  /** Deportes en el orden de la búsqueda; los que aún no abren se muestran con aviso. */
  readonly sports = computed<Option[]>(() => (this.value()?.sports ?? []).map((s) => ({ value: s.id, label: s.name.split(' ')[0], icon: s.icon, off: s.active ? undefined : 'Próximamente' })).sort((a, b) => ORDER.indexOf(a.value) - ORDER.indexOf(b.value)));
  sectors(city: string | null | undefined): Option[] { return (this.value()?.sectors ?? []).filter((s) => s.city === city).map((s) => ({ value: s.name, label: s.name })).sort((a, b) => a.label.localeCompare(b.label, 'es')); }
  sector(city: string | null | undefined, name: string | null | undefined) { return this.value()?.sectors.find((s) => s.city === city && s.name === name); }
  /** El sector preferido se guarda como «Centro, Quito» cuando no es de Guayaquil. */
  preferred(saved: string | null | undefined) { if (!saved) return undefined; const [name, city = 'Guayaquil'] = saved.split(', '); return this.sector(city, name); }
  /** Sector más cercano a un punto, para «usar mi ubicación». */
  nearest(p: { lat: number; lng: number }) { const d = (s: { lat: number; lng: number }) => (s.lat - p.lat) ** 2 + (s.lng - p.lng) ** 2; return [...(this.value()?.sectors ?? [])].sort((a, b) => d(a) - d(b))[0]; }
  types() { return this.value()?.sports.find((s) => s.id === 'futbol')?.types ?? []; }
}

export interface Slot { start: number; end: number }
export interface AvSpace { id: string; name: string; type: string; typeId: string; covered: boolean; lighting: boolean; bibs: boolean; art: string; minMinutes: number; open: number; close: number; busy: Slot[]; prices: (Slot & { rate: number })[] }
export interface Availability { date: string; closed: boolean; open: number; close: number; past: number; spaces: AvSpace[] }

export const hit = (s: AvSpace, a: number, b: number) => s.busy.find((x) => x.start < b && a < x.end);
export const free = (s: AvSpace, a: number, b: number, past = 0) => a >= past && a >= s.open && b <= s.close && !hit(s, a, b);
/** Suma por tramos de tarifa, igual que el servidor (que siempre tiene la última palabra). */
export function quote(s: AvSpace, a: number, b: number) {
  const parts: { minutes: number; rate: number }[] = [];
  let cents = 0;
  for (const p of s.prices) {
    const m = Math.min(b, p.end) - Math.max(a, p.start);
    if (m <= 0) continue;
    cents += Math.round((p.rate * 100 * m) / 60);
    const last = parts[parts.length - 1];
    if (last?.rate === p.rate) last.minutes += m; else parts.push({ minutes: m, rate: p.rate });
  }
  return { total: cents / 100, parts };
}

/** El sábado es el día fuerte: si no se eligió fecha, se propone el próximo. */
export const nextSaturday = () => { const t = today(); return addDays(t, (6 - weekday(t) + 7) % 7); };

export const directions = (f: { lat: number; lng: number }) => window.open(`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`, '_blank', 'noopener');
export const shareUrl = (b: { shareToken: string }) => `${SITE_URL}/r/${b.shareToken}`;
export const inviteText = (b: any) => `Jugamos el ${longDate(b.date).toLowerCase()}, ${range(b.start, b.end)}, en ${b.facility.name} (${spacesLabel(b.spaces)}).`;

export function calendarFile(b: any) {
  const u = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, ''), t = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
  save(`partido-${b.code}.ics`, new Blob([['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Canchea//ES', 'BEGIN:VEVENT', `UID:${b.id}@canchea`, `DTSTAMP:${u(new Date().toISOString())}`, `DTSTART:${u(b.startAt)}`, `DTEND:${u(b.endAt)}`, `SUMMARY:${t(`Partido en ${b.facility.name}`)}`, `LOCATION:${t(`${b.facility.address}, ${b.facility.name}`)}`, `DESCRIPTION:${t(`${spacesLabel(b.spaces)}. Código ${b.code}.`)}`, 'BEGIN:VALARM', 'TRIGGER:-PT3H', 'ACTION:DISPLAY', 'DESCRIPTION:Partido', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')], { type: 'text/calendar' }));
}

/**
 * Pasarela de prueba: el número de tarjeta nunca sale del navegador. Con un proveedor real,
 * aquí se llama a su librería y se devuelve el token que entregue.
 */
export function cardToken(number: string, exp: string, cvv: string): { token?: string; error?: string; field?: string } {
  const n = number.replace(/\D/g, '');
  let sum = 0;
  [...n].reverse().forEach((c, i) => { let d = +c; if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; });
  if (n.length < 13 || n.length > 19 || sum % 10) return { error: 'Revisa el número de la tarjeta', field: 'number' };
  const m = /^(\d{2})\s*\/\s*(\d{2})$/.exec(exp), now = local(new Date()).date;
  if (!m || +m[1] < 1 || +m[1] > 12 || `20${m[2]}-${m[1]}` < now.slice(0, 7)) return { error: 'Revisa la fecha de vencimiento', field: 'exp' };
  if (!/^\d{3,4}$/.test(cvv)) return { error: 'Revisa el código', field: 'cvv' };
  if (n === '4242424242424242') return { token: 'tok_test_ok_4242' };
  if (n === '4000000000000002') return { token: 'tok_test_declined_0002' };
  return { error: 'Estás en modo de prueba. Usa la tarjeta 4242 4242 4242 4242.', field: 'number' };
}
export { hm };
