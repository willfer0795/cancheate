/** Formularios que se abren desde varias pantallas del panel: nueva reserva, cliente y bloqueo. */
import { ChangeDetectionStrategy, Component, computed, effect, inject, Injectable, input, OnInit, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, ApiError, Panel, query } from '../core/api';
import { addDays, F, half, today, WEEKDAYS } from '../core/format';
import { Hours } from '../core/pick';
import { action, Field, Modal, Money, Toast } from '../core/ui';

const OnPush = ChangeDetectionStrategy.OnPush;

/** Pantalla angosta: el calendario y las tablas cambian de forma. */
export function mobile() { const m = matchMedia('(max-width: 900px)'), s = signal(m.matches); m.addEventListener('change', () => s.set(m.matches)); return s; }

export interface Prefill { customer?: any; spaceId?: string; date?: string; start?: number; minutes?: number }
@Injectable({ providedIn: 'root' })
export class Desk {
  readonly booking = signal<Prefill | null>(null);
  readonly block = signal<Prefill | null>(null);
  /** Aumenta con cada cambio para que calendario, listas y tablero se refresquen. */
  readonly changed = signal(0);
  private panel = inject(Panel);
  touch() { this.changed.update((n) => n + 1); void this.panel.count(); }
}

@Component({ selector: 'app-date', changeDetection: OnPush, template: `<span class="btn o sm datew"><i class="ph ph-calendar-blank"></i>{{ value() === now ? 'Hoy, ' + F.shortDay(value()) : F.shortDate(value()) }}<input type="date" [value]="value()" [attr.aria-label]="label()" (change)="$any($event.target).value && picked.emit($any($event.target).value)"></span>` })
export class DatePick { F = F; now = today(); value = input.required<string>(); label = input('Elegir fecha'); picked = output<string>(); }

@Component({
  selector: 'app-customer-form', changeDetection: OnPush, imports: [Modal, Field, FormsModule],
  template: `<app-modal [title]="value() ? 'Editar cliente' : 'Nuevo cliente'" (closed)="closed.emit(null)"><app-field label="Nombre" [err]="act.fields()['name']"><input [(ngModel)]="f.name" maxlength="80"></app-field><app-field label="Celular" [err]="act.fields()['phone']"><input type="tel" placeholder="098 555 0142" [(ngModel)]="f.phone"></app-field><app-field label="Correo (opcional)" hint="Si ya tiene cuenta con este correo, verá sus reservas en la app." [err]="act.fields()['email']"><input type="email" [(ngModel)]="f.email"></app-field><app-field label="Notas del equipo (opcional)"><textarea maxlength="500" [(ngModel)]="f.notes"></textarea></app-field>@if (act.error(); as e) { <p class="err">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="closed.emit(null)">Cancelar</button><button class="btn" [disabled]="act.busy()" (click)="save()">Guardar cliente</button></ng-container></app-modal>`,
})
export class CustomerForm implements OnInit {
  api = inject(Api); panel = inject(Panel); act = action(); value = input<any>(null); name = input(''); closed = output<any>(); f = { name: '', phone: '', email: '', notes: '' };
  ngOnInit() { const v = this.value(), n = this.name(); this.f = v ? { name: v.name, phone: F.cell(v.phone), email: v.email ?? '', notes: v.notes ?? '' } : { name: /\d/.test(n) ? '' : n, phone: /\d/.test(n) ? n : '', email: '', notes: '' }; }
  save() { return this.act.run(async () => { const v = this.value(), r = v ? await this.api.patch(`${this.panel.o()}/customers/${v.id}`, this.f) : await this.api.post(`${this.panel.o()}/customers`, this.f); this.closed.emit(r); }); }
}

