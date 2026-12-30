/** Selectores desplegables y campos de precio que comparten la búsqueda, el alta y el panel. */
import { booleanAttribute, ChangeDetectionStrategy, Component, computed, Directive, ElementRef, inject, input, linkedSignal, model, output, signal } from '@angular/core';
import { addDays, F, today, weekday } from './format';
import { Field, Money } from './ui';

const OnPush = ChangeDetectionStrategy.OnPush;
let ids = 0;
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export interface Option { value: string; label: string; /** Texto corto para el campo cerrado. */ short?: string; icon?: string; /** Motivo por el que aún no se puede elegir, por ejemplo «Próximamente». */ off?: string }

/** Abre y cierra el panel; se cierra al tocar fuera, al salir con Tab y con Escape. */
@Directive({ host: { '(document:pointerdown)': 'outside($event)', '(focusout)': 'left($event)', '(keydown.escape)': 'escape($event)' } })
export class Dropdown {
  readonly open = signal(false); readonly id = `pk${++ids}`;
  protected el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  label = input.required<string>(); placeholder = input('Elegir'); hint = input(''); err = input<string | null | undefined>(null);
  /** Dentro de la barra de búsqueda, sin borde propio. */
  flat = input(false, { transform: booleanAttribute }); disabled = input(false);
  outside(e: Event) { if (this.open() && !this.el.contains(e.target as Node)) this.open.set(false); }
  left(e: FocusEvent) { if (this.open() && e.relatedTarget && !this.el.contains(e.relatedTarget as Node)) this.open.set(false); }
  escape(e: Event) { if (this.open()) { e.stopPropagation(); e.preventDefault(); this.close(); } }
  close() { this.open.set(false); this.el.querySelector<HTMLElement>('.pk')?.focus(); }
  protected after(sel: string) { setTimeout(() => { const x = this.el.querySelector<HTMLElement>(sel); x?.focus({ preventScroll: true }); this.el.querySelector('.pp')?.scrollIntoView({ block: 'nearest' }); }); }
}

const HEAD = `@if (!flat()) { <span class="lab" [id]="id + 'l'">{{ label() }}</span> }
  <button type="button" class="pk" [class.on]="open()" [class.none]="!shown()" [disabled]="disabled()" [attr.aria-expanded]="open()" [attr.aria-label]="label() + ', ' + (shown() || placeholder())" [attr.aria-invalid]="err() ? true : null" (click)="toggle()"`;
const FOOT = `@if (!flat()) { @if (err()) { <span class="err" role="alert">{{ err() }}</span> } @else if (hint()) { <span class="hint">{{ hint() }}</span> } }`;
const INNER = `<span class="tx">@if (flat()) { <small>{{ label() }}</small> }<b class="cut">{{ shown() || placeholder() }}</b></span>`;

