/** Reserva del jugador: elegir canchas y horario, pagar, ticket, mis reservas y detalle. */
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiError, query } from '../core/api';
import { Availability, AvSpace, calendarFile, cardToken, CatalogStore, Chrome, directions, free, hit, inviteText, nextSaturday, quote, shareUrl } from '../core/booking';
import { addDays, F, half, today } from '../core/format';
import { share } from '../core/native';
import { Move } from '../core/pick';
import { action, Badge, Field, Modal, Qr, Steps, Toast, Wait } from '../core/ui';

const OnPush = ChangeDetectionStrategy.OnPush;
const STEPS = ['Horario', 'Datos y pago', 'Listo'];

@Component({
  selector: 'app-days', changeDetection: OnPush,
  template: `<div class="row sb"><b>{{ F.monthName(value()) }}</b><button type="button" class="ib" aria-label="Más días" (click)="box.scrollBy({ left: box.clientWidth, behavior: 'smooth' })"><i class="ph ph-caret-right"></i></button></div>
    <div class="ds" #box>@for (d of days(); track d.date) { <button type="button" class="d" [class.on]="d.date === value()" [attr.aria-pressed]="d.date === value()" [attr.aria-label]="F.longDate(d.date) + (d.closed ? ', cerrado' : '')" [disabled]="d.closed" (click)="picked.emit(d.date)"><span>{{ d.date === now ? 'hoy' : F.dow(d.date).slice(0, 3) }}</span><b>{{ F.day(d.date) }}</b>@if (d.closed) { <span>cerrado</span> }</button> }</div>`,
  styles: `.ds{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:2px;margin:0 -2px} .d{flex:0 0 calc((100% - 48px)/7);min-width:74px;height:86px;border:1.5px solid var(--linea-2);border-radius:12px;background:#fff;display:grid;align-content:center;justify-items:center;line-height:1.25} .d span{font-size:14px} .d b{font-size:20px} .d:hover:not(:disabled){border-color:var(--gris-2)} .d.on{background:var(--noche);color:#fff;border-color:var(--noche)} .d:disabled{background:#eef2f0;color:var(--gris-2);border-color:#eef2f0;cursor:not-allowed} @media(max-width:760px){.d{flex-basis:62px;min-width:62px;height:84px} .ds{margin-right:-16px}}`,
})
export class Days {
  F = F; now = today(); value = input.required<string>(); days = input.required<{ date: string; closed: boolean }[]>(); picked = output<string>();
  private box = viewChild.required<ElementRef<HTMLElement>>('box');
  constructor() { effect(() => { const i = this.days().findIndex((d) => d.date === this.value()); if (i > 0) setTimeout(() => { const el = this.box().nativeElement, x = el.children[i] as HTMLElement; if (x && (x.offsetLeft - el.offsetLeft + x.offsetWidth > el.scrollLeft + el.clientWidth || x.offsetLeft - el.offsetLeft < el.scrollLeft)) el.scrollLeft = x.offsetLeft - el.offsetLeft - x.offsetWidth; }); }); }
}

const ROW = 34;
interface Sel { start: number; end: number }

