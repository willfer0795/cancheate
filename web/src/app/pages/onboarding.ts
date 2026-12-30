/** Alta del complejo en cinco pasos. Cada paso se guarda al continuar, así se puede salir y seguir luego. */
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api, Panel } from '../core/api';
import { CatalogStore } from '../core/booking';
import { Upload } from '../core/extras';
import { F, half } from '../core/format';
import { Deposit, depositError, Rates, ratesBody, RatesEditor, ratesReady } from '../core/pick';
import { NO_SPOT, Place, PlaceMap, Spot, spotBody, spotOf, spotReady } from '../core/place';
import { action, Badge, Field, Logo, Steps, Toast } from '../core/ui';

const CH: [string, string][] = [['WhatsApp', 'whatsapp-logo'], ['Teléfono', 'phone'], ['En persona', 'person-simple-walk'], ['Redes sociales', 'instagram-logo']];
@Component({
  selector: 'app-onboarding', changeDetection: ChangeDetectionStrategy.OnPush, imports: [Logo, Steps, Field, FormsModule, Place, PlaceMap, RatesEditor, Deposit, Upload, Badge],
  template: `<header><app-logo /><span class="row g24">@if (orgId()) { <span class="s g sv">Guardado</span> }<button class="link" (click)="leave()">Salir y seguir luego</button></span></header>
    <main class="cont"><app-steps [list]="names" [at]="at()" />
      @if (!ready()) { @if (fail(); as e) { <p class="note bad"><i class="ph ph-warning-circle"></i><span>{{ e }} <button class="link" (click)="start()">Intentar de nuevo</button></span></p> } @else { <div class="sk" style="height:320px"></div> } } @else { @switch (at()) {
        @case (1) { <div><h1>Cuéntanos de tu negocio</h1><p class="g">Con esto creamos tu cuenta de administrador. Luego podrás sumar más complejos y personal.</p></div><section class="card st"><div class="two one"><app-field label="Nombre del negocio" [err]="e()['name']"><input [(ngModel)]="b.name" maxlength="80"></app-field><app-field label="RUC" hint="Lo usamos para tu facturación." [err]="e()['ruc']"><input inputmode="numeric" maxlength="13" [(ngModel)]="b.ruc"></app-field><app-field label="Propietaria o propietario" [err]="e()['ownerName']"><input autocomplete="name" [(ngModel)]="b.ownerName"></app-field><app-field label="Celular de contacto" [err]="e()['phone']"><input type="tel" autocomplete="tel" [(ngModel)]="b.phone"></app-field></div><b>¿Cómo recibes las reservas hoy?</b><div class="chips">@for (c of channels; track c[0]) { <button class="chip" [attr.aria-pressed]="chan().includes(c[0])" (click)="tog(chan, c[0])"><i [class]="'ph ph-' + c[1]"></i>{{ c[0] }}</button> }</div></section> }
        @case (2) { <div><h1>¿Dónde quedan tus canchas?</h1><p class="g">Así te encontrarán los jugadores. Podrás agregar otras direcciones después.</p></div><div class="hf"><section class="card st"><app-field label="Nombre de la instalación" [err]="e()['name']"><input [(ngModel)]="fname" maxlength="80"></app-field><app-place [(value)]="spot" [errors]="e()" /><b>Servicios</b><div class="two" style="gap:10px">@for (a of amen; track a[0]) { <label class="chk"><input type="checkbox" [checked]="serv().includes(a[0])" (change)="tog(serv, a[0])"><span>{{ a[1][0] }}</span></label> }</div></section><app-place-map [(value)]="spot" /></div> }
        @case (3) { <div><h1>Agrega tus canchas</h1><p class="g">Crea una por cada cancha que se pueda reservar por separado.</p></div>@if (spaces().length) { <section class="card lines">@for (s of spaces(); track s.id) { <div class="row g16"><img [src]="F.pitch(s.art)" alt="" width="78" style="border-radius:8px"><span class="f1"><b>{{ s.name }}</b><br><span class="s g">{{ F.spaceKind(s, true) }}</span></span><button class="ib" aria-label="Editar" (click)="edit(s)"><i class="ph ph-pencil-simple"></i></button><button class="ib" aria-label="Eliminar" (click)="drop(s)"><i class="ph ph-trash"></i></button></div> }</section> }
          @if (c(); as n) { <section class="card v st"><b>{{ n.id ? 'Editar cancha' : 'Cancha nueva' }}</b><div class="two one"><app-field label="Nombre" [err]="e()['name']"><input [(ngModel)]="n.name" maxlength="40"></app-field><div class="stack s8"><b class="s">Tipo</b><div class="chips">@for (t of cat.types(); track t.id) { <button class="chip" [attr.aria-pressed]="n.typeId === t.id" (click)="c.set({ ...n, typeId: t.id })">{{ t.name }}</button> }</div></div></div><div class="row g24"><label class="chk"><input type="checkbox" [(ngModel)]="n.lighting"><span>Iluminación</span></label><label class="chk"><input type="checkbox" [(ngModel)]="n.covered"><span>Techada</span></label></div><div class="row g16"><button class="btn sm" [disabled]="act.busy()" (click)="saveSpace()">{{ n.id ? 'Guardar cancha' : 'Agregar cancha' }}</button>@if (spaces().length) { <button class="link" (click)="c.set(null)">Cancelar</button> }</div></section> } @else { <button class="btn o" style="justify-self:start" (click)="blank()"><i class="ph ph-plus"></i>Agregar otra cancha</button> } }
        @case (4) { <div><h1>Horario y precio base</h1><p class="g" style="max-width:660px">Define cuándo abres y cuánto cuesta la hora. Los precios especiales, como feriados, los ajustas después en Tarifas.</p></div>
          <div class="hp"><section class="card st a1"><h2>¿Cuándo abres?</h2><div class="lines">@for (h of hours; track h.label) { <div class="row g8"><b class="f1">{{ h.label }}</b><select class="inp" [attr.aria-label]="h.label + ', abre'" [(ngModel)]="h.openMin">@for (m of opts.slice(0, -1); track m) { <option [ngValue]="m">{{ F.hm(m) }}</option> }</select>a<select class="inp" [attr.aria-label]="h.label + ', cierra'" [(ngModel)]="h.closeMin">@for (m of opts.slice(1); track m) { <option [ngValue]="m">{{ F.hmEnd(m) }}</option> }</select></div> }</div></section>
            <section class="card st a2"><h2>Precio por hora</h2><app-rates [(value)]="prices" [open]="hours[0].openMin" [openWeekend]="hours[1].openMin < hours[2].openMin ? hours[1].openMin : hours[2].openMin" /></section>
            <section class="card st a3"><div><h2>Anticipo</h2><p class="s g" style="margin-top:6px">Parte del valor que el jugador paga en línea para asegurar su reserva.</p></div><app-deposit [(value)]="dep" [example]="prices()[0]?.weekday?.night || 28" /></section></div> }
        @case (5) { <div><h1>Tu complejo está listo</h1><p class="g">Revisa cómo te verán los jugadores y publícalo cuando quieras.</p></div>@if (fac(); as x) { <div class="hf"><section class="card st"><img [src]="F.img(x.images[0]?.url)" alt="" style="width:100%;border-radius:12px;aspect-ratio:1.85;object-fit:cover"><div class="row sb"><h2>{{ x.name }}</h2><app-badge [custom]="['Nuevo', 'info', 'sparkle']" /></div><p class="s g">{{ x.sector }}, {{ x.city }}</p><p>{{ F.plural(spaces().length, 'cancha', 'canchas') }}, {{ types().toLowerCase() }}. Desde <b>{{ F.money(from(), true) }}</b> la hora</p></section><section class="card st"><b>Lo que ya configuraste</b><div class="lines">@for (l of ['Datos del negocio', 'Ubicación y servicios', F.plural(spaces().length, 'cancha', 'canchas'), 'Horario y precio base']; track l) { <div class="row"><i class="ph ph-check-circle" style="color:var(--cesped)"></i><b>{{ l }}</b></div> }<div class="row"><i class="ph" [class.ph-check-circle]="photos()" [class.ph-circle]="!photos()" style="color:var(--cesped)"></i><span class="f1"><b>Fotos de tus canchas</b><br><span class="s g">{{ photos() ? F.plural(photos(), 'foto', 'fotos') : 'Puedes subirlas después de publicar' }}</span></span><app-upload text="Subir" [url]="fp() + '/images'" (done)="loadF()" /></div></div><label class="row g16"><input type="checkbox" class="sw" role="switch" [ngModel]="search()" (ngModelChange)="search.set($event)"><span><b>Aparecer en el buscador</b><br><span class="s g">Apágalo si solo usarás el calendario interno</span></span></label></section></div> } } }
        @if (act.error(); as x) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ x }}</p> }
        <div class="row sb">@if (at() > 1) { <button class="btn o" (click)="back()">Atrás</button> } @else { <span></span> }<button class="btn" [disabled]="act.busy() || blocked()" (click)="next()">{{ act.busy() ? 'Guardando…' : at() === 5 ? 'Publicar complejo' : 'Continuar' }}</button></div> }</main>`,
  styles: `:host{display:block;min-height:100dvh;background:var(--niebla)} header{background:#fff;border-bottom:1px solid var(--linea);display:flex;justify-content:space-between;align-items:center;padding:calc(18px + var(--arriba)) 46px 18px} main{display:grid;grid-template-columns:minmax(0,1fr);gap:26px;padding-block:36px 60px;max-width:932px} main h1{margin-bottom:8px} .hf{display:grid;grid-template-columns:1fr 1fr;gap:20px} .hp{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);grid-template-rows:auto 1fr;gap:20px} .a2{grid-column:2;grid-row:1/3} .lines select{width:auto;min-height:44px;padding-block:6px}
    @media(max-width:760px){header{padding-inline:16px} .sv{display:none} main{padding-block:22px 32px;gap:18px} .hf,.one,.hp{grid-template-columns:minmax(0,1fr)} .a2{grid-area:auto} .lines .inp{padding-left:12px;padding-right:32px;background-position:right 10px center} main>.row:last-child .btn{flex:1}}`,
})
export class Onboarding {
  F = F; names = ['Tu negocio', 'Instalación', 'Canchas', 'Horario y precios', 'Publicar']; channels = CH; opts = half(0, 1440); amen = Object.entries(F.AMENITY);
  api = inject(Api); panel = inject(Panel); router = inject(Router); cat = inject(CatalogStore); toast = inject(Toast); act = action(); e = this.act.fields;
  at = signal(1); ready = signal(false); fail = signal<string | null>(null); orgId = signal<string | null>(null); fid = signal<string | null>(null); fp = computed(() => `/orgs/${this.orgId()}/facilities/${this.fid()}`);
  b = { name: '', ruc: '', ownerName: this.api.user()?.name ?? '', phone: F.phone(this.api.user()?.phone) }; chan = signal<string[]>(['WhatsApp']);
  fname = ''; spot = signal<Spot>(NO_SPOT); serv = signal<string[]>([]);
  /** «Continuar» espera a que lo obligatorio esté completo; cada campo dice qué falta. */
  blocked = computed(() => (this.at() === 2 && !spotReady(this.spot())) || (this.at() === 4 && !!depositError(this.dep())));
  fac = signal<any>(null); spaces = computed<any[]>(() => this.fac()?.spaces ?? []); c = signal<any>(null);
  hours = [{ label: 'Lunes a viernes', weekdays: [1, 2, 3, 4, 5], openMin: 480, closeMin: 1380 }, { label: 'Sábado', weekdays: [6], openMin: 480, closeMin: 1380 }, { label: 'Domingo', weekdays: [7], openMin: 480, closeMin: 1380 }]; prices = signal<Rates[]>([]); private priced = false; dep = signal<number | null>(50); search = signal(true);
  types = computed(() => F.typesLabel([...new Set(this.spaces().map((s) => s.type as string))].sort())); from = computed(() => Math.min(...this.spaces().flatMap((s) => [s.weekday.day, s.weekday.night, s.weekend.day, s.weekend.night]))); photos = computed(() => (this.fac()?.images ?? []).filter((i: any) => !i.url.startsWith('scene:')).length);
  constructor() { void this.start(); effect(() => { const t = this.cat.types()[0], n = this.c(); if (t && n && !n.typeId) this.c.set({ ...n, typeId: t.id }); }); }