const CH: [string, string, string][] = [['WHATSAPP', 'WhatsApp', 'whatsapp-logo'], ['PHONE', 'Teléfono', 'phone'], ['WALK_IN', 'Presencial', 'person-simple-walk'], ['OTHER', 'Otro', '']];
@Component({
  selector: 'app-new-booking', changeDetection: OnPush, imports: [Modal, Field, Money, FormsModule, CustomerForm, Hours],
  template: `<app-modal side title="Nueva reserva" (closed)="desk.booking.set(null)">
    <div class="stack s8"><b>¿Por dónde llegó?</b><div class="chips">@for (c of channels; track c[0]) { <button class="chip" [attr.aria-pressed]="channel() === c[0]" (click)="channel.set(c[0])">@if (c[2]) { <i [class]="'ph ph-' + c[2]"></i> }{{ c[1] }}</button> }</div></div>
    <div class="stack s8 cu"><b>Cliente</b>@if (customer(); as c) { <div class="inp row"><i class="ph ph-user g"></i><span class="f1 cut"><b>{{ c.name }}</b>&ngsp;<span class="g">{{ F.cell(c.phone) }}</span></span><button class="ib x" aria-label="Quitar cliente" (click)="customer.set(null)"><i class="ph ph-x" style="font-size:17px"></i></button></div><p class="xs g">{{ c.bookings >= 5 ? 'Cliente frecuente, ' : '' }}{{ c.bookings ? F.plural(c.bookings, 'reserva', 'reservas') + '. ' : 'Cliente nuevo. ' }}<button class="link" (click)="customer.set(null); creating.set(true)">Crear cliente nuevo</button></p> }
      @else { <span class="ico"><i class="ph ph-magnifying-glass"></i><input class="inp" placeholder="Busca por nombre o celular" aria-label="Buscar cliente" autocomplete="off" [value]="q()" (input)="type($any($event.target).value)"></span>@if (found.value(); as r) { <div class="fnd">@for (c of r.rows.slice(0, 5); track c.id) { <button (click)="customer.set(c); q.set('')"><b>{{ c.name }}</b>&ngsp;<span class="g s">{{ F.cell(c.phone) }}</span></button> } @empty { <p class="g s" style="padding:10px 12px">No encontramos a «{{ search() }}».</p> }</div> }<button class="link s" (click)="creating.set(true)">Crear cliente nuevo</button> }</div>
    <div class="two"><app-field label="Cancha"><select [ngModel]="spaceId()" (ngModelChange)="spaceId.set($event)">@for (s of spaces(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></app-field><app-field label="Fecha"><input type="date" [min]="now" [ngModel]="date()" (ngModelChange)="$event && date.set($event)"></app-field></div>
    <app-hours [(start)]="start" [(minutes)]="minutes" [bad]="chk.value()?.free === false" />
    <div aria-live="polite" class="stack">@if (chk.value(); as k) {
      @if (k.free) { <p class="note ok"><i class="ph ph-check-circle"></i><span><b>Horario libre.</b> {{ name() }}, de {{ F.range(start(), start() + minutes()) }}. Total: {{ F.hoursLabel(minutes()) }}</span></p><hr class="div">
        <div class="row sb wrap"><span class="g">Precio@if (k.label) {, {{ k.label.toLowerCase() }}}</span>@if (custom() == null) { <span class="row"><b>{{ F.money(k.total) }}</b><button class="link" (click)="custom.set(k.total)">Cambiar</button></span> } @else { <span class="row"><app-money style="width:120px" label="Precio" [(value)]="custom" /><button class="link" (click)="custom.set(null)">Restablecer</button></span> }</div>
        <div class="stack s8"><b>¿Ya pagó algo?</b><div class="chips">@for (x of [['NONE', 'Nada'], ['PART', 'Anticipo'], ['ALL', 'Todo']]; track x[0]) { <button class="chip" [attr.aria-pressed]="paid() === x[0]" (click)="setPaid(x[0])">{{ x[1] }}</button> }</div></div>
        @if (paid() !== 'NONE') { <div class="two"><app-field label="Monto" [err]="act.fields()['payment'] || act.fields()['amount']"><app-money label="Monto" [(value)]="amount" [disabled]="paid() === 'ALL'" /></app-field><app-field label="Forma"><select [(ngModel)]="method">@for (m of methods; track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></app-field></div> } }
      @else { <div class="note bad"><i class="ph ph-warning-circle"></i>@if (k.conflict; as c) { <span><b>{{ name() }} ya está {{ c.block ? 'bloqueada' : 'ocupada' }} a esa hora</b><br>{{ c.name }}{{ c.block ? ',' : ' juega' }} de {{ F.range(c.start, c.end) }}.</span> } @else if (k.closed) { <span><b>{{ name() }} no atiende a esa hora</b><br>{{ k.closed.open == null ? 'Está cerrada ese día.' : 'Atiende de ' + F.range(k.closed.open, k.closed.close) + '.' }}</span> }</div>
        @if (k.suggestions.length) { <div class="stack s8"><b>Horarios libres parecidos</b>@for (s of k.suggestions; track $index) { <div class="opt" style="cursor:default"><span class="f1"><b>{{ s.name }}, {{ F.range(s.start, s.end) }}</b><br><span class="s g">{{ s.hint }}</span></span><b>{{ F.money(s.total) }}</b><button class="link" (click)="spaceId.set(s.spaceId); start.set(s.start)">Usar</button></div> }</div> } } } @else if (chk.error(); as e) { <p class="note bad"><i class="ph ph-warning-circle"></i>{{ e.message }}</p> } @else { <div class="sk" style="height:56px"></div> }</div>
    @if (act.error() || act.fields()['customerId']; as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }
    <ng-container ft><button class="btn o" (click)="desk.booking.set(null)">Cancelar</button><button class="btn" [disabled]="!chk.value()?.free || act.busy()" (click)="save()">Guardar reserva</button></ng-container></app-modal>
    @if (creating()) { <app-customer-form [name]="q()" (closed)="created($event)" /> }`,
  styles: `.x{width:34px;height:34px;margin-right:-8px} .cu .inp.row{padding-block:0} .fnd{border:1px solid var(--linea);border-radius:12px;overflow:hidden;box-shadow:0 8px 20px #17223b1a} .fnd button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:10px 14px} .fnd button:hover,.fnd button:focus-visible{background:var(--niebla)}`,
})
export class NewBooking implements OnInit {
  F = F; api = inject(Api); panel = inject(Panel); desk = inject(Desk); toast = inject(Toast); act = action(); channels = CH; now = today(); methods = [['TRANSFER', 'Transferencia'], ['CASH', 'Efectivo'], ['CARD', 'Tarjeta'], ['OTHER', 'Otro']];
  channel = signal('WHATSAPP'); customer = signal<any>(null); q = signal(''); search = signal(''); creating = signal(false);
  spaceId = signal(''); date = signal(today()); start = signal(1080); minutes = signal(60); custom = signal<number | null>(null); paid = signal('NONE'); amount = signal<number | null>(null); method = 'TRANSFER'; private t: any;
  info = query(() => this.panel.f()); spaces = computed<any[]>(() => (this.info.value()?.spaces ?? []).filter((s: any) => s.active)); name = computed(() => this.spaces().find((s) => s.id === this.spaceId())?.name ?? '');
  found = query(() => (this.search().length > 1 ? `${this.panel.o()}/customers` : null), { params: () => ({ q: this.search() }) });
  chk = query(() => (this.spaceId() ? `${this.panel.f()}/check` : null), { params: () => ({ spaceId: this.spaceId(), date: this.date(), start: this.start(), minutes: this.minutes() }) });
  total = computed(() => this.custom() ?? this.chk.value()?.total ?? 0);
  constructor() {
    effect(() => { const s = this.spaces(); if (s.length && !untracked(this.spaceId)) this.spaceId.set(s[0].id); });
    effect(() => { const t = this.total(), p = this.paid(); untracked(() => { if (p === 'ALL') this.amount.set(t); }); });
  }
  ngOnInit() { const p = this.desk.booking() ?? {}, m = F.local(new Date()).min; const day = p.date && p.date >= this.now ? p.date : this.now, late = p.start == null && day === this.now && m > 1260; /* De noche ya no quedan horas: se propone mañana. */ this.date.set(late ? addDays(this.now, 1) : day); this.start.set(p.start ?? (late || day > this.now ? 1080 : Math.min(1380, Math.ceil(m / 60) * 60))); if (p.spaceId) this.spaceId.set(p.spaceId); if (p.minutes) this.minutes.set(Math.max(60, p.minutes)); if (p.customer) this.customer.set(p.customer); }
  type(v: string) { this.q.set(v); clearTimeout(this.t); this.t = setTimeout(() => this.search.set(v.trim()), 250); }
  setPaid(v: string) { this.paid.set(v); if (v === 'PART') this.amount.set(Math.round(this.total() * 50) / 100); if (v === 'ALL') this.amount.set(this.total()); }
  created(c: any) { this.creating.set(false); if (c) { this.customer.set({ ...c, bookings: 0 }); this.q.set(''); } }
  save() {
    return this.act.run(async () => {
      if (!this.customer()) throw new Error('Elige o crea un cliente');
      try {
        await this.api.post(`${this.panel.f()}/bookings`, { channel: this.channel(), customerId: this.customer().id, spaceId: this.spaceId(), date: this.date(), start: this.start(), minutes: this.minutes(), price: this.custom() ?? undefined, payment: this.paid() !== 'NONE' && this.amount() ? { amount: this.amount(), method: this.method } : undefined });
      } catch (e) { if (e instanceof ApiError && e.status === 409) await this.chk.reload(); throw e; }
      this.toast.show(`Guardamos la reserva de ${this.customer().name}`); this.desk.booking.set(null); this.desk.touch();
    });
  }
}