@Component({
  selector: 'app-schedule-picker', changeDetection: OnPush, imports: [Steps, Days, Wait, Modal, NgTemplateOutlet],
  template: `<div class="cont pg"><div class="col0"><app-steps [list]="steps" [at]="1" /><h1>Elige canchas y horario</h1><app-days [value]="date()" [days]="days.value() ?? []" (picked)="setDate($event)" />
      @if (av.value(); as a) { @if (a.closed || !a.spaces.length) { <p class="note"><i class="ph ph-calendar-x"></i>El complejo no recibe reservas ese día. Elige otra fecha.</p> } @else {
        <div aria-live="polite">@if (!sel()) { <div class="row sb wrap"><div><b>{{ ids().length > 1 ? 'Toca una hora y la reservamos en ' + F.plural(ids().length, 'cancha', 'canchas') + '.' : 'Toca una hora libre en la cancha que quieras.' }}</b><p class="s g">Cada casilla son 30 minutos. El mínimo es {{ F.span(min()) }}.</p></div>@if (a.spaces.length > 1) { <button class="btn o sm" (click)="all()"><i class="ph ph-check-square"></i>{{ ids().length === a.spaces.length ? 'Quitar selección' : 'Elegir las ' + a.spaces.length + ' canchas' }}</button> }</div> }
          @else if (missing() > 0) { <p class="note warn"><i class="ph ph-hourglass"></i><span><b>Te faltan {{ F.span(missing()).replace('min', 'minutos') }}.</b> El mínimo para reservar es {{ F.span(min()) }}. Toca la casilla siguiente o arrastra el borde.</span></p> }
          @else if (more().length) { <div class="note more"><p><b>¿Necesitas más canchas?</b> Libres de {{ F.range(sel()!.start, sel()!.end) }}:</p><div class="chips">@for (s of more(); track s.id) { <button class="chip" (click)="ids.set([...ids(), s.id])"><i class="ph ph-plus"></i>{{ s.name }}</button> }@if (more().length > 1) { <button class="chip" (click)="addAll()">Agregar todas</button> }</div></div> }
          @else if (ids().length > 1) { <p class="note ok"><i class="ph ph-check-circle"></i><span><b>Elegiste las {{ ids().length }} canchas {{ ids().length < a.spaces.length ? 'libres' : '' }}</b> de {{ F.range(sel()!.start, sel()!.end) }}. Todas tendrán el mismo horario.</span></p> }</div>
        <div class="leg s g"><span><i class="sw0"></i>Libre</span><span><i class="sw0 y"></i>Tu selección</span><span><i class="sw0 hatch"></i>Ocupado</span></div>
        <div class="gridw"><div class="gt" [style.--n]="a.spaces.length"><div class="corner"></div>
          @for (s of a.spaces; track s.id) { <button class="hd" [class.sel]="ids().includes(s.id)" [class.no]="taken(s)" (click)="toggle(s)" [attr.aria-pressed]="ids().includes(s.id)"><img [src]="F.pitch(taken(s) ? 'grey' : s.art)" alt=""><span class="ln"><span class="box" [class.on]="ids().includes(s.id)"></span><span class="nm"><b>{{ s.name }}</b><br><span class="k">{{ taken(s) ? 'Ocupada' : F.spaceKind(s) }}</span></span></span></button> }
          <div class="times">@for (m of rows(); track m) { <span [class.h]="m % 60 === 0">{{ F.hm(m) }}</span> }</div>
          @for (s of a.spaces; track s.id; let c = $index) { <div class="cl" #col [class.sel]="ids().includes(s.id)" [style.height.px]="rows().length * 34">
            @for (m of rows(); track m) { <button class="ce" [class.h]="m % 60 === 0" [disabled]="!ok(s, m)" [attr.aria-label]="s.name + ', ' + F.hm(m) + (ok(s, m) ? ', libre' : ', ocupado')" (click)="tap(s, m)">{{ tags()[s.id][m] }}</button> }
            @for (b of blocks()[s.id]; track b.start) { <span class="bs hatch" [style.top.px]="y(b.start) + 2" [style.height.px]="y(b.end) - y(b.start) - 4">{{ b.text }}</span> }
            @if (sel(); as r) { @if (ids().includes(s.id)) { <div class="pick" [class.one]="r.end - r.start === 30" [style.top.px]="y(r.start)" [style.height.px]="y(r.end) - y(r.start)"><button class="gr up" aria-label="Mover el inicio" (pointerdown)="drag($event, 'start', col)" (keydown)="nudge($event, 'start')"></button><b>{{ F.hm(r.start) }} <span>a {{ F.hmEnd(r.end) }}</span></b>@if (r.end - r.start > 30) { <span class="du">{{ F.span(r.end - r.start) }}</span> }<button class="gr dn" aria-label="Mover el final" (pointerdown)="drag($event, 'end', col)" (keydown)="nudge($event, 'end')"></button></div> } }</div> }</div></div> } }
      @else { <app-wait [q]="av" [rows]="[60, 500]" [back]="['/canchas/' + slug(), 'Volver al complejo']" /> }</div>
    <aside class="card">@if (ready()) { <ng-container [ngTemplateOutlet]="sum" /><button class="btn w" [disabled]="busy()" (click)="go()">{{ busy() ? 'Guardando tu hora…' : 'Continuar' }}</button> }
      @else if (sel(); as r) { <b class="tt">Tu reserva</b><p class="s g">{{ F.longDate(date()) }}</p><p class="t big">{{ F.range(r.start, r.end) }}</p><div class="row sb"><b>{{ F.spacesLabel(picked()) }}</b><span>{{ F.span(r.end - r.start) }} de {{ F.span(min()) }}</span></div><div class="bar"><i [style.width.%]="(r.end - r.start) / min() * 100" style="background:#d99a00"></i></div><button class="btn w" disabled>Faltan {{ F.span(missing()) }}</button> }
      @else { <b class="tt">Tu reserva</b><p class="g">Aquí verás las canchas, el tiempo total y el valor cuando elijas tus horas.</p><button class="btn w" disabled>Elige al menos {{ F.span(min()).replace('1 h', '1 hora') }}</button> }</aside></div>
    <div class="mbar">@if (sel(); as r) { <div>@if (ready()) { <b class="p">{{ F.money(total()) }}</b><p class="s g">{{ ids().length > 1 ? ids().length + ' canchas' : picked()[0]?.name }}, {{ F.span(r.end - r.start) }}</p><button class="link s" (click)="detail.set(true)">Ver detalle</button> } @else { <b>{{ F.span(r.end - r.start) }}</b><p class="s g">{{ F.spacesLabel(picked()) }}</p> }</div><button class="btn" [disabled]="!ready() || busy()" (click)="go()">{{ ready() ? 'Continuar' : 'Faltan ' + F.span(missing()) }}</button> } @else { <button class="btn w" disabled>Elige al menos {{ F.span(min()).replace('1 h', '1 hora') }}</button> }</div>
    <ng-template #sum><b class="tt">Tu reserva</b><p class="s g">{{ F.longDate(date()) }}</p><p class="t big">{{ F.range(sel()!.start, sel()!.end) }}</p><div class="chips"><span class="badge warn" style="color:var(--noche)"><i class="ph ph-clock"></i>{{ F.span(sel()!.end - sel()!.start) }}</span><span class="badge"><i class="ph ph-soccer-ball"></i>{{ F.plural(ids().length, 'cancha', 'canchas') }}</span></div>
      <div class="its">@for (i of items(); track i.id) { <div><div class="row sb"><b>{{ i.name }}</b><b>{{ F.money(i.total) }}</b></div>@for (p of i.parts; track $index) { <p class="s g">{{ F.span(p.minutes) }} a {{ F.money(p.rate, true) }} la hora</p> }</div> }</div>
      <div class="row sb tot"><b>Total</b><b>{{ F.money(total()) }}</b></div>@if (info.value(); as f) { <div class="row sb"><span class="g">{{ f.depositPercent === 100 ? 'Pagas hoy' : 'Anticipo hoy (' + f.depositPercent + ' %)' }}</span><span>{{ F.money(dep()) }}</span></div><div class="row sb"><span class="g">Pagas en la cancha</span><span>{{ F.money(total() - dep()) }}</span></div> }</ng-template>
    @if (detail() && ready()) { <app-modal title="Tu reserva" (closed)="detail.set(false)"><div class="stack s12 inm"><ng-container [ngTemplateOutlet]="sum" /></div><ng-container ft><button class="btn o" (click)="detail.set(false)">Cambiar selección</button><button class="btn" [disabled]="busy()" (click)="go()">Continuar</button></ng-container></app-modal> }
    @if (clash(); as c) { <app-modal [title]="c.name + ' no está libre a esa hora'" (closed)="clash.set(null)"><p>{{ c.text }}</p><div class="stack s8" role="radiogroup" aria-label="Opciones">
      <button class="opt" role="radio" [attr.aria-checked]="keep()" (click)="keep.set(true)"><span class="rad"></span><span class="f1"><b>Seguir con {{ F.plural(ids().length, 'cancha', 'canchas') }}</b><br><span class="s g">{{ F.range(sel()!.start, sel()!.end) }}, {{ F.spacesLabel(picked()).toLowerCase() }}</span></span><b>{{ F.money(total()) }}</b></button>
      @if (c.later; as l) { <button class="opt" role="radio" [attr.aria-checked]="!keep()" (click)="keep.set(false)"><span class="rad"></span><span class="f1"><b>Reservar las {{ l.ids.length }} más {{ l.start > sel()!.start ? 'tarde' : 'temprano' }}</b><br><span class="s g">{{ F.range(l.start, l.end) }}, todas libres</span></span><b>{{ F.money(l.total) }}</b></button> }</div>
      <ng-container ft><button class="btn o" (click)="clash.set(null); sel.set(null)">Elegir otra hora</button><button class="btn" (click)="solve(c)">{{ keep() ? 'Seguir con ' + F.plural(ids().length, 'cancha', 'canchas') : 'Reservar las ' + c.later!.ids.length }}</button></ng-container></app-modal> }`,
  styles: `.pg{padding:42px 0 72px;display:grid;grid-template-columns:minmax(0,1fr) 350px;gap:32px;align-items:start} .col0{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;min-width:0} aside{position:sticky;top:98px;display:grid;gap:13px;margin-top:104px} .tt{font-size:17px} .big{font-size:26px} .its{display:grid;gap:13px;border-top:1px solid var(--linea);padding-top:14px} .its>div+div{border-top:1px solid var(--linea);padding-top:13px} .tot{border-top:2px solid var(--noche);padding-top:14px;font-size:19px} aside .btn{margin-top:6px}
    .more{display:grid;gap:10px} .leg{display:flex;gap:18px} .leg span{display:flex;gap:7px;align-items:center} .sw0{width:18px;height:18px;border:1.5px solid var(--linea-2);border-radius:5px;background-color:#fff} .sw0.y{background:var(--peto);border:2px solid var(--noche)} .sw0.hatch{border:0}
    .gridw{border:1.5px solid var(--linea-2);border-radius:16px;overflow-x:auto} .gt{display:grid;grid-template-columns:66px repeat(var(--n),minmax(118px,1fr))} .hd{border:0;border-left:1px solid var(--linea);background:#fff;padding:9px 10px 12px;text-align:left;display:grid;gap:7px;border-bottom:1.5px solid var(--linea-2);align-content:start} .corner{border-bottom:1.5px solid var(--linea-2)} .hd img{width:100%;border-radius:8px;height:54px;object-fit:cover} .hd.sel{background:#fff1cf} .hd.no{background:#f0f4f2;color:var(--gris-2)} .ln{display:flex;gap:8px;line-height:1.3} .k{font-size:13px;color:var(--gris)} .no .k{color:inherit} .box{flex:none;width:21px;height:21px;border:2px solid #97a39d;border-radius:6px;background:#fff;margin-top:1px} .box.on{border-color:var(--cesped);background:var(--cesped) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18' fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4.5 9.5l3 3 6-6.5'/%3E%3C/svg%3E")} .no .box{background:var(--apagado);border-color:var(--linea-2)}
    .times span{display:block;height:34px;line-height:34px;text-align:right;padding-right:10px;font-size:13px;color:var(--gris)} .times .h{font-weight:700;font-size:14.5px;color:var(--noche)} .cl{position:relative;border-left:1px solid var(--linea)} .cl.sel{background:#fffcf0} .ce{display:block;width:100%;height:34px;border:0;border-top:1px solid #edf1ef;background:none;color:var(--cesped);font-size:13px;font-weight:700;padding:0;white-space:nowrap} .ce.h{border-top-color:var(--linea-2)} .ce:first-of-type{border-top:0} .ce:hover:not(:disabled){background:#e6f5ec} .ce:disabled{cursor:not-allowed} .bs{position:absolute;left:4px;right:4px;border-radius:7px;display:grid;place-items:center;font-size:13px;font-weight:600;color:var(--gris);pointer-events:none;overflow:hidden}
    .pick{position:absolute;left:2px;right:2px;border:2.5px solid var(--noche);border-radius:10px;background:repeating-linear-gradient(transparent 0 33px,#17223b24 33px 34px),var(--peto);text-align:center;font-size:13.5px;line-height:1.25;padding-top:6px;pointer-events:none;z-index:2} .pick.one{padding-top:5px} .du{display:block;margin-top:9px} .gr{position:absolute;left:50%;translate:-50% 0;width:60px;height:26px;border:0;background:none;pointer-events:auto;cursor:ns-resize;touch-action:none;padding:0} .gr::after{content:'';display:block;width:30px;height:8px;margin:auto;border-radius:5px;background:var(--noche);border:1.5px solid #fff;box-sizing:content-box} .up{top:-14px} .dn{bottom:-14px} .mbar{display:none}
    @media(max-width:900px){.pg{grid-template-columns:minmax(0,1fr);padding:22px 0 30px} aside{display:none} .gridw{margin:0 -8px} .gt{grid-template-columns:50px repeat(var(--n),minmax(80px,1fr))} .hd{padding:7px 6px 9px;text-align:center;position:relative} .hd img{height:48px} .box{position:absolute;left:11px;top:12px;width:19px;height:19px;border-color:#17223b;box-shadow:0 0 0 1px #fff} .box.on{border-color:#fff} .ln{display:block;font-size:14px} .k{font-size:12.5px} .ce{height:44px} .ce,.bs{font-size:12.5px} .times span{height:44px;line-height:44px;padding-right:6px;font-size:12.5px} .times .h{font-size:14px} .pick b span{display:block} .pick.one{padding-top:2px} .pick.one b{line-height:1.15} .pick{font-size:13px;background:repeating-linear-gradient(transparent 0 43px,#17223b24 43px 44px),var(--peto)} .mbar{display:flex;gap:14px;justify-content:space-between;align-items:center;position:sticky;bottom:0;background:#fff;border-top:1px solid var(--linea);padding:13px 16px calc(13px + var(--abajo));z-index:10} .mbar .p{font-size:19px}}`,
  host: { '(document:visibilitychange)': 'fresh()' },
})
export class SchedulePicker implements OnDestroy {
  F = F; steps = STEPS; api = inject(Api); router = inject(Router); toast = inject(Toast);
  slug = input.required<string>(); fecha = input<string>(); inicio = input<string>(); fin = input<string>(); cancha = input<string>(); hora = input<string>();
  info = query(() => `/facilities/${encodeURIComponent(this.slug())}`);
  days = query(() => `/facilities/${encodeURIComponent(this.slug())}/days`, { params: () => ({ from: today(), count: 31 }) });
  date = signal(''); sel = signal<Sel | null>(null); ids = signal<string[]>([]); busy = signal(false); detail = signal(false); keep = signal(true);
  clash = signal<{ name: string; text: string; later: { ids: string[]; start: number; end: number; total: number } | null } | null>(null);
  av = query<Availability>(() => (this.date() ? `/facilities/${encodeURIComponent(this.slug())}/availability` : null), { params: () => ({ date: this.date() }) });
  private narrow = matchMedia('(max-width: 900px)'); private small = signal(this.narrow.matches); private first = true; private off?: () => void;
  private row = computed(() => (this.small() ? 44 : ROW));
  y = (m: number) => ((m - (this.av.value()?.open ?? 0)) / 30) * this.row();
  rows = computed(() => { const a = this.av.value(); return a && !a.closed ? half(a.open, a.close - 30) : []; });
  picked = computed(() => (this.av.value()?.spaces ?? []).filter((s) => this.ids().includes(s.id)));
  min = computed(() => Math.max(60, ...this.picked().map((s) => s.minMinutes)));
  missing = computed(() => { const s = this.sel(); return s ? Math.max(0, this.min() - (s.end - s.start)) : this.min(); });
  ready = computed(() => !!this.sel() && !this.missing() && !!this.ids().length);
  items = computed(() => { const r = this.sel(); return r ? this.picked().map((s) => ({ id: s.id, name: s.name, ...quote(s, r.start, r.end) })) : []; });
  total = computed(() => this.items().reduce((t, i) => t + Math.round(i.total * 100), 0) / 100);
  dep = computed(() => Math.round(this.total() * (this.info.value()?.depositPercent ?? 0)) / 100);
  more = computed(() => { const r = this.sel(), a = this.av.value(); return r && a ? a.spaces.filter((s) => !this.ids().includes(s.id) && free(s, r.start, r.end, a.past)) : []; });
  /** Franjas no disponibles, unidas: fuera de horario, ya pasadas u ocupadas. */
  blocks = computed(() => {
    const a = this.av.value(), out: Record<string, { start: number; end: number; text: string }[]> = {};
    for (const s of a?.spaces ?? []) {
      const l = s.busy.map((b) => ({ start: Math.max(a!.open, Math.floor(b.start / 30) * 30), end: Math.min(a!.close, Math.ceil(b.end / 30) * 30), text: 'Ocupado' })), p = Math.min(a!.close, Math.ceil(a!.past / 30) * 30);
      if (p > a!.open) { for (const b of l) b.start = Math.max(b.start, p); l.unshift({ start: a!.open, end: p, text: 'Ya pasó' }); }
      if (s.open > a!.open) l.unshift({ start: a!.open, end: s.open, text: 'Cerrado' });
      if (s.close < a!.close) l.push({ start: s.close, end: a!.close, text: 'Cerrado' });
      out[s.id] = l.filter((b) => b.end > b.start);
    }
    return out;
  });
  /** El precio se escribe donde empieza cada tarifa, en la primera casilla libre. */
  tags = computed(() => {
    const out: Record<string, Record<number, string>> = {}, r = this.sel(), sm = this.small();
    for (const s of this.av.value()?.spaces ?? []) {
      let last = -1; out[s.id] = {};
      for (const m of this.rows()) {
        if (!this.ok(s, m) || (r && this.ids().includes(s.id) && m >= r.start && m < r.end)) continue;
        const rate = s.prices.find((p) => p.start <= m && m < p.end)?.rate ?? 0;
        if (rate !== last) { out[s.id][m] = `${F.money(rate, true)}${sm ? '/hora' : ' la hora'}`; last = rate; }
      }
    }
    return out;
  });