/** Lista de una sola opción, con buscador opcional. */
@Component({
  selector: 'app-pick', changeDetection: OnPush, host: { '[class.flat]': 'flat()', '[class.bad]': '!!err()' },
  template: `${HEAD} aria-haspopup="listbox" (keydown.arrowdown)="$event.preventDefault(); toggle(true)">${INNER}<i class="ph" [class.ph-caret-down]="!open()" [class.ph-caret-up]="open()"></i></button>
    @if (open()) { <div class="pp">
      @if (search() && options().length) { <span class="ico"><i class="ph ph-magnifying-glass"></i><input class="inp" type="text" role="combobox" autocomplete="off" aria-expanded="true" aria-autocomplete="list" [attr.aria-controls]="id" [attr.aria-label]="search()" [attr.aria-activedescendant]="list().length ? id + '-' + at() : null" [placeholder]="search()" [value]="text()" (input)="text.set($any($event.target).value); at.set(0)" (keydown)="key($event)"></span> }
      <ul role="listbox" [id]="id" [attr.aria-label]="label()" [attr.tabindex]="search() ? null : -1" [attr.aria-activedescendant]="search() ? null : id + '-' + at()" (keydown)="key($event)">
        @for (o of list(); track o.value; let i = $index) { <li role="option" [id]="id + '-' + i" [attr.aria-selected]="o.value === value()" [attr.aria-disabled]="o.off ? true : null" [class.at]="i === at()" (mouseenter)="at.set(i)" (click)="choose(o)">@if (o.icon) { <i class="ph ph-{{ o.icon }}"></i> }<span class="f1">{{ o.label }}</span>@if (o.off) { <span class="soon">{{ o.off }}</span> } @else if (o.value === value()) { <i class="ph ph-check ck"></i> }</li> }
      </ul>@if (!list().length) { <p class="s g no" role="status">{{ options().length ? 'No hay resultados para «' + text() + '».' : empty() }}</p> }</div> }${FOOT}`,
})
export class Pick extends Dropdown {
  options = input.required<Option[]>(); value = model<string | null | undefined>(null); search = input(''); empty = input('No hay opciones.'); picked = output<string>();
  text = signal(''); at = signal(0);
  shown = computed(() => { const o = this.options().find((x) => x.value === this.value()); return o ? (o.short ?? o.label) : ''; });
  list = computed(() => { const t = plain(this.text().trim()); return t ? this.options().filter((o) => plain(o.label).includes(t)) : this.options(); });
  toggle(on = !this.open()) {
    if (!on) return this.close();
    if (this.open()) return;
    this.text.set(''); this.at.set(Math.max(0, this.options().findIndex((o) => o.value === this.value()))); this.open.set(true);
    this.after(this.search() && this.options().length ? '.pp input' : '.pp ul'); this.show();
  }
  choose(o?: Option) { if (!o || o.off) return; this.value.set(o.value); this.picked.emit(o.value); this.close(); }
  key(e: KeyboardEvent) {
    const n = this.list().length, to = { ArrowDown: this.at() + 1, ArrowUp: this.at() - 1, Home: 0, End: n - 1 }[e.key];
    if (e.key === 'Enter' || (e.key === ' ' && !this.search())) { e.preventDefault(); this.choose(this.list()[this.at()]); }
    else if (to != null && n && !(this.search() && (e.key === 'Home' || e.key === 'End'))) { e.preventDefault(); this.at.set((to + n) % n); this.show(); }
  }
  private show() { setTimeout(() => this.el.querySelector('li.at')?.scrollIntoView({ block: 'nearest' })); }
}