const REASONS = ['Mantenimiento', 'Escuela de fútbol', 'Torneo', 'Evento privado', 'Lluvia'];
@Component({
  selector: 'app-block-form', changeDetection: OnPush, imports: [Modal, Field, FormsModule],
  template: `<app-modal title="Bloquear horario" (closed)="desk.block.set(null)"><div class="stack s8"><b>¿Qué canchas?</b><div class="chips"><button class="chip" [attr.aria-pressed]="ids().length === spaces().length" (click)="ids.set(all())">Todas</button>@for (s of spaces(); track s.id) { <button class="chip" [attr.aria-pressed]="ids().includes(s.id) && ids().length < spaces().length" (click)="tog(s.id)">{{ s.name }}</button> }</div></div>
    <div class="two"><app-field label="Desde el"><input type="date" [min]="now" [ngModel]="f().fromDate" (ngModelChange)="$event && set({ fromDate: $event, toDate: f().toDate < $event ? $event : f().toDate })"></app-field><app-field label="Hora"><select [ngModel]="f().fromMin" (ngModelChange)="set({ fromMin: +$event })">@for (h of hours; track h) { <option [ngValue]="h">{{ F.hm(h) }}</option> }</select></app-field>
      @if (!f().weekdays.length) { <app-field label="Hasta el"><input type="date" [min]="f().fromDate" [ngModel]="f().toDate" (ngModelChange)="$event && set({ toDate: $event })"></app-field> }<app-field label="Hora final"><select [ngModel]="f().toMin" (ngModelChange)="set({ toMin: +$event })">@for (h of hours.slice(1); track h) { <option [ngValue]="h">{{ F.hmEnd(h) }}</option> }</select></app-field></div>
    <app-field label="Motivo" hint="Solo lo ve tu equipo."><input [ngModel]="f().reason" (ngModelChange)="set({ reason: $event })" list="mot" maxlength="80"></app-field><datalist id="mot">@for (r of reasons; track r) { <option [value]="r"></option> }</datalist>
    <label class="row sb"><span><b>Repetir cada semana</b><br><span class="s g">Para clases o alquileres fijos</span></span><input type="checkbox" class="sw" role="switch" [ngModel]="!!f().weekdays.length" (ngModelChange)="set({ weekdays: $event ? [wd(f().fromDate)] : [] })"></label>
    @if (f().weekdays.length) { <div class="chips">@for (d of days; track d; let i = $index) { <button class="chip" [attr.aria-pressed]="f().weekdays.includes(i + 1)" [attr.aria-label]="d" (click)="day(i + 1)">{{ d.slice(0, 3) }}</button> }</div><app-field label="Repetir hasta el"><input type="date" [min]="f().fromDate" [max]="max()" [ngModel]="f().until" (ngModelChange)="set({ until: $event || null })"></app-field> }
    @if (conf().length) { <div class="note bad"><i class="ph ph-warning-circle"></i><div class="stack s8"><b>Hay {{ F.plural(conf().length, 'reserva', 'reservas') }} en ese horario</b>@for (c of conf().slice(0, 4); track $index) { <span class="s">{{ c.name }}, {{ c.space }}, {{ F.shortDate(c.date) }}, {{ F.range(c.start, c.end) }}</span> }<span class="s">Muévelas o cancélalas antes de bloquear.</span></div></div> }
    @if (act.error() || act.fields()['reason']; as e) { <p class="err" role="alert">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="desk.block.set(null)">Cancelar</button><button class="btn" [disabled]="act.busy() || !ids().length || conf().length" (click)="save()">Bloquear horario</button></ng-container></app-modal>`,
})
export class BlockForm {
  F = F; api = inject(Api); panel = inject(Panel); desk = inject(Desk); toast = inject(Toast); act = action(); hours = half(0, 1440); now = today(); reasons = REASONS; days = WEEKDAYS; wd = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
  info = query(() => this.panel.f()); spaces = computed<any[]>(() => this.info.value()?.spaces ?? []); all = computed(() => this.spaces().map((s) => s.id)); private p = this.desk.block() ?? {}; ids = signal<string[]>(this.p.spaceId ? [this.p.spaceId] : []);
  f = signal({ fromDate: this.p.date ?? today(), fromMin: this.p.start ?? 600, toDate: this.p.date ?? today(), toMin: Math.min(1440, (this.p.start ?? 600) + 120), reason: 'Mantenimiento', weekdays: [] as number[], until: null as string | null }); max = computed(() => addDays(this.f().fromDate, 366)); conf = signal<any[]>([]); private t: any;
  constructor() { effect(() => { const b = this.body(); clearTimeout(this.t); if (b.spaceIds.length) this.t = setTimeout(async () => { try { this.conf.set((await this.api.post(`${this.panel.f()}/blockouts/preview`, b)).conflicts); this.act.error.set(null); } catch (e) { this.conf.set([]); if (e instanceof ApiError) this.act.error.set(e.message); } }, 300); }); }
  body = () => { const f = this.f(); return { ...f, toDate: f.weekdays.length ? f.fromDate : f.toDate, spaceIds: this.ids() }; };
  set(p: object) { this.f.update((f) => ({ ...f, ...p })); } tog(id: string) { this.ids.update((l) => (l.length === this.spaces().length ? [id] : l.includes(id) ? l.filter((x) => x !== id) : [...l, id])); }
  day(d: number) { this.set({ weekdays: this.f().weekdays.includes(d) ? this.f().weekdays.filter((x) => x !== d) : [...this.f().weekdays, d] }); }
  save() { return this.act.run(async () => { await this.api.post(`${this.panel.f()}/blockouts`, this.body()); this.toast.show('Bloqueamos el horario'); this.desk.block.set(null); this.desk.touch(); }); }
}