  constructor() {
    const c = inject(Chrome).use({ title: 'Elige tu horario', bar: true, to: () => void this.router.navigate(['/canchas', this.slug()]) });
    const onSize = () => this.small.set(this.narrow.matches); this.narrow.addEventListener('change', onSize); this.off = () => this.narrow.removeEventListener('change', onSize);
    effect(() => { const f = this.info.value(); if (f) c.title(f.name); });
    effect(() => { const f = this.fecha(); untracked(() => { if (!this.date()) this.date.set(f && f >= today() ? f : nextSaturday()); }); });
    // Al llegar con una hora elegida (o al volver de iniciar sesión) se restaura la selección si sigue libre.
    effect(() => {
      const a = this.av.value(); if (!a) return;
      untracked(() => {
        if (this.first) {
          this.first = false;
          const want = (this.cancha() ?? '').split(',').filter((i) => a.spaces.some((s) => s.id === i)), start = Number(this.inicio());
          if (want.length && this.inicio() && start % 30 === 0) {
            const end = Number(this.fin()) || start + 60, l = want.filter((i) => free(a.spaces.find((s) => s.id === i)!, start, end, a.past));
            if (l.length) { this.ids.set(l); this.sel.set({ start, end }); }
          }
        } else this.keepValid(a);
        const at = this.sel()?.start ?? Number(this.hora() || 0);
        if (at) setTimeout(() => { const el = document.querySelector('.gridw'); if (el && el.getBoundingClientRect().height > innerHeight) scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY + this.y(at) - innerHeight / 2) }); });
      });
    });
  }
  ngOnDestroy() { this.off?.(); }
  fresh() { if (document.visibilityState === 'visible') void this.av.reload(); }
  private keepValid(a: Availability) { const r = this.sel(); this.ids.update((l) => l.filter((i) => { const s = a.spaces.find((x) => x.id === i); return s && (!r || free(s, r.start, r.end, a.past)); })); if (!this.ids().length) this.sel.set(null); }
  setDate(d: string) { if (d === this.date()) return; this.sel.set(null); this.date.set(d); }
  ok = (s: AvSpace, m: number) => free(s, m, m + 30, this.av.value()!.past);
  taken = (s: AvSpace) => { const r = this.sel(); return !!r && !free(s, r.start, r.end, this.av.value()!.past); };
  private allFree = (l: AvSpace[], a: number, b: number) => l.every((s) => free(s, a, b, this.av.value()!.past));

  tap(s: AvSpace, m: number) {
    const r = this.sel(), mine = this.ids().includes(s.id), start = m, end = m + 30;
    if (!r) {
      // Con varias canchas marcadas se toman las que estén libres a esa hora.
      const armed = mine ? this.picked().filter((x) => this.ok(x, m)) : [s];
      this.ids.set(armed.map((x) => x.id)); this.sel.set({ start, end }); return;
    }
    if (!mine) { if (this.taken(s) || m < r.start || m >= r.end) { this.ids.set([s.id]); this.sel.set({ start, end }); } else this.ids.set([...this.ids(), s.id]); return; }
    if (m >= r.start && m < r.end) return;
    const next = m < r.start ? { start, end: r.end } : { start: r.start, end };
    if (this.allFree(this.picked(), next.start, next.end)) this.sel.set(next);
    else { this.ids.set([s.id]); this.sel.set({ start, end }); }
  }
  /** Tocar dentro de la selección la recorta; las asas permiten ajustarla con precisión. */
  private resize(edge: 'start' | 'end', m: number) {
    const r = this.sel(); if (!r) return;
    const step = 30, dir = edge === 'end' ? (m > r.end ? 1 : -1) : m > r.start ? 1 : -1;
    let cur = { ...r };
    while (cur[edge] !== m) { const n = { ...cur, [edge]: cur[edge] + dir * step }; if (n.end - n.start < 30 || !this.allFree(this.picked(), n.start, n.end)) break; cur = n; }
    if (cur.start !== r.start || cur.end !== r.end) this.sel.set(cur);
  }
  drag(e: PointerEvent, edge: 'start' | 'end', col: HTMLElement) {
    e.preventDefault();
    const el = e.target as HTMLElement, top = () => col.getBoundingClientRect().top, open = this.av.value()!.open;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => this.resize(edge, open + Math.round((ev.clientY - top()) / this.row()) * 30), up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  nudge(e: KeyboardEvent, edge: 'start' | 'end') { const d = e.key === 'ArrowDown' ? 30 : e.key === 'ArrowUp' ? -30 : 0; if (!d) return; e.preventDefault(); this.resize(edge, this.sel()![edge] + d); }

  toggle(s: AvSpace) {
    if (this.ids().includes(s.id)) { this.ids.update((l) => l.filter((i) => i !== s.id)); if (!this.ids().length) this.sel.set(null); return; }
    if (!this.taken(s)) { this.ids.set([...this.ids(), s.id]); return; }
    const r = this.sel()!, a = this.av.value()!, h = hit(s, r.start, r.end), want = [...this.picked(), s], len = r.end - r.start;
    const starts = half(a.open, a.close - len).filter((m) => m !== r.start && this.allFree(want, m, m + len)), later = starts.find((m) => m > r.start) ?? starts.reverse()[0];
    this.keep.set(true);
    this.clash.set({ name: s.name, text: h ? `Está ocupada de ${F.range(h.start, h.end)} y tu reserva va de ${F.range(r.start, r.end)}.` : `Atiende de ${F.range(s.open, s.close)} y tu reserva va de ${F.range(r.start, r.end)}.`, later: later == null ? null : { ids: want.map((x) => x.id), start: later, end: later + len, total: want.reduce((t, x) => t + quote(x, later, later + len).total, 0) } });
  }
  solve(c: NonNullable<ReturnType<typeof this.clash>>) { if (!this.keep() && c.later) { this.ids.set(c.later.ids); this.sel.set({ start: c.later.start, end: c.later.end }); } this.clash.set(null); }
  all() { const a = this.av.value()!; this.ids.set(this.ids().length === a.spaces.length ? [] : a.spaces.map((s) => s.id)); }
  addAll() { this.ids.set([...this.ids(), ...this.more().map((s) => s.id)]); }

  async go() {
    const r = this.sel()!, f = this.info.value(); if (this.busy() || !f) return;
    const url = this.router.createUrlTree(['/canchas', this.slug(), 'horario'], { queryParams: { fecha: this.date(), inicio: r.start, fin: r.end, cancha: this.ids().join() } }).toString();
    if (!this.api.user()) { await this.router.navigate(['/iniciar-sesion'], { queryParams: { volver: url } }); return; }
    this.busy.set(true);
    try {
      const { id } = await this.api.post('/bookings/hold', { facilityId: f.id, date: this.date(), ...r, spaceIds: this.ids() });
      await this.router.navigateByUrl(url, { replaceUrl: true });
      await this.router.navigate(['/reservar', id]);
    } catch (e) { this.detail.set(false); this.toast.error(e); if (e instanceof ApiError && e.status === 409) await this.av.reload(); } finally { this.busy.set(false); }
  }
}