const WEEK = ['L', 'M', 'X', 'J', 'V', 'S', 'D'], MONTH = new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Calendario del mes con accesos a los días más pedidos. */
@Component({
  selector: 'app-date-pick', changeDetection: OnPush, host: { '[class.flat]': 'flat()', '[class.bad]': '!!err()' },
  template: `${HEAD} aria-haspopup="dialog">${INNER}<i class="ph" [class.ph-caret-down]="!open()" [class.ph-caret-up]="open()"></i></button>
    @if (open()) { <div class="pp cal" role="dialog" [attr.aria-label]="label()">
      <div class="chips">@for (q of quick; track q[0]) { <button type="button" class="chip" [attr.aria-pressed]="q[0] === value()" (click)="choose(q[0])">{{ q[1] }}</button> }</div>
      <div class="row sb"><button type="button" class="ib" aria-label="Mes anterior" [disabled]="month() <= min.slice(0, 7)" (click)="move(-1)"><i class="ph ph-caret-left"></i></button><b aria-live="polite">{{ title() }}</b><button type="button" class="ib" aria-label="Mes siguiente" [disabled]="month() >= max.slice(0, 7)" (click)="move(1)"><i class="ph ph-caret-right"></i></button></div>
      <div class="days" (keydown)="key($event)">@for (w of week; track $index) { <span class="xs g" aria-hidden="true">{{ w }}</span> }
        @for (d of days(); track d; let i = $index) { <button type="button" [style.grid-column-start]="i ? null : start()" [attr.data-d]="d" [disabled]="d < min || d > max" [class.now]="d === min" [attr.aria-pressed]="d === value()" [attr.aria-label]="F.longDate(d)" [attr.tabindex]="d === focus() ? 0 : -1" (click)="choose(d)">{{ +d.slice(8) }}</button> }</div></div> }${FOOT}`,
})
export class DatePick extends Dropdown {
  F = F; week = WEEK; value = model<string | null | undefined>(null); picked = output<string>();
  min = today(); max = addDays(this.min, 180); focus = signal(this.min); month = signal(this.min.slice(0, 7));
  quick: [string, string][] = (() => { const s = addDays(this.min, (6 - weekday(this.min) + 7) % 7); return [[this.min, 'Hoy'], [addDays(this.min, 1), 'Mañana'], ...(s > addDays(this.min, 1) ? [[s, 'Este sábado'] as [string, string]] : [])] as [string, string][]; })();
  shown = computed(() => (this.value() ? F.shortDate(this.value()!) : ''));
  days = computed(() => { const m = this.month(), out: string[] = []; for (let d = `${m}-01`; d.startsWith(m); d = addDays(d, 1)) out.push(d); return out; });
  start = computed(() => weekday(this.days()[0]));
  title = computed(() => F.cap(MONTH.format(new Date(`${this.month()}-01T00:00:00Z`)).replace(' de ', ' ')));
  toggle() { if (this.open()) return this.close(); const d = this.value() || this.min; this.see(d); this.open.set(true); }
  private see(d: string) { this.focus.set(d); this.month.set(d.slice(0, 7)); this.after(`[data-d='${d}']`); }
  move(n: number) { const d = new Date(`${this.month()}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); this.month.set(d.toISOString().slice(0, 7)); this.focus.set(this.days().find((x) => x >= this.min) ?? this.min); }
  choose(d: string) { this.value.set(d); this.picked.emit(d); this.close(); }
  key(e: KeyboardEvent) { const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!n) return; e.preventDefault(); const d = addDays(this.focus(), n); if (d >= this.min && d <= this.max) this.see(d); }
}

/** «Hora inicio» y «Hora fin» de 30 en 30 minutos, con una hora como mínimo. Al mover el inicio se conserva la duración. */
@Component({
  selector: 'app-hours', changeDetection: OnPush, imports: [Field],
  template: `<app-field label="Hora inicio"><span class="ico"><i class="ph ph-clock"></i><select class="inp" [class.bad]="bad()" (change)="from(+$any($event.target).value)">@for (m of starts(); track m) { <option [value]="m" [selected]="m === start()">{{ F.hm(m) }}</option> }</select></span></app-field>
    <app-field label="Hora fin"><span class="ico"><i class="ph ph-clock"></i><select class="inp" [class.bad]="bad()" (change)="minutes.set(+$any($event.target).value - start())">@for (m of ends(); track m) { <option [value]="m" [selected]="m === start() + minutes()">{{ F.hmEnd(m) }}</option> }</select></span></app-field>`,
  styles: `:host{display:grid;grid-template-columns:1fr 1fr;gap:16px} select{padding-left:44px !important;width:100%} .bad{border-color:var(--roja) !important;background-color:#fff8f7}`,
})
export class Hours {
  F = F; start = model.required<number>(); minutes = model.required<number>(); open = input(0); close = input(1440); bad = input(false);
  private list = (a: number, b: number) => Array.from({ length: Math.max(0, (b - a) / 30 + 1) }, (_, i) => a + i * 30);
  // El valor actual siempre está en la lista, aunque quede fuera del horario del día.
  starts = computed(() => { const l = this.list(this.open(), this.close() - 60), s = this.start(); return l.includes(s) ? l : [...l, s].sort((a, b) => a - b); });
  ends = computed(() => { const l = this.list(this.start() + 60, this.close()), e = this.start() + this.minutes(); return l.includes(e) ? l : [...l, e].sort((a, b) => a - b); });
  from(s: number) { this.minutes.set(Math.max(60, Math.min(this.minutes(), this.close() - s))); this.start.set(s); }
}

/** Cambiar una reserva de hora: dice al momento si el horario está libre y propone otros parecidos. */
@Component({
  selector: 'app-move', changeDetection: OnPush, imports: [Hours],
  template: `<app-hours [(start)]="start" [(minutes)]="minutes" [open]="open()" [close]="close()" [bad]="!!options() && !loading() && !sel() && !same()" />
    <div class="stack" aria-live="polite">@if (loading() || !options()) { <div class="sk" style="height:56px"></div> }
      @else if (sel(); as o) { <p class="note ok"><i class="ph ph-check-circle"></i><span><b>Horario libre.</b> {{ o.name }}, de {{ F.range(o.start, o.end) }}. Total: {{ F.hoursLabel(minutes()) }}</span></p>
        @if (exact().length > 1) { <div class="stack s8" role="radiogroup" aria-label="Cancha">@for (x of exact(); track x.name) { <button type="button" class="opt" role="radio" [attr.aria-checked]="x === o" (click)="sel.set(x)"><span class="rad"></span><b class="f1">{{ x.name }}</b><b>{{ F.money(x.total) }}</b></button> }</div> } }
      @else if (same()) { <p class="note"><i class="ph ph-info"></i><span>Es el horario que ya tiene la reserva. Elige otro para cambiarla.</span></p> }
      @else { <p class="note bad"><i class="ph ph-warning-circle"></i><span><b>No hay cancha libre de {{ F.range(start(), start() + minutes()) }}</b><br>Prueba con otra hora u otra fecha.</span></p>
        @if (near().length) { <div class="stack s8"><b>Horarios libres parecidos</b>@for (s of near(); track s.name + s.start) { <div class="opt" style="cursor:default"><span class="f1"><b>{{ s.name }}, {{ F.range(s.start, s.end) }}</b><br><span class="s g">{{ s.hint }}</span></span><b>{{ F.money(s.total) }}</b><button type="button" class="link" (click)="start.set(s.start)">Usar</button></div> }</div> } }</div>`,
  styles: ':host{display:grid;gap:16px}',
})
export class Move {
  F = F; start = model.required<number>(); minutes = model.required<number>(); open = input(0); close = input(1440); loading = input(false);
  options = input<any[] | undefined>(); booking = input.required<any>(); date = input.required<string>();
  private freeOnes = computed(() => (this.options() ?? []).filter((o) => o.free && o.end - o.start === this.minutes()));
  exact = computed(() => this.freeOnes().filter((o) => o.start === this.start())); near = computed(() => this.freeOnes().filter((o) => o.start !== this.start()).slice(0, 3));
  same = computed(() => { const b = this.booking(); return b.date === this.date() && b.start === this.start() && b.end - b.start === this.minutes() && !this.exact().length; });
  sel = linkedSignal<any>(() => this.exact()[0] ?? null);
}

// ───── Precios por hora ─────

export interface DayNight { day: number | null; night: number | null }
export interface Rates { typeId: string; name: string; weekday: DayNight; weekend: DayNight }
export const ratesReady = (l: Rates[]) => l.length > 0 && l.every((r) => [r.weekday.day, r.weekday.night, r.weekend.day, r.weekend.night].every((v) => v != null && v > 0));
export const ratesBody = (r: Rates) => ({ typeId: r.typeId, weekday: r.weekday, weekend: r.weekend });

/** Cuatro precios por tipo de cancha: día y noche, entre semana y fin de semana. */
@Component({
  selector: 'app-rates', changeDetection: OnPush, imports: [Money],
  template: `@for (b of blocks; track b.key) { <section class="blk" [class.we]="b.key === 'weekend'"><div class="row sb wrap" style="gap:2px 12px"><h3 class="row g8 nw"><i class="ph ph-{{ b.icon }}"></i>{{ b.title }}</h3>@if (b.key === 'weekend') { <button type="button" class="link s" (click)="copy()">Copiar entre semana</button> }</div>
      <div class="gr"><span></span><span><b class="s">Día</b><br><span class="s g">{{ F.hm(b.key === 'weekend' ? openWeekend() ?? open() : open()) }} a 18:00</span></span><span><b class="s">Noche</b><br><span class="s g">desde 18:00</span></span>
        @for (r of value(); track r.typeId; let i = $index) { <b class="ty">{{ r.name }}</b><app-money [label]="r.name + ', ' + b.title.toLowerCase() + ', de día'" [value]="r[b.key].day" (valueChange)="set(i, b.key, { day: $event })" /><app-money [label]="r.name + ', ' + b.title.toLowerCase() + ', de noche'" [value]="r[b.key].night" (valueChange)="set(i, b.key, { night: $event })" /> }</div></section> }`,
  styles: `:host{display:grid;gap:16px} .blk{border:1px solid var(--linea);border-radius:14px;padding:16px;display:grid;gap:16px;min-width:0} .we{background:#fff9e6;border-color:#f2dfa4} h3 i{font-size:22px} .gr{display:grid;grid-template-columns:minmax(64px,auto) minmax(0,1fr) minmax(0,1fr);gap:10px 12px;align-items:center} .ty{font-size:15px} @media(max-width:420px){.blk{padding:14px 12px} .gr{gap:10px 8px;grid-template-columns:62px minmax(0,1fr) minmax(0,1fr)}}`,
})
export class RatesEditor {
  F = F; value = model.required<Rates[]>(); open = input(480); openWeekend = input<number>();
  blocks = [{ key: 'weekday', title: 'Lunes a viernes', icon: 'briefcase' }, { key: 'weekend', title: 'Sábado y domingo', icon: 'sun-horizon' }] as const;
  set(i: number, k: 'weekday' | 'weekend', p: Partial<DayNight>) { this.value.update((l) => l.map((r, j) => (j === i ? { ...r, [k]: { ...r[k], ...p } } : r))); }
  copy() { this.value.update((l) => l.map((r) => ({ ...r, weekend: { ...r.weekday } }))); }
}

export const depositError = (v: number | null) => (v == null ? 'Escribe el porcentaje, entre 10 y 100.' : v < 10 ? 'El mínimo es 10 %. Escribe un valor entre 10 y 100.' : v > 100 ? 'El máximo es 100 %. Escribe un valor entre 10 y 100.' : null);
/** Porcentaje del anticipo escrito a mano, con un ejemplo que se calcula al instante. */
@Component({
  selector: 'app-deposit', changeDetection: OnPush,
  template: `<label class="lab" [attr.for]="id">Porcentaje del anticipo</label><div class="ln"><span class="pc" [class.bad]="err()"><input [id]="id" inputmode="numeric" maxlength="3" autocomplete="off" [value]="value() ?? ''" [attr.aria-invalid]="err() ? true : null" [attr.aria-describedby]="id + 'h'" (input)="read($event)"><span aria-hidden="true">%</span></span><span class="s" [id]="id + 'h'" [class.g]="!err()" [class.err]="err()" [attr.role]="err() ? 'alert' : null">{{ err() ?? 'Escribe un valor entre 10 y 100' }}</span></div>
    @if (!err()) { <p class="note ok s"><i class="ph ph-calculator"></i><span>En una reserva de {{ F.money(example()) }} el jugador paga @if (value() === 100) { todo en línea. } @else { <b>{{ F.money(part()) }}</b> en línea y <b>{{ F.money(example() - part()) }}</b> en la cancha. }</span></p> }`,
  styles: `:host{display:grid;gap:9px} .ln{display:flex;align-items:center;gap:16px} .ln>.s{flex:1} .pc{display:flex;align-items:center;width:132px;flex:none;border:2px solid var(--linea-2);border-radius:var(--r2);background:#fff;padding-right:15px;color:var(--gris);font-size:20px} .pc:focus-within{border-color:var(--cesped);box-shadow:0 0 0 4px var(--verde-c)} .pc.bad{border-color:var(--roja);background:#fff8f7} .pc.bad:focus-within{box-shadow:0 0 0 4px var(--rojo-c)} input{width:100%;min-width:0;border:0;background:none;outline:0;font-size:24px;font-weight:700;color:var(--noche);padding:9px 6px 9px 15px} .note{margin-top:7px}`,
})
export class Deposit {
  F = F; id = `dp${++ids}`; value = model.required<number | null>(); example = input(28);
  err = computed(() => depositError(this.value())); part = computed(() => Math.round(this.example() * (this.value() ?? 0)) / 100);
  read(e: Event) { const el = e.target as HTMLInputElement, t = el.value.replace(/\D/g, ''); if (t !== el.value) el.value = t; this.value.set(t ? Number(t) : null); }
}