  async start() {
    this.fail.set(null);
    try {
      const o = this.api.user()?.orgs.find((x) => x.role === 'OWNER' && !x.onboarded);
      if (o) {
        const v = await this.api.get(`/orgs/${o.id}/onboarding`); this.orgId.set(o.id);
        if (v.step > 5) { await this.router.navigateByUrl('/panel'); return; }
        this.b = { name: v.org.name, ruc: v.org.ruc ?? '', ownerName: v.org.ownerName ?? this.b.ownerName, phone: F.phone(v.org.phone) || this.b.phone }; this.chan.set(v.org.channels ?? []); this.dep.set(v.depositPercent);
        // Una organización creada por la plataforma aún no tiene RUC: empieza en el paso 1.
        this.at.set(v.org.ruc ? Math.max(1, v.step) : 1);
        if (v.facility) { const x = v.facility; this.fid.set(x.id); this.fname = x.name; this.spot.set(spotOf(x)); this.priced = v.step > 4; this.serv.set(x.amenities); this.search.set(x.searchable); await Promise.all([this.loadF(), this.loadHours()]); } else if (this.at() > 2) this.at.set(2);
      }
      this.prepare(); this.ready.set(true);
    } catch (e) { this.fail.set(F.cap(e instanceof Error ? e.message : 'Algo salió mal.')); }
  }
  async loadF() { this.fac.set(await this.api.get(this.fp())); }
  tog(s: ReturnType<typeof signal<any[]>>, v: any) { s.update((l) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v])); }
  blank() { this.c.set({ name: `Cancha ${this.spaces().length + 1}`, typeId: this.cat.types()[0]?.id ?? '', lighting: true, covered: false }); }
  edit(s: any) { this.c.set({ id: s.id, name: s.name, typeId: s.typeId, lighting: s.lighting, covered: s.covered }); }
  saveSpace() { const { id, ...n } = this.c(); return this.act.run(async () => { id ? await this.api.patch(`${this.fp()}/spaces/${id}`, n) : await this.api.post(`${this.fp()}/spaces`, n); await this.loadF(); this.c.set(null); }); }
  async drop(s: any) { try { await this.api.del(`${this.fp()}/spaces/${s.id}`); await this.loadF(); if (!this.spaces().length) this.blank(); } catch (e) { this.toast.error(e); } }
  /** Recupera el horario guardado para no pisarlo al retomar el registro. */
  private async loadHours() { const { hours } = await this.api.get(`${this.fp()}/schedule`); this.hours = this.hours.map((h) => { const x = hours.find((y: any) => !y.spaceId && y.weekday === h.weekdays[0]); return x ? { ...h, openMin: x.openMin, closeMin: x.closeMin } : h; }); }
  back() { this.at.set(this.at() - 1); this.act.error.set(null); this.prepare(); scrollTo({ top: 0 }); }
  private prepare() {
    if (this.at() === 3 && !this.spaces().length) this.blank();
    if (this.at() === 4) { const old = new Map(this.prices().map((p) => [p.typeId, p])), m = new Map<string, any>(); for (const s of this.spaces()) if (!m.has(s.typeId)) m.set(s.typeId, old.get(s.typeId) ?? { typeId: s.typeId, name: s.type, weekday: this.priced ? s.weekday : { day: null, night: null }, weekend: this.priced ? s.weekend : { day: null, night: null } }); this.prices.set([...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))); }
    if (this.at() === 2 && !this.fname) this.fname = this.b.name;
  }
  private step(step: number) { return this.api.post(`/orgs/${this.orgId()}/onboarding/step`, { step }); }
  next() {
    return this.act.run(async () => {
      const at = this.at();
      if (at === 1) { const body = { ...this.b, channels: this.chan() }; if (this.orgId()) await this.api.put(`/onboarding/${this.orgId()}`, body); else { this.orgId.set((await this.api.post('/onboarding', body)).id); await this.api.reloadUser(); } }
      if (at === 2) { const body = { name: this.fname, ...spotBody(this.spot()), amenities: this.serv(), phone: this.b.phone || undefined }; if (this.fid()) await this.api.patch(this.fp(), body); else this.fid.set((await this.api.post(`/orgs/${this.orgId()}/facilities`, body)).id); await this.loadF(); }
      if (at === 3 && !this.spaces().length) throw new Error('Agrega al menos una cancha para continuar');
      if (at === 4) { if (this.hours.some((h) => h.closeMin <= h.openMin)) throw new Error('La hora de cierre debe ser posterior a la de apertura'); if (!ratesReady(this.prices())) throw new Error('Escribe el precio de día y de noche, entre semana y fin de semana'); await this.api.put(`/orgs/${this.orgId()}/onboarding/prices`, { hours: this.hours.map(({ label: _l, ...h }) => h), prices: this.prices().map(ratesBody), depositPercent: this.dep() }); this.priced = true; await this.loadF(); }
      if (at === 5) {
        await this.api.patch(this.fp(), { searchable: this.search() }); const r = await this.api.post(`${this.fp()}/publish`); await this.step(6); await this.api.reloadUser();
        this.toast.show(r.status === 'PUBLISHED' ? 'Tu complejo ya está publicado' : 'Enviamos tu complejo a revisión. Mientras tanto ya puedes usar el calendario.');
        await this.panel.load(this.orgId()!); await this.router.navigateByUrl('/panel'); return;
      }
      await this.step(at + 1); this.at.set(at + 1); this.prepare(); scrollTo({ top: 0 });
    });
  }
  leave() { void this.router.navigateByUrl('/'); }
}