/** Formulario de tarjeta en modo de prueba. */
@Component({
  selector: 'app-card', changeDetection: OnPush, imports: [Field],
  template: `<div class="stack s12"><p class="note warn s"><i class="ph ph-flask"></i><span><b>Modo de prueba.</b> No se cobra dinero real. Usa la tarjeta 4242 4242 4242 4242, cualquier fecha futura y cualquier código.</span></p>
    <app-field label="Número de la tarjeta" [err]="err().number"><input inputmode="numeric" autocomplete="cc-number" placeholder="0000 0000 0000 0000" maxlength="23" [value]="n()" (input)="num($any($event.target))"></app-field>
    <div class="two"><app-field label="Vence" [err]="err().exp"><input inputmode="numeric" autocomplete="cc-exp" placeholder="MM/AA" maxlength="5" [value]="x()" (input)="exp($any($event.target))"></app-field><app-field label="Código" [err]="err().cvv"><input inputmode="numeric" autocomplete="cc-csc" placeholder="CVV" maxlength="4" [value]="c()" (input)="c.set($any($event.target).value)"></app-field></div></div>`,
})
export class Card {
  n = signal(''); x = signal(''); c = signal(''); err = signal<{ number?: string; exp?: string; cvv?: string }>({});
  num(el: HTMLInputElement) { el.value = el.value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '); this.n.set(el.value); }
  exp(el: HTMLInputElement) { const d = el.value.replace(/\D/g, '').slice(0, 4); el.value = d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; this.x.set(el.value); }
  token() { const r = cardToken(this.n(), this.x(), this.c()); this.err.set(r.error ? { [r.field!]: r.error } : {}); return r.token; }
}

@Component({
  selector: 'app-checkout', changeDetection: OnPush, imports: [Steps, Wait, Card, Field, FormsModule, Modal, RouterLink],
  template: `<div class="cont pg">@if (q.value(); as b) { <div class="col0"><app-steps [list]="steps" [at]="2" /><h1>Confirma y paga</h1>
      @if (gone()) { <div class="card stack"><h2>Se acabó el tiempo</h2><p>Soltamos la cancha para que otro equipo pueda tomarla. Si sigue libre, puedes elegirla de nuevo.</p><a class="btn" style="justify-self:start" [routerLink]="['/canchas', b.facility.slug, 'horario']" [queryParams]="again(b)">Elegir la hora otra vez</a></div> } @else {
      <p class="note warn"><i class="ph ph-hourglass"></i><span>Guardamos tu cancha por <b>{{ clock() }}</b> mientras pagas.</span></p>
      <div class="mob"><b>{{ b.facility.name }}, {{ F.spacesLabel(b.spaces) }}</b><p class="s g">{{ F.longDate(b.date) }}, {{ F.range(b.start, b.end) }}</p></div>
      <section><h2>¿Cuánto pagas hoy?</h2><div class="op2" role="radiogroup" aria-label="Cuánto pagas hoy">@if (b.depositPercent < 100) { <button class="opt" role="radio" [attr.aria-checked]="option() === 'DEPOSIT'" (click)="option.set('DEPOSIT')"><span class="rad"></span><span><b>{{ b.deposit ? 'Anticipo' : 'Sin anticipo' }}</b><br><span class="s g">{{ F.money(b.deposit) }} hoy y {{ F.money(b.total - b.deposit) }} en la cancha</span></span></button> }<button class="opt" role="radio" [attr.aria-checked]="option() === 'FULL'" (click)="option.set('FULL')"><span class="rad"></span><span><b>Total</b><br><span class="s g">{{ F.money(b.total) }} hoy</span></span></button></div></section>
      @if (pay()) { <section><h2>Forma de pago</h2><div class="stack s8" role="radiogroup" aria-label="Forma de pago">@if (cat.value()?.paymentProvider) { <div class="opt cardb" [class.on]="method() === 'CARD'"><button class="hd" role="radio" [attr.aria-checked]="method() === 'CARD'" (click)="method.set('CARD')"><span class="rad" [class.x]="method() === 'CARD'"></span><i class="ph ph-credit-card"></i><b>Tarjeta de crédito o débito</b></button>@if (method() === 'CARD') { <app-card /> }</div> }
        <button class="opt" role="radio" [attr.aria-checked]="method() === 'TRANSFER'" (click)="method.set('TRANSFER')"><span class="rad"></span><i class="ph ph-bank"></i><span><b>Transferencia bancaria</b><br><span class="s g">El complejo confirma cuando recibe el pago</span></span></button></div></section> }
      <section><h2>Quién reserva</h2><div class="two one"><app-field label="Nombre" [err]="act.fields()['name']"><input autocomplete="name" [(ngModel)]="f.name"></app-field><app-field label="Celular" [err]="act.fields()['phone']"><input type="tel" autocomplete="tel" [(ngModel)]="f.phone"></app-field></div><app-field label="Mensaje para el complejo (opcional)"><textarea maxlength="300" [(ngModel)]="f.message"></textarea></app-field></section>
      <p class="note"><i class="ph ph-calendar-x"></i><span>@if (b.canCancelFree) { <b>Cancela gratis hasta el {{ until(b) }}.</b> Después no se devuelve el anticipo. } @else { <b>Esta reserva ya no se puede cancelar gratis</b> porque falta poco para el partido. }</span></p>
      <label class="chk"><input type="checkbox" [(ngModel)]="f.terms"><span>Acepto las condiciones del complejo</span></label>
      @if (act.fields()['terms'] || act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i><span>{{ e }}</span></p> } }</div>
    <aside class="card"><b class="tt">Tu reserva</b><img [src]="F.img(b.facility.image)" alt=""><div><b>{{ b.facility.name }}</b><p class="s g">{{ F.spacesLabel(b.spaces) }}{{ b.spaces.length === 1 ? ', ' + F.spaceKind(b.spaces[0]).toLowerCase() : '' }}<br>{{ F.longDate(b.date) }}, {{ F.range(b.start, b.end) }}</p></div><hr class="div">@for (s of b.spaces; track s.id) { <div class="row sb"><span class="g">{{ b.spaces.length > 1 ? s.name : 'Alquiler' }}, {{ F.span(b.end - b.start) }}</span><span>{{ F.money(s.price) }}</span></div> }<div class="row sb"><span class="g">Pagas hoy</span><b>{{ F.money(pay()) }}</b></div><div class="row sb"><span class="g">Pagas en la cancha</span><span>{{ F.money(b.total - pay()) }}</span></div>@if (!gone()) { <button class="btn w" [disabled]="act.busy()" (click)="go()">{{ label() }}</button> }</aside>
    } @else { <app-wait [q]="q" [rows]="[60, 200, 300]" /> }</div>
    @if (q.value() && !gone()) { <div class="mbar"><div><span class="s g">Pagas hoy</span><br><b class="p">{{ F.money(pay()) }}</b></div><button class="btn" [disabled]="act.busy()" (click)="go()">{{ label() }}</button></div> }
    @if (asking()) { <app-modal title="¿Salir sin reservar?" (closed)="answer(false)"><p>Si sales ahora, soltaremos la <b>{{ F.spacesLabel(q.value().spaces) }} del {{ F.dow(q.value().date) }} a las {{ F.hm(q.value().start) }}</b> y otro equipo podrá tomarla.</p><p class="note warn"><i class="ph ph-hourglass"></i><span>Te quedan <b>{{ clock() }}</b> para terminar.</span></p><ng-container ft><button class="btn od" (click)="answer(true)">Salir y soltar la cancha</button><button class="btn" (click)="answer(false)">Seguir reservando</button></ng-container></app-modal> }`,
  styles: `.pg{padding:42px 0 72px;display:grid;grid-template-columns:minmax(0,1fr) 374px;gap:40px;align-items:start} .pg>app-wait{grid-column:1/-1} .col0{display:grid;gap:26px;min-width:0} section{display:grid;gap:15px} aside{position:sticky;top:98px;display:grid;gap:15px;margin-top:106px} aside img{border-radius:12px;width:100%;height:128px;object-fit:cover} .tt{font-size:17px} .op2{display:grid;grid-template-columns:1fr 1fr;gap:10px} .opt i{font-size:24px} .cardb{display:grid;gap:14px;cursor:default} .hd{display:flex;align-items:center;gap:13px;border:0;background:none;padding:0;text-align:left} .rad.x{border:7px solid var(--cesped)} .mob,.mbar{display:none}
    @media(max-width:900px){.pg{grid-template-columns:minmax(0,1fr);padding:22px 0 28px} aside{display:none} .op2,.one{grid-template-columns:1fr} .mob{display:block} .mbar{display:flex;justify-content:space-between;align-items:center;position:sticky;bottom:0;background:#fff;border-top:1px solid var(--linea);padding:12px 16px calc(12px + var(--abajo));z-index:10} .mbar .p{font-size:20px}}`,
})
export class Checkout implements OnDestroy {
  F = F; steps = STEPS; api = inject(Api); router = inject(Router); cat = inject(CatalogStore); toast = inject(Toast); act = action(); id = input.required<string>();
  q = query(() => `/bookings/${this.id()}`); option = signal<'DEPOSIT' | 'FULL'>('DEPOSIT'); method = signal<'CARD' | 'TRANSFER'>('CARD');
  private skew = 0; private tick = signal(Date.now()); private t = setInterval(() => this.tick.set(Date.now()), 1000); private done = false;
  f = { name: this.api.user()!.name, phone: F.phone(this.api.user()!.phone), message: '', terms: false };
  left = computed(() => { const b = this.q.value(); return b?.holdExpiresAt ? Math.max(0, Math.floor((new Date(b.holdExpiresAt).getTime() - this.tick() - this.skew) / 1000)) : 0; });
  clock = computed(() => `${Math.floor(this.left() / 60)}:${String(this.left() % 60).padStart(2, '0')}`);
  gone = computed(() => { const b = this.q.value(); return !!b && (b.status !== 'HOLD' || !this.left()); });
  pay = computed(() => { const b = this.q.value(); return !b ? 0 : this.option() === 'FULL' ? b.total : b.deposit; });
  label = computed(() => (this.act.busy() ? 'Procesando…' : !this.pay() ? 'Reservar' : this.method() === 'CARD' ? `Pagar ${F.money(this.pay())}` : 'Reservar y transferir'));
  asking = signal(false); private resolve?: (v: boolean) => void; private card = viewChild(Card);
  constructor() {
    inject(Chrome).use({ title: 'Confirma y paga', bar: true });
    effect(() => { const b = this.q.value(); if (!b) return; untracked(() => { this.skew = new Date(b.now).getTime() - Date.now(); if (b.depositPercent === 100) this.option.set('FULL'); if (b.status !== 'HOLD' && b.status !== 'EXPIRED' && !this.done) { this.done = true; void this.router.navigate(['/reservas', b.id], { replaceUrl: true }); } }); });
    effect(() => { if (this.cat.value() && !this.cat.value()!.paymentProvider) this.method.set('TRANSFER'); });
  }
  ngOnDestroy() { clearInterval(this.t); }
  until = (b: any) => { const l = F.local(b.freeCancelUntil, b.facility.timezone); return `${F.dow(l.date)} ${F.day(l.date)} a las ${F.hm(l.min)}`; };
  again = (b: any) => ({ fecha: b.date, inicio: b.start, fin: b.end, cancha: b.spaces.map((s: any) => s.id).join() });
  async go() {
    await this.act.run(async () => {
      if (!this.f.terms) throw new Error('Acepta las condiciones del complejo para continuar');
      let token: string | undefined;
      if (this.pay() && this.method() === 'CARD') { token = this.card()?.token(); if (!token) throw new Error('Revisa los datos de la tarjeta'); }
      try { await this.api.post(`/bookings/${this.id()}/checkout`, { option: this.option(), method: this.method(), token, name: this.f.name, phone: this.f.phone, message: this.f.message || undefined, terms: true }); }
      catch (e) {
        // Si se cortó la red tras enviar, se consulta el estado antes de ofrecer otro cobro.
        if (e instanceof ApiError && (e.offline || e.code === 'HOLD_EXPIRED')) await this.q.reload();
        throw e;
      }
      this.done = true;
      await this.router.navigate(['/reservas', this.id(), 'lista'], { replaceUrl: true });
    });
  }
  leave(): boolean | Promise<boolean> { if (this.done || !this.q.value() || this.gone()) return true; if (!this.api.user()) return true; this.asking.set(true); return new Promise((r) => (this.resolve = r)); }
  answer(out: boolean) { this.asking.set(false); if (out) { this.done = true; void this.api.del(`/bookings/${this.id()}/hold`).catch(() => {}); } this.resolve?.(out); }
}

async function invite(b: any, toast: Toast) { if ((await share('Partido en Canchea', inviteText(b), shareUrl(b))) === 'copied') toast.show('Copiamos la invitación. Pégala en el chat del equipo.'); }

@Component({
  selector: 'app-success', changeDetection: OnPush, imports: [Wait, Qr, RouterLink],
  template: `@if (q.value(); as b) { <section class="hero"><span class="ok"><i [class]="'ph ph-' + (b.status === 'PENDING' ? 'hourglass' : 'check')"></i></span><h1>{{ b.status === 'PENDING' ? 'Apartamos tu cancha' : 'La cancha es tuya' }}</h1><p>{{ b.payStatus === 'VALIDATING' ? 'El complejo la confirmará cuando reciba tu transferencia.' : b.status === 'PENDING' ? 'El complejo revisará tu reserva y te avisaremos.' : 'Te enviamos la confirmación a tu correo.' }}</p></section>
    <div class="tk"><div class="stack s8"><p class="t d">{{ F.longDate(b.date) }}</p><p class="t h">{{ F.range(b.start, b.end) }}</p><b>{{ b.facility.name }}, {{ F.spacesLabel(b.spaces) }}</b><p class="s g">{{ b.facility.address }}{{ b.facility.reference ? '. ' + b.facility.reference : '' }}</p><hr class="div" style="margin:10px 0">@if (b.spaces.length > 1) { @for (s of b.spaces; track s.id) { <div class="row sb"><span class="g">{{ s.name }}, {{ F.span(b.end - b.start) }}</span><span>{{ F.money(s.price) }}</span></div> }<div class="row sb"><span class="g">Total</span><b>{{ F.money(b.total) }}</b></div> }<div class="row sb"><span class="g">{{ b.payStatus === 'VALIDATING' ? 'Transferencia por validar' : 'Pagaste hoy' }}</span><span>{{ F.money(b.payStatus === 'VALIDATING' ? sum(b.payments) : b.paid) }}</span></div><div class="row sb"><span class="g">Pagas en la cancha</span><span>{{ F.money(b.payStatus === 'VALIDATING' ? b.total - sum(b.payments) : b.due) }}</span></div></div><div class="qr"><app-qr [text]="b.code" /><span class="s g">Código de reserva</span><b>{{ b.code }}</b></div></div>
    @if (b.payStatus === 'VALIDATING') { <p class="note warn in"><i class="ph ph-bank"></i><span>Coordina el depósito con {{ b.facility.name }}@if (b.facility.phone) { al <a class="b" [href]="'tel:' + b.facility.phone">{{ F.phone(b.facility.phone) }}</a>} y menciona el código {{ b.code }}.</span></p> }
    <div class="in acts"><button class="btn o" (click)="invite(b)"><i class="ph ph-whatsapp-logo"></i>Avisar al equipo</button><button class="btn o" (click)="cal(b)"><i class="ph ph-calendar-plus"></i>Al calendario</button><button class="btn o" (click)="dir(b.facility)"><i class="ph ph-navigation-arrow"></i>Cómo llegar</button><a class="btn" routerLink="/reservas">Ver mis reservas</a></div>
    } @else { <div class="cont m" style="padding:40px 0"><app-wait [q]="q" /></div> }`,
  styles: `.hero{background:var(--cesped) url(/art/pitch-hero.svg) center/cover;color:#fff;text-align:center;padding:52px 20px 132px;display:grid;justify-items:center;gap:10px} .ok{display:grid;place-items:center;width:76px;height:76px;border-radius:50%;background:var(--peto);color:var(--noche);margin-bottom:14px} .ok i{font-size:38px} .hero h1{font-size:38px} .tk,.in{width:min(712px,100% - 32px);margin:0 auto} .tk{margin-top:-50px;background:#fff;border-radius:18px;box-shadow:0 14px 40px #17223b2b;padding:26px;display:grid;grid-template-columns:1fr auto;gap:26px;position:relative} .d{font-size:21px} .h{font-size:34px} .qr{border-left:2px dashed var(--linea-2);padding-left:26px;display:grid;justify-items:center;align-content:center;gap:4px} .qr b{font-size:19px} .in{margin-top:22px} .acts{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding-bottom:60px} .acts a{grid-column:1/-1}
    @media(max-width:700px){.hero{padding:36px 20px 92px} .hero h1{font-size:36px} .tk{grid-template-columns:1fr} .qr{border:0;border-top:2px dashed var(--linea-2);padding:24px 0 0} .acts{grid-template-columns:1fr;padding-bottom:32px}}`,
})
export class Success { F = F; id = input.required<string>(); toast = inject(Toast); q = query(() => `/bookings/${this.id()}`, { every: 30_000 }); cal = calendarFile; dir = directions; invite = (b: any) => invite(b, this.toast); sum = (l: any[]) => l.filter((p) => p.status !== 'REJECTED').reduce((t, p) => t + p.amount, 0); }

const RATE = ['Elige de 1 a 5 estrellas', 'Mala', 'Regular', 'Buena', 'Muy buena', 'Excelente'];
@Component({
  selector: 'app-review', changeDetection: OnPush, imports: [Modal, Field, FormsModule],
  template: `<app-modal title="¿Qué tal estuvo la cancha?" (closed)="closed.emit(false)"><p class="s g">{{ b().facility.name }}, {{ F.longDate(b().date).toLowerCase() }}</p><div class="st" role="radiogroup" aria-label="Calificación">@for (n of [1, 2, 3, 4, 5]; track n) { <button role="radio" [attr.aria-checked]="rating() === n" [attr.aria-label]="n + ' de 5'" (click)="rating.set(n)"><i [class]="(n <= rating() ? 'ph-fill' : 'ph') + ' ph-star'"></i></button> }</div><b class="c">{{ words[rating()] }}</b><b>¿Qué te gustó?</b><div class="chips">@for (t of all; track t) { <button class="chip" [attr.aria-pressed]="tags().includes(t)" (click)="tog(t)">{{ t }}</button> }</div><app-field label="Cuéntale a otros jugadores"><textarea maxlength="600" [(ngModel)]="text"></textarea></app-field>@if (act.error() || act.fields()['rating']; as e) { <p class="err">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="closed.emit(false)">Ahora no</button><button class="btn" [disabled]="!rating() || act.busy()" (click)="send()">Publicar reseña</button></ng-container></app-modal>`,
  styles: '.st{display:flex;justify-content:center;gap:6px} .st button{border:0;background:none;padding:4px;color:#dc9a00} .st i{font-size:44px !important}',
})
export class Review { F = F; words = RATE; all = ['Césped', 'Iluminación', 'Atención', 'Puntualidad', 'Vestidores', 'Parqueo']; api = inject(Api); act = action(); b = input.required<any>(); closed = output<boolean>(); rating = signal(0); tags = signal<string[]>([]); text = ''; tog(t: string) { this.tags.update((l) => (l.includes(t) ? l.filter((x) => x !== t) : [...l, t])); } send() { return this.act.run(async () => { await this.api.post(`/bookings/${this.b().id}/review`, { rating: this.rating(), tags: this.tags(), comment: this.text }); this.closed.emit(true); }); } }

@Component({
  selector: 'app-booking-row', changeDetection: OnPush, imports: [Badge, RouterLink],
  template: `<article><a [routerLink]="['/reservas', b().id]" tabindex="-1" aria-hidden="true"><img [src]="F.img(b().facility.image)" alt=""></a><div class="i"><app-badge [status]="b().status" /><b class="w">{{ F.midDate(b().date) }}, {{ F.range(b().start, b().end) }}</b><p class="s g">{{ b().facility.name }}<br>{{ F.spacesLabel(b().spaces) }}{{ b().spaces.length === 1 ? ', ' + F.spaceKind(b().spaces[0]).toLowerCase() : '' }}</p></div><div class="a">@if (b().guest) { <span class="g">Te invitaron</span> } @else if (b().payStatus === 'VALIDATING') { <span>El complejo revisa tu transferencia</span> } @else if (b().due && ['CONFIRMED', 'PENDING', 'IN_PLAY'].includes(b().status)) { <span>Debes <b>{{ F.money(b().due) }}</b></span> }
    @if (b().status === 'COMPLETED' && !b().guest) { <a class="link" [routerLink]="['/canchas', b().facility.slug]">Reservar otra vez</a>@if (!b().reviewed) { <button class="link" (click)="review.emit()">Dejar reseña</button> } } @else { <a class="link" [routerLink]="['/reservas', b().id]">Ver detalle</a> }</div></article>`,
  styles: `article{display:grid;grid-template-columns:150px 1fr auto;gap:16px} img{width:100%;height:104px;object-fit:cover;border-radius:12px} .i{display:grid;gap:3px;justify-items:start;align-content:start} .a{display:grid;gap:3px;justify-items:end;align-content:start;padding-top:6px;text-align:right} @media(max-width:700px){article{grid-template-columns:88px 1fr} img{height:88px} .a{grid-column:2;justify-items:start;text-align:left;padding:0}}`,
})
export class BookingRow { F = F; b = input.required<any>(); review = output<void>(); }

@Component({
  selector: 'app-my-bookings', changeDetection: OnPush, imports: [Wait, BookingRow, Review, RouterLink],
  template: `<div class="cont m pg">@if (q.savedAt(); as s) { <p class="note" role="status"><i class="ph ph-wifi-slash"></i><span class="f1">Sin conexión. Ves lo guardado a las {{ F.hm(F.local(s).min) }}.</span><button class="link" (click)="q.reload()">Reintentar</button></p> }<h1>Mis reservas</h1><div class="tabs" role="tablist">@for (t of tabs(); track t[0]) { <button role="tab" [attr.aria-selected]="tab() === t[0]" (click)="tab.set(t[0])">{{ t[1] }}</button> }</div>
    @if (q.value()) { <div class="lines">@for (b of shown(); track b.id) { <app-booking-row [b]="b" (review)="rev.set(b)" /> } @empty { <div class="empty"><i class="ph ph-calendar-blank"></i><p>{{ tab() === 'next' ? 'No tienes partidos por jugar.' : tab() === 'past' ? 'Aquí verás los partidos que ya jugaste.' : 'No has cancelado reservas.' }}</p>@if (tab() === 'next') { <a class="btn" style="margin-top:16px" routerLink="/buscar">Buscar canchas</a> }</div> }</div>
      @if (tab() === 'next' && recent().length) { <h2 class="mt">Jugaste hace poco</h2><div class="lines">@for (b of recent(); track b.id) { <app-booking-row [b]="b" (review)="rev.set(b)" /> }</div> } } @else { <app-wait [q]="q" [rows]="[104, 104, 104]" [back]="['/', 'Ir al inicio']" /> }</div>
    @if (rev(); as b) { <app-review [b]="b" (closed)="closeRev($event)" /> }`,
  styles: `.pg{padding-block:44px 80px;display:grid;gap:20px} app-booking-row{display:block} @media(max-width:900px){.pg{padding-block:24px 32px}}`,
})
export class MyBookings {
  F = F; toast = inject(Toast); router = inject(Router); resena = input<string>(); q = query<any[]>(() => '/bookings', { cache: 'canchea_mis_reservas', every: 60_000 }); tab = signal<'next' | 'past' | 'off'>('next'); rev = signal<any>(null);
  by = computed(() => { const l = this.q.value() ?? [], live = (b: any) => ['PENDING', 'CONFIRMED', 'IN_PLAY'].includes(b.status) && new Date(b.endAt) > new Date(); return { next: l.filter(live).sort((a, b) => a.startAt.localeCompare(b.startAt)), past: l.filter((b) => !live(b) && b.status !== 'CANCELLED'), off: l.filter((b) => b.status === 'CANCELLED') }; });
  shown = computed(() => this.by()[this.tab()]); recent = computed(() => this.by().past.filter((b) => b.status === 'COMPLETED' && !b.guest && !b.reviewed && b.date > addDays(today(), -30)).slice(0, 2));
  tabs = computed<['next' | 'past' | 'off', string][]>(() => [['next', `Próximas${this.by().next.length ? ` (${this.by().next.length})` : ''}`], ['past', 'Anteriores'], ['off', 'Canceladas']]);
  constructor() { let used = false; effect(() => { const b = this.resena() && this.q.value()?.find((x) => x.id === this.resena() && !x.reviewed); if (b && !used) { used = true; untracked(() => this.rev.set(b)); } }); }
  closeRev(ok: boolean) { this.rev.set(null); if (this.resena()) void this.router.navigate([], { queryParams: {}, replaceUrl: true }); if (ok) { this.toast.show('Publicamos tu reseña. ¡Gracias!'); void this.q.reload(); } }
}

@Component({
  selector: 'app-booking-detail', changeDetection: OnPush, imports: [Wait, Badge, Qr, Modal, Card, Days, Review, Move],
  template: `<div class="cont pg">@if (q.value(); as b) { <div class="top stack s8"><div class="row wrap"><app-badge [status]="b.status" /><span class="s g">Reserva {{ b.code }}</span></div><h1>{{ F.longDate(b.date) }}, {{ F.range(b.start, b.end) }}</h1></div>
      <div class="grid"><div class="stack s24"><img class="ph0" [src]="F.img(b.facility.image)" alt=""><div class="row sb wrap"><div><h2>{{ b.facility.name }}</h2><p class="s g">{{ F.spacesLabel(b.spaces) }}{{ b.spaces.length === 1 ? ', ' + F.spaceKind(b.spaces[0], true).toLowerCase() : '' }}<br>{{ b.facility.address }}{{ b.facility.reference ? '. ' + b.facility.reference : '' }}</p></div><div class="chips"><button class="btn o sm" (click)="dir(b.facility)"><i class="ph ph-navigation-arrow"></i>Cómo llegar</button>@if (b.facility.phone) { <a class="btn o sm" [href]="'tel:' + b.facility.phone"><i class="ph ph-phone"></i>Llamar</a> }</div></div>
        @if (!b.guest) { <section class="stack"><h2>Seguimiento</h2><ul class="lines">@for (e of b.events; track e.id) { <li class="row g16"><i [class]="'ph ph-' + (e.type === 'CANCELLED' || e.type === 'EXPIRED' ? 'x-circle' : 'check-circle')" [style.color]="e.type === 'CANCELLED' ? 'var(--roja)' : 'var(--cesped)'"></i><div><b>{{ e.title }}</b><p class="s g">{{ F.stamp(e.createdAt, b.facility.timezone) }}</p></div></li> }@if (b.status === 'CONFIRMED' && future(b.reminderAt)) { <li class="row g16"><i class="ph ph-bell"></i><div><b>Te recordaremos el partido</b><p class="s g">{{ F.stamp(b.reminderAt, b.facility.timezone) }}</p></div></li> }</ul></section> }
        @if (live(b) && !b.guest) { <p class="note"><i class="ph ph-calendar-x"></i><span>{{ b.canCancelFree ? 'Puedes cancelar gratis hasta el ' + until(b) + '.' : 'Ya pasó el plazo para cancelar gratis. Si cancelas, no se devuelve el anticipo.' }}</span></p> }</div>
        <aside class="card">@if (b.guest) { <p class="c">Te sumaron a este partido. Lleva petos y llega 10 minutos antes.</p> } @else { <app-qr [text]="b.code" /><div class="c"><span class="s g">Muéstralo al llegar</span><br><b style="font-size:21px">{{ b.code }}</b></div><hr class="div">@for (s of b.spaces; track s.id) { <div class="row sb"><span class="g">{{ b.spaces.length > 1 ? s.name : 'Alquiler' }}, {{ F.span(b.end - b.start) }}</span><span>{{ F.money(s.price) }}</span></div> }@if (b.spaces.length > 1) { <div class="row sb"><b>Total</b><b>{{ F.money(b.total) }}</b></div> }<div class="row sb"><span class="g">Pagado</span><span>{{ F.money(b.paid) }}</span></div>@if (b.payStatus === 'VALIDATING') { <div class="row sb"><span class="g">Transferencia por validar</span><span>{{ F.money(waiting(b)) }}</span></div> }@for (r of b.refunds; track r.id) { <div class="row sb"><span class="g">Devuelto</span><span>{{ F.money(r.amount) }}</span></div> }@if (b.status !== 'CANCELLED') { <div class="row sb" style="font-size:18px"><b>Por pagar</b><b>{{ F.money(b.due) }}</b></div> }
          @if (live(b)) { @if (b.due && b.status === 'CONFIRMED' && cat.value()?.paymentProvider && b.payStatus !== 'VALIDATING') { <button class="btn w" (click)="modal.set('pay')">Pagar saldo ahora</button> }@if (future(b.startAt)) { <button class="btn o w" (click)="openMove(b)">Cambiar horario</button><button class="btn od w" (click)="modal.set('cancel')">Cancelar reserva</button> } } @else if (b.status === 'COMPLETED' && !b.reviewed) { <button class="btn w" (click)="modal.set('review')">Dejar reseña</button> } }
          @if (live(b)) { <button class="btn o w" (click)="invite(b)"><i class="ph ph-users-three"></i>Avisar al equipo</button><button class="btn o w" (click)="cal(b)"><i class="ph ph-calendar-plus"></i>Al calendario</button> }</aside></div>
      @switch (modal()) {
        @case ('cancel') { <app-modal title="¿Cancelar esta reserva?" (closed)="modal.set('')"><p>{{ F.longDate(b.date) }}, {{ F.range(b.start, b.end) }}<br>{{ b.facility.name }}, {{ F.spacesLabel(b.spaces) }}</p>@if (b.canCancelFree && b.paid) { <p class="note ok"><i class="ph ph-arrow-u-up-left"></i><span><b>Te devolvemos {{ F.money(b.paid) }}.</b> Llegará a tu tarjeta según los plazos de tu banco.</span></p> } @else if (b.paid) { <p class="note bad"><i class="ph ph-warning-circle"></i><span><b>No se devuelven {{ F.money(b.paid) }}.</b> Ya pasó el plazo para cancelar gratis.</span></p> }<b>¿Qué pasó? (opcional)</b><div class="stack s8" role="radiogroup" aria-label="Motivo">@for (r of reasons; track r) { <button class="opt" role="radio" [attr.aria-checked]="reason() === r" (click)="reason.set(reason() === r ? '' : r)"><span class="rad"></span>{{ r }}</button> }</div>@if (act.error(); as e) { <p class="err">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="modal.set('')">Mantener reserva</button><button class="btn d" [disabled]="act.busy()" (click)="cancel(b)">Cancelar reserva</button></ng-container></app-modal> }
        @case ('pay') { <app-modal title="Pagar saldo" (closed)="modal.set('')"><app-card />@if (act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }<ng-container ft><button class="btn o" (click)="modal.set('')">Cancelar</button><button class="btn" [disabled]="act.busy()" (click)="pay()">{{ act.busy() ? 'Procesando…' : 'Pagar ' + F.money(b.due) }}</button></ng-container></app-modal> }
        @case ('move') { <app-modal title="Cambiar horario" (closed)="modal.set('')"><p class="s g">Ahora: {{ F.midDate(b.date) }}, {{ F.range(b.start, b.end) }}, {{ F.spacesLabel(b.spaces) }}.</p><app-days [value]="mdate()" [days]="mdays.value() ?? []" (picked)="mdate.set($event)" /><app-move [booking]="b" [date]="mdate()" [(start)]="mstart" [(minutes)]="mins" [open]="mday()?.open ?? 0" [close]="mday()?.close ?? 1440" [options]="opts.value()" [loading]="opts.loading()" />@if (pick() && pick()!.total !== b.total) { <p class="note warn"><i class="ph ph-info"></i><span>El valor cambia de {{ F.money(b.total) }} a {{ F.money(pick()!.total) }}.</span></p> }@if (act.error(); as e) { <p class="err">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="modal.set('')">Cancelar</button><button class="btn" [disabled]="!pick() || act.busy()" (click)="move()">Cambiar horario</button></ng-container></app-modal> }
        @case ('review') { <app-review [b]="b" (closed)="reviewed($event)" /> } } } @else { <app-wait [q]="q" [rows]="[70, 300, 200]" /> }</div>`,
  styles: `.pg{padding-block:40px 72px} .grid{display:grid;grid-template-columns:minmax(0,1fr) 378px;gap:40px;margin-top:26px;align-items:start} .ph0{width:100%;height:240px;object-fit:cover;border-radius:16px} aside{display:grid;gap:14px;position:sticky;top:98px} li i{font-size:22px} .ops{display:grid;grid-template-columns:1fr 1fr;gap:8px;max-height:260px;overflow:auto} @media(max-width:900px){.pg{padding-block:20px 32px} .grid{grid-template-columns:minmax(0,1fr);gap:24px;margin-top:20px} .ops{grid-template-columns:1fr}}`,
})
export class BookingDetail {
  F = F; api = inject(Api); toast = inject(Toast); cat = inject(CatalogStore); act = action(); id = input.required<string>(); q = query(() => `/bookings/${this.id()}`, { every: 60_000 });
  modal = signal<'' | 'cancel' | 'pay' | 'move' | 'review'>(''); reasons = ['No completamos el equipo', 'Cambiamos de día', 'Encontramos otra cancha', 'Otro motivo']; reason = signal(''); dir = directions; cal = calendarFile; private card = viewChild(Card);
  mdate = signal(today()); mdays = query(() => (this.modal() === 'move' ? `/facilities/${this.q.value()?.facility.slug}/days` : null), { params: () => ({ from: today(), count: 31 }) });
  opts = query<any[]>(() => (this.modal() === 'move' ? `/bookings/${this.id()}/options` : null), { params: () => ({ date: this.mdate(), minutes: this.mins(), start: this.mstart() }) });
  mstart = signal(1080); mins = signal(60); private mv = viewChild(Move); pick = computed<any>(() => (this.opts.loading() ? null : (this.mv()?.sel() ?? null))); mday = computed(() => ((this.mdays.value() ?? []) as any[]).find((d) => d.date === this.mdate()));
  constructor() { inject(Chrome).use({ title: 'Detalle de reserva', share: () => { const b = this.q.value(); if (b) void this.invite(b); }, to: () => void this.router.navigateByUrl('/reservas') }); }
  private router = inject(Router);
  live = (b: any) => ['PENDING', 'CONFIRMED', 'IN_PLAY'].includes(b.status); future = (d: string) => new Date(d) > new Date(); waiting = (b: any) => b.payments.filter((p: any) => p.status === 'PENDING_VALIDATION').reduce((t: number, p: any) => t + p.amount, 0);
  until = (b: any) => { const l = F.local(b.freeCancelUntil, b.facility.timezone); return `${F.dow(l.date)} ${F.shortDay(l.date)} a las ${F.hm(l.min)}`; };
  invite = (b: any) => invite(b, this.toast);
  openMove(b: any) { this.mdate.set(b.date); this.mstart.set(b.start); this.mins.set(b.end - b.start); this.modal.set('move'); }
  private finish(msg: string) { this.modal.set(''); this.toast.show(msg); return this.q.reload(); }
  cancel(b: any) { return this.act.run(async () => { const r = await this.api.post(`/bookings/${b.id}/cancel`, { reason: this.reason() || undefined }); await this.finish(r.refunded ? `Cancelaste la reserva. Te devolvemos ${F.money(r.refunded)}.` : 'Cancelaste la reserva'); }); }
  pay() { return this.act.run(async () => { const token = this.card()?.token(); if (!token) throw new Error('Revisa los datos de la tarjeta'); await this.api.post(`/bookings/${this.id()}/pay`, { token }); await this.finish('Listo, tu reserva está pagada'); }); }
  move() { const p = this.pick(); return this.act.run(async () => { await this.api.patch(`/bookings/${this.id()}/schedule`, { date: this.mdate(), start: p.start, end: p.end, spaceIds: p.spaceIds }); await this.finish('Cambiamos tu horario'); }); }
  reviewed(ok: boolean) { this.modal.set(''); if (ok) void this.finish('Publicamos tu reseña. ¡Gracias!'); }
}
