/** Jugador: inicio, búsqueda, ficha del complejo, notificaciones, cuenta y ayuda. */
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api, query } from '../core/api';
import { Availability, CatalogStore, Chrome, free, nextSaturday } from '../core/booking';
import { SITE_URL } from '../core/config';
import { addDays, CANCEL_HOURS, F, half, today } from '../core/format';
import { locate, share } from '../core/native';
import { DatePick, Option, Pick } from '../core/pick';
import { action, Avatar, Badge, Field, Logo, MapView, Modal, Stars, Toast, Wait } from '../core/ui';
import { Password } from './access';

const OnPush = ChangeDetectionStrategy.OnPush;

@Component({
  selector: 'app-player-shell', changeDetection: OnPush, imports: [RouterOutlet, RouterLink, RouterLinkActive, Logo, Avatar],
  template: `<header [class.inner]="chrome.back()"><div class="wide-top"><app-logo />
      <nav aria-label="Principal"><a routerLink="/" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }">Inicio</a><a routerLink="/buscar" routerLinkActive="on">Buscar canchas</a><a routerLink="/reservas" routerLinkActive="on">Mis reservas</a>
        @if (api.user()?.role && api.user()!.role !== 'CUSTOMER') { <a routerLink="/admin">Administración</a> } @else if (api.user()?.orgs?.length) { <a routerLink="/panel">Mi complejo</a> } @else { <a routerLink="/registrar-complejo">Registra tu complejo</a> }</nav>
      <a class="ib bell" routerLink="/avisos" [attr.aria-label]="api.unread() ? 'Notificaciones, ' + api.unread() + ' sin leer' : 'Notificaciones'"><i class="ph ph-bell"></i>@if (api.unread()) { <span class="dot"></span> }</a>
      @if (api.user(); as u) { <a class="me" routerLink="/cuenta" aria-label="Mi cuenta"><app-avatar [name]="u.name" /></a> } @else { <a class="btn sm me" routerLink="/iniciar-sesion">Iniciar sesión</a> }</div>
      @if (chrome.back(); as b) { <div class="back"><button class="ib" aria-label="Volver" (click)="b.to()"><i class="ph ph-arrow-left"></i></button><b class="f1 cut">{{ b.title }}</b>@if (b.share) { <button class="ib" aria-label="Compartir" (click)="b.share!()"><i class="ph ph-share-network"></i></button> }</div> }</header>
    @if (!api.online()) { <div class="off" role="status"><i class="ph ph-wifi-slash"></i><div class="f1"><b>Sin conexión</b><p class="s">Puedes ver las reservas que ya abriste</p></div><button (click)="retry()">Reintentar</button></div> }
    <main><router-outlet /></main>
    @if (!chrome.bar()) { <nav class="tabbar" aria-label="Principal">@for (t of tabs; track t[0]) { <a [routerLink]="t[0]" routerLinkActive #a="routerLinkActive" [routerLinkActiveOptions]="{ exact: t[0] === '/' }" [class.on]="a.isActive"><i [class]="(a.isActive ? 'ph-fill' : 'ph') + ' ph-' + t[1]"></i>{{ t[2] }}@if (t[0] === '/avisos' && api.unread()) { <span class="dot"></span> }</a> }</nav> }`,
  styles: `:host{display:flex;flex-direction:column;min-height:100dvh} main{flex:1;display:flex;flex-direction:column} main>:not(router-outlet){display:block} header{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid var(--linea);padding-top:var(--arriba)} .wide-top{display:flex;align-items:center;gap:20px;height:74px;padding:0 46px} nav a{color:var(--gris);font-weight:600} .wide-top nav{display:flex;gap:34px;margin-left:auto;margin-right:10px;align-self:stretch} .wide-top nav a{display:flex;align-items:center;border-bottom:3px solid transparent;border-top:3px solid transparent;font-size:15.5px} .wide-top nav a:hover{color:var(--noche)} .wide-top nav a.on{color:var(--noche);border-bottom-color:var(--cesped)} .dot{position:absolute;top:9px;right:10px;width:9px;height:9px;border-radius:50%;background:var(--roja);border:2px solid #fff;box-sizing:content-box} .back,.tabbar{display:none}
    .off{background:var(--noche);color:#fff;display:flex;gap:14px;align-items:center;padding:10px 20px} .off i,.off button{color:var(--peto)} .off button{background:none;border:0;font-weight:700;padding:10px 0}
    @media(max-width:900px){.wide-top nav,.me{display:none} .wide-top{height:60px;padding:0 8px 0 16px} .bell{margin-left:auto} .inner .wide-top{display:none} .back{display:flex;align-items:center;height:60px;padding:0 8px} .tabbar{display:grid;grid-template-columns:repeat(5,1fr);position:sticky;bottom:0;background:#fff;border-top:1px solid var(--linea);padding:9px 4px calc(9px + var(--abajo));z-index:20} .tabbar a{display:grid;justify-items:center;gap:3px;font-size:12px;position:relative} .tabbar i{font-size:23px} .tabbar .on{color:var(--cesped)} .tabbar .dot{top:-3px;right:calc(50% - 15px)}}`,
})
export class PlayerShell {
  api = inject(Api); chrome = inject(Chrome);
  tabs = [['/', 'house', 'Inicio'], ['/buscar', 'magnifying-glass', 'Buscar'], ['/reservas', 'calendar-check', 'Reservas'], ['/avisos', 'bell', 'Avisos'], ['/cuenta', 'user', 'Cuenta']];
  constructor() { inject(CatalogStore); }
  async retry() { try { await this.api.get('/health'); location.reload(); } catch { /* sigue sin red */ } }
}

@Component({
  selector: 'app-footer', changeDetection: OnPush, imports: [Logo, RouterLink],
  template: `<footer><div class="cont row sb wrap"><app-logo white /><nav class="row g24 wrap"><a routerLink="/ayuda">Ayuda</a><a routerLink="/terminos">Términos</a><a routerLink="/privacidad">Privacidad</a><a routerLink="/registrar-complejo">Para complejos</a></nav></div></footer>`,
  styles: 'footer{background:var(--cesped-osc);color:#fff;padding:34px 0;margin-top:72px} a{font-size:15px} nav a:hover{text-decoration:underline} @media(max-width:900px){footer{display:none}}',
})
export class Footer {}

/** Tres horas representativas: en punto y, si quedan, de la noche, que es cuando más se juega. */
const pick = (t: { start: number; price: number }[]) => { const h = t.filter((x) => x.start % 60 === 0), late = h.filter((x) => x.start >= 1080); return (late.length ? late : h.length ? h : t).slice(0, 3); };

/** Los cuatro filtros obligatorios. `sector` vale «todos» para no limitar por sector. */
interface Find { ciudad: string; sector: string; fecha: string; deporte: string }
const ALL = 'todos';
/** Barra «Ciudad, Sector, Cuándo y Deporte» de la portada y de los resultados. */
@Component({
  selector: 'app-search-bar', changeDetection: OnPush, imports: [Pick, DatePick],
  template: `<form [class.line]="outlined()" (submit)="$event.preventDefault(); send()">
    <app-pick flat label="Ciudad" [options]="cat.cities()" [value]="v().ciudad" (picked)="city($event)" />
    <app-pick flat label="Sector" [options]="sectors()" [search]="'Buscar sector en ' + v().ciudad" empty="Primero elige la ciudad." [value]="v().sector" (picked)="set({ sector: $event })" />
    <app-date-pick flat label="Cuándo" [value]="v().fecha" (picked)="set({ fecha: $event })" />
    <app-pick flat label="Deporte" [options]="cat.sports()" [value]="v().deporte" (picked)="set({ deporte: $event })" />
    <button class="btn y" [disabled]="!ready()"><i class="ph ph-magnifying-glass"></i>Buscar</button></form>`,
  styles: `form{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;column-gap:9px;background:#fff;border-radius:16px;padding:8px;color:var(--noche);box-shadow:0 14px 34px #04261a4d;align-items:center} .line{box-shadow:none;border:1px solid var(--linea-2)} form>*{position:relative} form>:nth-child(-n+3)::after{content:'';position:absolute;right:-5px;top:2px;bottom:2px;width:1px;background:var(--linea)} .btn{min-height:60px;padding-inline:26px}
    @media(max-width:900px){form{grid-template-columns:1fr 1fr;column-gap:3px;row-gap:3px} form>*{position:static} form>app-pick:first-child,form>app-date-pick{border-right:1px solid var(--linea)} form>:nth-child(-n+3)::after{display:none} form>:nth-child(-n+2){border-bottom:1px solid var(--linea)} .btn{grid-column:1/-1;min-height:50px;margin-top:5px}}`,
})
export class SearchBar {
  cat = inject(CatalogStore); value = input.required<Partial<Find>>(); outlined = input(false); go = output<Find>(); /** No se llama «change» para no mezclarse con el evento del navegador que lanzan los campos de adentro. */ edited = output<Partial<Find>>();
  v = linkedSignal<Partial<Find>>(() => this.value());
  sectors = computed<Option[]>(() => { const l = this.cat.sectors(this.v().ciudad); return l.length ? [{ value: ALL, label: 'Todos los sectores', short: 'Todos' }, ...l] : []; });
  ready = computed(() => complete(this.v()));
  set(p: Partial<Find>) { this.v.update((v) => ({ ...v, ...p })); this.edited.emit(this.v()); }
  /** Al cambiar de ciudad, el sector anterior ya no aplica: se pasa a «Todos». */
  city(ciudad: string) { if (ciudad !== this.v().ciudad) this.set({ ciudad, ...(this.v().sector && { sector: ALL }) }); }
  send() { if (this.ready()) this.go.emit(this.v() as Find); }
}
const complete = (f: Partial<Find>): f is Find => !!(f.ciudad && f.sector && f.fecha && f.deporte);

@Component({
  selector: 'app-home', changeDetection: OnPush, imports: [SearchBar, RouterLink, Wait, Footer],
  template: `<section class="hero"><div class="cont"><h1>¿Dónde jugamos hoy?</h1><p>Mira qué canchas de sintético están libres y asegura tu hora.</p><app-search-bar [value]="find()" (edited)="find.set($any($event))" (go)="search($event)" /></div></section>
    <div class="cont body">@if (next(); as n) { <a class="next" [routerLink]="['/reservas', n.id]"><i class="ph ph-calendar-check"></i><div class="f1"><b>Tu próximo partido es {{ n.date === now ? 'hoy' : 'el ' + (n.date < week ? F.dow(n.date) : F.shortDate(n.date).toLowerCase()) }} a las {{ F.hm(n.start) }}</b><p class="s">{{ n.facility.name }}, {{ F.spacesLabel(n.spaces) }}</p></div><b class="s see">Ver reserva</b><i class="ph ph-caret-right car"></i></a> }
      <section class="stack"><div class="row sb"><h2>Libres {{ find().fecha === now ? 'hoy' : 'el ' + F.dow(find().fecha) }} {{ from() ? 'cerca de ' + from()!.name : 'en ' + find().ciudad }}</h2><a class="link nw" routerLink="/buscar" [queryParams]="{ ciudad: find().ciudad, sector: 'todos', fecha: find().fecha, deporte: find().deporte }">Ver todas</a></div>
        @if (q.value(); as r) { @if (r.results.length) { <div class="cards">@for (f of r.results.slice(0, 3); track f.id) { <a [routerLink]="['/canchas', f.slug]" [queryParams]="{ fecha: r.date }"><img [src]="F.img(f.image)" alt="" loading="lazy"><div class="row sb"><b class="cut">{{ f.name }}</b>@if (f.rating) { <span class="rate"><i class="ph-fill ph-star star"></i><b>{{ F.num(f.rating, 1) }}</b></span> }</div><p class="s g">{{ f.sector }}@if (f.km != null) {, a {{ F.num(f.km, 1) }} km}</p><div class="row sb g8"><span class="chips">@for (t of pick(f.times); track t.start) { <span class="slot">{{ F.hm(t.start) }}</span> }</span><span class="nw">Desde <b>{{ F.money(f.from, true) }}</b></span></div></a> }</div> }
          @else { <p class="note"><i class="ph ph-calendar-x"></i><span>No quedan canchas libres ese día en {{ find().ciudad }}. Prueba con otra fecha.</span></p> } } @else { <app-wait [q]="q" [rows]="[290]" /> }</section>
      <section class="stack"><h2>Busca por sector</h2><div class="chips">@for (s of cat.sectors(find().ciudad); track s.value) { <a class="chip" routerLink="/buscar" [queryParams]="{ ciudad: find().ciudad, sector: s.value, fecha: find().fecha, deporte: find().deporte }"><i class="ph ph-map-pin"></i>{{ s.label }}</a> }</div></section>
      <section class="own"><div><h2>¿Tienes canchas?</h2><p>Lleva tus reservas de WhatsApp, teléfono y la web en un solo calendario, sin turnos cruzados.</p></div><a class="btn y" routerLink="/registrar-complejo">Registrar mi complejo</a></section></div><app-footer />`,
  styles: `.hero{background:var(--cesped) url(/art/pitch-hero.svg) center/cover;color:#fff;padding:78px 0 156px} .hero h1{font-size:60px;line-height:1.08} .hero p{font-size:19px;margin:12px 0 34px} .body{display:grid;gap:44px;padding-top:40px} .body>*{min-width:0} .next{display:flex;gap:18px;align-items:center;background:var(--amar-c);border-radius:14px;padding:18px 22px} .next i{font-size:26px} .next p{color:var(--amar-t)} .car{display:none} .cards{display:grid;grid-template-columns:repeat(3,1fr);gap:24px} .cards a{display:grid;gap:7px;align-content:start;min-width:0} .cards img{width:100%;aspect-ratio:1.94;object-fit:cover;border-radius:16px;margin-bottom:5px}
    .own{background:var(--noche);color:#fff;border-radius:18px;padding:32px;display:flex;justify-content:space-between;align-items:center;gap:24px} .own p{max-width:540px;margin-top:8px;color:#dfe5f0}
    @media(max-width:900px){.hero{padding:30px 0 26px} .hero h1{font-size:36px} .hero p{font-size:16px;margin:8px 0 20px} .body{gap:34px;padding:20px 0 40px} .cards{grid-template-columns:1fr;gap:28px} .see{display:none} .car{display:block} .own{display:grid;padding:28px}}`,
})
export class Home {
  F = F; pick = pick; api = inject(Api); cat = inject(CatalogStore); router = inject(Router); now = today(); week = addDays(this.now, 7);
  /** Se propone el sector preferido de la persona; sin cuenta, toda la ciudad. */
  find = linkedSignal<Find>(() => { const s = this.cat.preferred(this.api.user()?.sector); return { ciudad: s?.city ?? 'Guayaquil', sector: s?.name ?? ALL, fecha: nextSaturday(), deporte: 'futbol' }; });
  from = computed(() => this.cat.sector(this.find().ciudad, this.find().sector));
  q = query(() => '/search', { params: () => { const f = this.find(); return { city: f.ciudad, lat: this.from()?.lat, lng: this.from()?.lng, date: f.fecha, sport: f.deporte, track: 0 }; } });
  mine = query(() => (this.api.user() ? '/bookings' : null), { cache: 'canchea_mis_reservas' });
  next = computed(() => { const l = (this.mine.value() ?? []) as any[]; return l.filter((b) => ['PENDING', 'CONFIRMED'].includes(b.status) && new Date(b.startAt) > new Date()).sort((a, b) => a.startAt.localeCompare(b.startAt))[0]; });
  search(f: Find) { void this.router.navigate(['/buscar'], { queryParams: f }); }
}

@Component({
  selector: 'app-result', changeDetection: OnPush, imports: [RouterLink],
  template: `<a class="rs" [routerLink]="['/canchas', f().slug]" [queryParams]="params()"><img [src]="F.img(f().image)" alt="" loading="lazy"><div class="stack s8"><div class="row sb top g8"><b>{{ f().name }}</b>@if (f().rating) { <span class="rate rt"><i class="ph-fill ph-star star"></i><b>{{ F.num(f().rating, 1) }}</b><span class="s g">({{ f().reviews }})</span></span> }</div><p class="s g">{{ f().sector }}@if (f().km != null) {, a {{ F.num(f().km, 1) }} km}<br>{{ F.typesLabel(f().types) }}{{ f().covered ? ' techada' : '' }}</p><span class="chips">@for (t of pick(f().times); track t.start) { <span class="slot">{{ F.hm(t.start) }}</span> }</span><p>Desde <b>{{ F.money(f().from, true) }}</b> la hora</p></div></a>`,
  styles: `.rs{display:grid;grid-template-columns:220px 1fr;gap:18px;align-items:center} img{width:100%;height:100%;min-height:136px;max-height:150px;object-fit:cover;border-radius:14px} @media(max-width:600px){.rs{grid-template-columns:112px 1fr;gap:14px} .rt{display:none}} :host(.mini) .rs{grid-template-columns:150px 1fr}`,
})
export class Result { F = F; pick = pick; f = input.required<any>(); params = input<any>({}); }

const EXTRAS: [string, string][] = [['techo', 'Techo'], ['parqueo', 'Parqueo'], ['iluminacion', 'Iluminación'], ['duchas', 'Duchas'], ['bar', 'Bar'], ['petos', 'Alquiler de petos']];
const MAX = 60, MIN = 10;
@Component({
  selector: 'app-search', changeDetection: OnPush, imports: [SearchBar, Result, MapView, Modal, Wait, RouterLink],
  template: `<div class="band"><app-search-bar [value]="find()" [outlined]="true" (go)="search($event)" /></div>
    @if (!applied() || (q.value() && !q.value()!.results.length)) { <div class="page"><section class="idle"><div><span class="rd"><i class="ph ph-map-trifold"></i></span>
        @if (applied()) { <h2 role="status">No hay resultados para la búsqueda</h2><p class="g">Prueba con otra fecha o cambia el sector, y toca Buscar de nuevo.</p> } @else { <h2>No hay filtros aplicados</h2><p class="g">Elige ciudad, sector, fecha y deporte. Luego toca Buscar para ver las canchas libres.</p> }</div></section>
      <section class="side off0" aria-hidden="true"><i class="ph ph-map-trifold"></i></section></div> }
    @else { <div class="page" [class.map]="map()"><section class="list">@if (q.value(); as r) {
      <div class="chips scroll"><button class="chip on" (click)="openFilters()"><i class="ph ph-sliders-horizontal"></i>Filtros{{ active() ? ' (' + active() + ')' : '' }}</button>
        @for (t of cat.types().slice(1, 2); track t.id) { <button class="chip" [class.v]="types().includes(t.id)" [attr.aria-pressed]="types().includes(t.id) ? 'mixed' : 'false'" (click)="go({ tipos: toggle(types(), t.id).join() || null })">{{ t.name }}@if (types().includes(t.id)) { <i class="ph ph-x"></i> }</button> }
        <button class="chip" [class.v]="extras().includes('techo')" (click)="go({ servicios: toggle(extras(), 'techo').join() || null })">Techada@if (extras().includes('techo')) { <i class="ph ph-x"></i> }</button>
        <button class="chip" [class.v]="max()" (click)="go(max() ? { max: null, min: null } : { max: 30 })">Menos de \${{ max() || 30 }}@if (max()) { <i class="ph ph-x"></i> }</button>
        <button class="chip" [class.v]="ahora() === '1'" (click)="go({ ahora: ahora() === '1' ? null : 1 })">Abierto ahora@if (ahora() === '1') { <i class="ph ph-x"></i> }</button></div>
      <div class="res"><div class="row sb"><h2 aria-live="polite">{{ F.plural(r.count, 'cancha libre', 'canchas libres') }}</h2><label class="sort s g"><i class="ph ph-arrows-down-up"></i><select aria-label="Ordenar" [value]="order()" (change)="go({ orden: $any($event.target).value })">@if (near0()) { <option value="distance" [selected]="order() === 'distance'">Más cercanas</option> }<option value="price" [selected]="order() === 'price'">Más baratas</option><option value="rating" [selected]="order() === 'rating'">Mejor calificadas</option></select></label></div>
        <div class="lines">@for (f of r.results; track f.id) { <app-result [f]="f" [params]="{ fecha: r.date }" (mouseenter)="sel.set(f.id)" /> }</div></div>
      <button class="btn k float" (click)="openMap(side)"><i class="ph ph-map-trifold"></i>Ver en el mapa</button> }
      @else { <app-wait [q]="q" [rows]="[40, 150, 150, 150]" [back]="['/', 'Ir al inicio']" /> }</section>
    <section class="side" #side><app-map [cover]="small ? [130, 310] : [40, 40]" [pins]="pins()" [(selected)]="sel" /><button class="ib loc" aria-label="Buscar cerca de mi ubicación" (click)="near()"><i class="ph ph-crosshair"></i></button>
      @if (map()) { <button class="btn k listb" (click)="map.set(false)"><i class="ph ph-list"></i>Ver lista</button>@if (chosen(); as f) { <div class="mc"><app-result class="mini" [f]="f" [params]="{ fecha: fecha() }" /><a class="btn w" [routerLink]="['/canchas', f.slug, 'horario']" [queryParams]="{ fecha: fecha() }">Ver horarios</a></div> } }
      @else { <button class="chip grow" (click)="map.set(true)"><i class="ph ph-arrows-out"></i>Ampliar mapa</button> }</section></div> }
    @if (filters(); as f) { <app-modal title="Filtros" (closed)="filters.set(null)">
      <div class="stack s8"><b>Tipo de cancha</b><div class="chips">@for (t of cat.types(); track t.id) { <button class="chip" [attr.aria-pressed]="f.types.includes(t.id)" (click)="upd({ types: toggle(f.types, t.id) })">{{ t.name }}</button> }</div></div><hr class="div">
      <div class="stack s8"><div class="row sb"><b>Precio por hora</b><b>{{ F.money(f.min, true) }} a {{ F.money(f.max, true) }}{{ f.max === 60 ? ' o más' : '' }}</b></div><div class="dual" [style.--a]="(f.min - 10) * 2 + '%'" [style.--b]="(f.max - 10) * 2 + '%'"><input type="range" min="10" max="60" step="1" aria-label="Precio mínimo" [value]="f.min" (input)="upd({ min: Math.min(+$any($event.target).value, f.max - 1) }); $any($event.target).value = filters()!.min"><input type="range" min="10" max="60" step="1" aria-label="Precio máximo" [value]="f.max" (input)="upd({ max: Math.max(+$any($event.target).value, f.min + 1) }); $any($event.target).value = filters()!.max"></div></div><hr class="div">
      <div class="stack s12"><b>Que tenga</b><div class="two g">@for (x of extrasList; track x[0]) { <label class="chk" style="color:var(--noche)"><input type="checkbox" [checked]="f.extras.includes(x[0])" (change)="upd({ extras: toggle(f.extras, x[0]) })">{{ x[1] }}</label> }</div></div>
      <ng-container ft><button class="btn o" (click)="filters.set(null); clear()">Limpiar</button><button class="btn" [disabled]="preview.value()?.count === 0" (click)="apply()">{{ !preview.value() ? 'Ver canchas' : preview.value()!.count ? 'Ver ' + F.plural(preview.value()!.count, 'cancha', 'canchas') : 'Ninguna cancha cumple' }}</button></ng-container></app-modal> }`,
  styles: `:host{flex:1;display:flex !important;flex-direction:column} .band{background:var(--niebla);border-bottom:1px solid var(--linea);padding:18px 32px;position:sticky;top:75px;z-index:12} .page{flex:1;display:grid;grid-template-columns:minmax(0,1.24fr) minmax(0,1fr);position:relative} .list{padding:24px 32px;display:grid;gap:18px;align-content:start;min-width:0} .res{display:grid;gap:18px} .sort{display:flex;gap:7px;align-items:center} .sort i{font-size:17px} .sort select{border:0;background:none;color:inherit;appearance:none;text-align:right;cursor:pointer;min-height:44px} .side{position:sticky;top:190px;height:calc(100dvh - 190px)} .side app-map{height:100%} .loc{position:absolute;right:16px;bottom:34px;background:#fff;box-shadow:0 4px 14px #17223b33;width:50px;height:50px;z-index:2} .loc:hover{background:#fff} .grow{position:absolute;right:16px;top:16px;z-index:2;box-shadow:0 4px 14px #17223b26} .float{display:none}
    .idle{display:grid;place-items:center;padding:48px 32px;text-align:center} .idle>div{max-width:440px;display:grid;gap:10px;justify-items:center} .idle h2{font-size:26px} .idle p{text-wrap:balance} .rd{display:none} .off0{background:#e9efeb;display:grid;place-items:center} .off0 i{font-size:120px;color:#a9bdb2}
    .map{grid-template-columns:1fr} .map .list{position:absolute;z-index:3;width:min(660px,100%);pointer-events:none} .map .list>*{pointer-events:auto} .map .res,.map .float{display:none} .mc{position:absolute;left:32px;bottom:32px;width:min(460px,100% - 32px);background:#fff;border-radius:16px;padding:18px;display:grid;gap:14px;box-shadow:0 12px 34px #17223b3d;z-index:2} .listb{position:absolute;right:16px;top:16px;z-index:4}
    .dual{position:relative;height:34px;margin:0 6px} .dual::before{content:'';position:absolute;inset:15px 0 auto;height:5px;border-radius:5px;background:linear-gradient(90deg,var(--apagado) var(--a),var(--cesped) var(--a) var(--b),var(--apagado) var(--b))} .dual input{position:absolute;inset:0;width:calc(100% + 24px);margin-left:-12px;appearance:none;background:none;pointer-events:none;height:34px} .dual input::-webkit-slider-thumb{appearance:none;pointer-events:auto;width:26px;height:26px;border-radius:50%;background:#fff;border:3px solid var(--cesped);cursor:grab} .dual input::-moz-range-thumb{pointer-events:auto;width:20px;height:20px;border-radius:50%;background:#fff;border:3px solid var(--cesped)} .dual input:focus-visible{outline:0} .dual input:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 4px #0b7a4b40}
    @media(max-width:900px){.band{position:static;padding:12px 16px} .page:not(.map){display:block} .page:not(.map) .side{display:none} .rd{display:grid;place-items:center;width:112px;height:112px;border-radius:50%;background:#e6eeea;margin-bottom:12px} .rd i{font-size:52px;color:#6c877a} .idle{padding:56px 24px} .idle h2{font-size:24px} .list{padding:16px} .chips.scroll{flex-wrap:nowrap;overflow-x:auto;margin-right:-16px;padding-right:16px;scrollbar-width:none} .float{display:flex;position:sticky;bottom:calc(86px + var(--abajo));justify-self:center;z-index:5} .side{position:relative;top:0;height:calc(100dvh - 134px - var(--abajo))} .mc{left:12px;right:12px;bottom:12px;width:auto} .loc{display:none} .listb{top:72px}}`,
})
export class SearchPage {
  F = F; Math = Math; extrasList = EXTRAS; cat = inject(CatalogStore); router = inject(Router); api = inject(Api); toast = inject(Toast);
  ciudad = input<string>(); sector = input<string>(); fecha = input<string>(); deporte = input<string>(); tipos = input<string>(); servicios = input<string>(); min = input<string>(); max = input<string>(); ahora = input<string>(); orden = input<string>();
  /** Solo se buscan los filtros que ya están en la dirección: editar la barra no cambia nada hasta tocar Buscar. */
  find = computed<Partial<Find>>(() => ({ ciudad: this.ciudad(), sector: this.sector(), fecha: /^\d{4}-\d\d-\d\d$/.test(this.fecha() ?? '') && this.fecha()! >= today() ? this.fecha() : undefined, deporte: this.deporte() }));
  applied = computed(() => complete(this.find()));
  types = computed(() => (this.tipos() ?? '').split(',').filter(Boolean)); extras = computed(() => (this.servicios() ?? '').split(',').filter(Boolean));
  active = computed(() => +!!this.types().length + +!!(this.max() || this.min()) + this.extras().length + +(this.ahora() === '1'));
  /** Punto para medir distancias: el sector elegido o, con «Todos», el sector preferido de la persona. */
  near0 = computed(() => { const f = this.find(), mine = this.cat.preferred(this.api.user()?.sector); return this.cat.sector(f.ciudad, f.sector) ?? (mine?.city === f.ciudad ? mine : undefined); });
  order = computed(() => this.orden() || (this.near0() ? 'distance' : 'rating'));
  private base = () => { const f = this.find(), o = this.near0(); return { city: f.ciudad, sector: f.sector === ALL ? null : f.sector, date: f.fecha, sport: f.deporte, lat: o?.lat, lng: o?.lng }; };
  q = query(() => (this.applied() ? '/search' : null), { params: () => ({ ...this.base(), types: this.types().join(), amenities: this.extras().join(), priceMin: this.min(), priceMax: this.max(), openNow: this.ahora() === '1' ? 1 : null, sort: this.order() }) });
  small = matchMedia('(max-width: 900px)').matches; openMap(el: HTMLElement) { this.map.set(true); setTimeout(() => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 61 })); }
  map = signal(false); sel = signal<string | null>(null);
  pins = computed(() => (this.q.value()?.results ?? []).map((r: any) => ({ id: r.id, lat: r.lat, lng: r.lng, label: F.money(r.from, true) })));
  chosen = computed(() => { const l = this.q.value()?.results ?? []; return l.find((r: any) => r.id === this.sel()) ?? l[0]; });
  filters = signal<{ types: string[]; min: number; max: number; extras: string[] } | null>(null);
  preview = query(() => (this.filters() ? '/search' : null), { params: () => { const f = this.filters(); return { ...this.base(), track: 0, types: f?.types.join(), amenities: f?.extras.join(), priceMin: f && f.min > MIN ? f.min : null, priceMax: f && f.max < MAX ? f.max : null, openNow: this.ahora() === '1' ? 1 : null }; } });
  toggle = (l: string[], x: string) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]);
  go(q: Record<string, unknown>) { void this.router.navigate([], { queryParams: q, queryParamsHandling: 'merge', replaceUrl: true }); }
  /** Si no hubo resultados, los filtros rápidos quedaron ocultos: Buscar empieza de cero para no dejar a nadie atascado. */
  search(f: Find) { const none = this.q.value() && !this.q.value()!.results.length; this.go({ ...f, ...(none && { tipos: null, min: null, max: null, servicios: null, ahora: null }) }); }
  openFilters() { this.filters.set({ types: this.types(), min: Number(this.min()) || MIN, max: Number(this.max()) || MAX, extras: this.extras() }); }
  upd(p: object) { this.filters.update((f) => ({ ...f!, ...p })); }
  apply() { const f = this.filters()!; this.filters.set(null); this.go({ tipos: f.types.join() || null, min: f.min > MIN ? f.min : null, max: f.max < MAX ? f.max : null, servicios: f.extras.join() || null }); }
  clear() { this.go({ tipos: null, min: null, max: null, servicios: null, ahora: null }); }
  async near() { try { const s = this.cat.nearest(await locate()); if (s) this.go({ ciudad: s.city, sector: s.name }); } catch { this.toast.show('No pudimos leer tu ubicación. Elige un sector.', true); } }
}

@Component({
  selector: 'app-facility-detail', changeDetection: OnPush, imports: [Wait, Stars, Avatar, Modal, Footer],
  template: `@if (q.value(); as f) { <div class="cont pg"><div class="mos">@for (u of photos().slice(0, 5); track $index) { <button (click)="photo.set($index)" [attr.aria-label]="'Ver foto ' + ($index + 1)"><img [src]="u" alt="">@if ($index === 4 || ($last && $index < 4)) { <span class="chip more"><i class="ph ph-image"></i>Ver {{ F.plural(photos().length, 'foto', 'fotos') }}</span> }</button> }</div>
      <div class="grid"><div class="info"><div class="stack s8"><h1>{{ f.name }}</h1><p class="row wrap s g"><span class="row g8"><i class="ph ph-map-pin"></i>{{ f.address }}</span>@if (f.reference) { <span class="row g8"><i class="ph ph-signpost"></i>{{ f.reference }}</span> }@if (f.rating) { <span class="rate"><i class="ph-fill ph-star star"></i><b style="color:var(--noche)">{{ F.num(f.rating, 1) }}</b> de {{ F.plural(f.reviews, 'reseña', 'reseñas') }}</span> }</p><p style="max-width:62ch">{{ f.description }}</p></div>
        <section><h2>Canchas</h2><div class="lines">@for (s of f.spaces; track s.id) { <div class="row g16"><img class="th" [src]="F.pitch(s.art)" alt=""><div class="f1"><b>{{ s.name }}</b><p class="s g">{{ F.spaceKind(s, true) }}</p></div></div> }</div></section>
        <section><h2>Precio por hora</h2><div class="pr">@for (b of prices(); track b[0]) { <div class="card"><b class="row g8"><i class="ph ph-{{ b[1] }}"></i>{{ b[0] }}</b><table><thead><tr class="s g"><td></td><td>Día</td><td>Desde 18:00</td></tr></thead><tbody>@for (r of b[2]; track r.name) { <tr><td>{{ r.name }}</td><td><b>{{ F.money(r.day) }}</b></td><td><b>{{ F.money(r.night) }}</b></td></tr> }</tbody></table></div> }</div></section>
        @if (services().length) { <section><h2>Servicios</h2><ul class="serv">@for (a of services(); track a[0]) { <li class="row g8"><i [class]="'ph ph-' + a[1]"></i>{{ a[0] }}</li> }</ul></section> }
        <section><h2>Condiciones</h2><ul class="lines"><li class="row g16"><i class="ph ph-wallet"></i><p>{{ f.depositPercent === 0 ? 'Reservas sin anticipo. Pagas en la cancha.' : f.depositPercent === 100 ? 'Pagas el total al reservar.' : 'Reservas con el ' + f.depositPercent + ' % de anticipo. El resto se paga en la cancha.' }}</p></li><li class="row g16"><i class="ph ph-calendar-x"></i><p>Cancela gratis hasta {{ hoursOf(f.cancelPolicy) }} horas antes. Después no se devuelve el anticipo.</p></li></ul></section>
        <section><h2>Reseñas</h2>@if (f.reviewList.length) { <div class="rev">@for (r of f.reviewList; track r.id) { <article class="stack s8"><div class="row"><app-avatar [name]="r.name" /><div><b>{{ r.name }}</b><br><app-stars [value]="r.rating" /></div></div><p>{{ r.comment }}</p></article> }</div> } @else { <p class="g">Aún no hay reseñas. Juega aquí y deja la primera.</p> }</section></div>
        <aside class="card box"><div><span class="t" style="font-size:22px">Desde {{ F.money(cheap(), true) }}</span> <span class="g">la hora</span></div><label class="field"><span>Fecha</span><span class="ico"><i class="ph ph-calendar-blank"></i><select class="inp" style="padding-left:44px" [value]="date()" (change)="date.set($any($event.target).value)">@for (d of days.value() ?? [{ date: date() }]; track d.date) { <option [value]="d.date" [disabled]="d.closed" [selected]="d.date === date()">{{ F.longDate(d.date) }}{{ d.closed ? ', cerrado' : '' }}</option> }</select></span></label>
          @if (av.value()) { @if (firstFree() != null) { <p class="note ok s"><i class="ph ph-check-circle"></i><span>Hay canchas libres desde las <b>{{ F.hm(firstFree()!) }}</b>.</span></p> } @else { <p class="note s"><i class="ph ph-calendar-x"></i><span>No quedan horas libres ese día. Prueba con otra fecha.</span></p> } } @else { <div class="sk" style="height:52px"></div> }
          <p class="s g">En el siguiente paso eliges la hora de inicio, la de fin y una o varias canchas. El mínimo es 1 hora.</p>
          <button class="btn w" (click)="pickTime()">Elegir horario</button></aside></div></div>
    <div class="cta"><div><b style="font-size:18px">Desde {{ F.money(cheap(), true) }}</b><p class="s g">la hora</p></div><button class="btn" (click)="pickTime()">Elegir horario</button></div><app-footer />
    @if (photo() != null) { <app-modal wide [title]="f.name" (closed)="photo.set(null)"><img class="full" [src]="photos()[photo()!]" alt=""><div class="row sb"><button class="ib box" aria-label="Foto anterior" (click)="photo.set((photo()! + photos().length - 1) % photos().length)"><i class="ph ph-caret-left"></i></button><span class="s g">{{ photo()! + 1 }} de {{ photos().length }}</span><button class="ib box" aria-label="Foto siguiente" (click)="photo.set((photo()! + 1) % photos().length)"><i class="ph ph-caret-right"></i></button></div></app-modal> }
    } @else { <div class="cont pg"><app-wait [q]="q" [rows]="[400, 60, 300]" [back]="['/buscar', 'Buscar canchas']" /></div> }`,
  styles: `.pg{padding-top:40px} .mos{display:grid;grid-template-columns:2fr 1fr 1fr;grid-template-rows:1fr 1fr;gap:8px;height:400px} .mos button{position:relative;border:0;padding:0;background:none;border-radius:14px;overflow:hidden;min-height:0} .mos button:first-child{grid-row:1/3} .mos button:only-child{grid-column:1/-1} .mos img{width:100%;height:100%;object-fit:cover} .more{position:absolute;right:12px;bottom:12px;border:0} .grid{display:grid;grid-template-columns:minmax(0,1fr) 378px;gap:40px;margin-top:32px;align-items:start} .info{display:grid;gap:40px;min-width:0} section{display:grid;gap:16px} .info i{font-size:21px} .th{width:104px;border-radius:9px} .serv{display:grid;grid-template-columns:1fr 1fr;gap:14px} .serv i{color:var(--cesped)} .rev{display:grid;grid-template-columns:1fr 1fr;gap:28px} .box{position:sticky;top:98px;display:grid;gap:16px;box-shadow:0 10px 30px #17223b1a} .pr{display:grid;grid-template-columns:1fr 1fr;gap:16px} .pr .card{padding:18px 20px;display:grid;gap:10px} .pr table{width:100%;border-collapse:collapse} .pr td{padding:5px 0} .pr td+td{text-align:right} .cta{display:none} .full{width:100%;border-radius:12px;max-height:60dvh;object-fit:contain;background:#eef2f0}
    @media(max-width:900px){.pg{padding-top:0} .mos{margin:0 -16px;height:230px;display:block} .mos button{height:100%;width:100%;border-radius:0} .mos button:not(:first-child){display:none} .grid{grid-template-columns:1fr;margin-top:22px;gap:32px} .box{display:none} .rev,.pr{grid-template-columns:1fr} .cta{display:flex;justify-content:space-between;align-items:center;position:sticky;bottom:0;background:#fff;border-top:1px solid var(--linea);padding:13px 16px calc(13px + var(--abajo));margin-top:32px;z-index:10}}`,
})
export class FacilityDetail {
  F = F; slug = input.required<string>(); fecha = input<string>(); router = inject(Router); toast = inject(Toast); private doc = inject(DOCUMENT);
  q = query(() => `/facilities/${encodeURIComponent(this.slug())}`);
  days = query(() => `/facilities/${encodeURIComponent(this.slug())}/days`, { params: () => ({ from: today(), count: 31 }) });
  date = linkedSignal(() => (this.fecha() && this.fecha()! >= today() ? this.fecha()! : nextSaturday()));
  av = query<Availability>(() => `/facilities/${encodeURIComponent(this.slug())}/availability`, { params: () => ({ date: this.date() }) });
  /** Primera hora en que alguna cancha tiene libre la hora mínima. */
  firstFree = computed(() => { const a = this.av.value(); return !a || a.closed ? null : (half(a.open, a.close - 60).find((m) => a.spaces.some((s) => free(s, m, m + 60, a.past))) ?? null); });
  photo = signal<number | null>(null);
  photos = computed(() => { const f = this.q.value(); return f ? [...f.images.map(F.img), F.pitch(f.spaces[0]?.art ?? 'green')] : []; });
  cheap = computed(() => Math.min(...(this.q.value()?.spaces ?? []).flatMap((s: any) => [s.weekday.day, s.weekday.night, s.weekend.day, s.weekend.night])));
  services = computed(() => { const f = this.q.value(); return !f ? [] : [...f.amenities.map((a: string) => F.AMENITY[a]).filter(Boolean), ...(f.spaces.some((s: any) => s.lighting) ? [['Iluminación', 'lightbulb']] : [])]; });
  /** Precios estándar por tipo de cancha, entre semana y fin de semana. */
  prices = computed(() => { const s = [...new Map<string, any>((this.q.value()?.spaces ?? []).map((x: any) => [x.typeId, x])).values()], of = (k: string) => s.map((x) => ({ name: x.type, ...x[k] })); return [['Lunes a viernes', 'briefcase', of('weekday')], ['Sábado y domingo', 'sun-horizon', of('weekend')]] as [string, string, { name: string; day: number; night: number }[]][]; });
  hoursOf = (p: string) => CANCEL_HOURS[p];
  constructor() {
    const c = inject(Chrome).use({ title: 'Complejo', bar: true, share: () => void this.share() });
    effect(() => { const f = this.q.value(); if (f) { c.title(f.name); this.doc.title = `${f.name} | Canchea`; } });
  }
  pickTime() { void this.router.navigate(['/canchas', this.slug(), 'horario'], { queryParams: { fecha: this.date() } }); }
  async share() { const f = this.q.value(); if (f && (await share(f.name, `Mira ${f.name} en Canchea.`, `${SITE_URL}/canchas/${f.slug}`)) === 'copied') this.toast.show('Copiamos el enlace'); }
}

const NOTICE: Record<string, [string, string]> = { CONFIRMED: ['check-circle', 'var(--cesped)'], REVIEWING: ['hourglass', '#a87400'], MOVED: ['clock', 'var(--cielo)'], REVIEW: ['star', '#a87400'], REFUND: ['arrow-u-up-left', 'var(--gris)'], CANCELLED: ['x-circle', 'var(--roja)'], WARNING: ['warning', '#a87400'], REMINDER: ['bell', 'var(--cielo)'], NEW_BOOKING: ['calendar-plus', 'var(--cesped)'] };
@Component({
  selector: 'app-notices', changeDetection: OnPush, imports: [Wait],
  template: `<div class="cont n pg"><div class="row sb"><h1>Notificaciones</h1>@if (api.unread()) { <button class="link" (click)="read()">Marcar leídas</button> }</div>
    @if (q.value(); as v) { @for (g of groups(); track g[0]) { <section class="stack s8"><h3>{{ g[0] }}</h3><div class="lines">@for (n of g[1]; track n.id) { <button class="nt" (click)="open(n)"><span class="ic"><i [class]="'ph ph-' + icon(n)[0]" [style.color]="icon(n)[1]"></i></span><span class="f1"><b>{{ n.title }}</b><br><span class="s g">{{ n.body }}</span></span><span class="xs g r nw">{{ when(n.createdAt) }}@if (!n.readAt) { <span class="un" aria-label="Sin leer"></span> }</span></button> }</div></section> } @empty { <div class="empty"><i class="ph ph-bell"></i><p>Aquí verás los avisos de tus reservas.</p></div> } } @else { <app-wait [q]="q" [rows]="[70, 70, 70]" /> }</div>`,
  styles: `.pg{padding-block:44px 80px;display:grid;gap:28px} .nt{display:flex;gap:16px;align-items:flex-start;width:100%;border:0;border-bottom:1px solid var(--linea);background:none;text-align:left} .ic{display:grid;place-items:center;width:44px;height:44px;border-radius:11px;background:#f0f5f2;flex:none} .un{display:block;width:10px;height:10px;border-radius:50%;background:var(--cesped);margin:8px 0 0 auto} @media(max-width:900px){.pg{padding-block:24px}}`,
})
export class Notices {
  api = inject(Api); router = inject(Router); q = query(() => '/notifications');
  groups = computed(() => { const t = today(), w = addDays(t, -7), l = (this.q.value()?.items ?? []) as any[], d = (n: any) => F.local(n.createdAt).date; return ([['Hoy', l.filter((n) => d(n) === t)], ['Esta semana', l.filter((n) => d(n) < t && d(n) > w)], ['Antes', l.filter((n) => d(n) <= w)]] as [string, any[]][]).filter((g) => g[1].length); });
  icon = (n: any) => NOTICE[n.type] ?? ['bell', 'var(--gris)'];
  when = (iso: string) => { const l = F.local(iso); return l.date === today() ? F.hm(l.min) : F.shortDay(l.date); };
  async read() { await this.api.post('/notifications/read'); this.api.unread.set(0); await this.q.reload(); }
  async open(n: any) { if (!n.readAt) void this.read().catch(() => {}); if (n.link) await this.router.navigateByUrl(n.link); }
}

@Component({
  selector: 'app-account', changeDetection: OnPush, imports: [Avatar, Modal, Field, FormsModule, RouterLink, Password],
  template: `@if (api.user(); as u) { <div class="cont n pg"><div class="row g16"><app-avatar [name]="u.name" size="lg" /><div class="f1"><h1>{{ u.name }}</h1>@if (played(); as p) { <p class="g s">{{ p }}</p> }</div></div>
      <section><div class="row sb"><h2>Mis datos</h2><button class="link" (click)="edit()">Editar</button></div><dl class="lines">@for (r of [['Correo', u.email], ['Celular', F.phone(u.phone) || 'Sin registrar'], ['Sector preferido', u.sector || 'Sin elegir']]; track r[0]) { <div class="row sb"><dt class="g">{{ r[0] }}</dt><dd class="b cut">{{ r[1] }}</dd></div> }</dl></section>
      <section><h2>Avisos</h2><div class="lines">@for (n of prefs; track n[0]) { <label class="row sb"><span><b>{{ n[1] }}</b><br><span class="s g">{{ n[0] === 'notifyLastMinute' ? 'En ' + (u.sector || 'tu sector') : n[2] }}</span></span><input type="checkbox" class="sw" role="switch" [checked]="$any(u)[n[0]]" (change)="pref(n[0], $any($event.target))"></label> }</div></section>
      <section><h2>Cuenta</h2><div class="lines links"><button class="row g16" (click)="modal.set('card')"><i class="ph ph-credit-card"></i><b class="f1">Formas de pago</b><i class="ph ph-caret-right"></i></button><button class="row g16" (click)="security()"><i class="ph ph-lock"></i><b class="f1">Contraseña y sesiones abiertas</b><i class="ph ph-caret-right"></i></button>
        @if (u.role !== 'CUSTOMER') { <a class="row g16" routerLink="/admin"><i class="ph ph-shield-check"></i><b class="f1">Administración de Canchea</b><i class="ph ph-caret-right"></i></a> }
        @if (u.orgs.length) { <a class="row g16" routerLink="/panel"><i class="ph ph-storefront"></i><b class="f1">Panel de {{ u.orgs[0].name }}</b><i class="ph ph-caret-right"></i></a> } @else if (u.role === 'CUSTOMER') { <a class="row g16" routerLink="/registrar-complejo"><i class="ph ph-storefront"></i><b class="f1">Registrar mi complejo</b><i class="ph ph-caret-right"></i></a> }
        <a class="row g16" routerLink="/ayuda"><i class="ph ph-question"></i><b class="f1">Ayuda</b><i class="ph ph-caret-right"></i></a></div></section>
      <button class="btn od w" (click)="api.logout()">Cerrar sesión</button></div>
    @if (modal() === 'edit') { <app-modal title="Mis datos" (closed)="modal.set('')"><app-field label="Nombre y apellido" [err]="act.fields()['name']"><input [(ngModel)]="f.name" autocomplete="name"></app-field><app-field label="Celular" [err]="act.fields()['phone']"><input type="tel" [(ngModel)]="f.phone" autocomplete="tel"></app-field><app-field label="Sector preferido"><select [(ngModel)]="f.sector"><option [ngValue]="null">Sin elegir</option>@for (c of cat.cities(); track c.value) { <optgroup [label]="c.label">@for (s of cat.sectors(c.value); track s.value) { <option [ngValue]="c.value === 'Guayaquil' ? s.value : s.value + ', ' + c.value">{{ s.label }}</option> }</optgroup> }</select></app-field>@if (act.error(); as e) { <p class="err">{{ e }}</p> }<ng-container ft><button class="btn o" (click)="modal.set('')">Cancelar</button><button class="btn" [disabled]="act.busy()" (click)="save()">Guardar</button></ng-container></app-modal> }
    @if (modal() === 'card') { <app-modal title="Formas de pago" (closed)="modal.set('')"><p>Pagas con tarjeta o transferencia al reservar. Por tu seguridad no guardamos el número de tu tarjeta: lo escribes en cada reserva y va directo a la pasarela de pago.</p><ng-container ft><button class="btn" (click)="modal.set('')">Entendido</button></ng-container></app-modal> }
    @if (modal() === 'pass') { <app-modal title="Contraseña y sesiones" (closed)="modal.set('')"><app-field label="Contraseña actual" [err]="act.fields()['current']"><app-password [value]="p.current" (valor)="p.current = $any($event).detail" /></app-field><app-field label="Contraseña nueva" hint="Mínimo 8 caracteres, con un número." [err]="act.fields()['password']"><app-password auto="new-password" [value]="p.password" (valor)="p.password = $any($event).detail" /></app-field>@if (act.error(); as e) { <p class="err">{{ e }}</p> }<button class="btn sm" style="justify-self:start" [disabled]="act.busy()" (click)="change()">Cambiar contraseña</button><hr class="div"><b>Sesiones abiertas</b><div class="lines">@for (s of sessions(); track s.id) { <div class="row g16"><i [class]="'ph ph-' + (s.client === 'app' ? 'device-mobile' : 'desktop')"></i><div class="f1"><b>{{ device(s) }}</b><p class="s g">{{ s.current ? 'Este dispositivo' : 'Última vez: ' + F.stamp(s.lastUsedAt) }}</p></div>@if (!s.current) { <button class="link rojo s" (click)="close(s.id)">Cerrar</button> }</div> }</div></app-modal> } }`,
  styles: `.pg{padding-block:44px 80px;display:grid;gap:36px} section{display:grid;gap:14px} .links>*{width:100%;border:0;border-bottom:1px solid var(--linea);background:none;text-align:left} .links i{font-size:22px} label.row{cursor:pointer} @media(max-width:900px){.pg{padding-block:24px 32px}}`,
})
export class Account {
  F = F; api = inject(Api); cat = inject(CatalogStore); toast = inject(Toast); act = action(); modal = signal<'' | 'edit' | 'card' | 'pass'>(''); sessions = signal<any[]>([]);
  prefs = [['notifyChanges', 'Confirmaciones y cambios', 'Notificación y correo'], ['notifyReminder', 'Recordatorio del partido', '3 horas antes'], ['notifyLastMinute', 'Canchas libres de último momento', '']];
  f: { name: string; phone: string; sector: string | null } = { name: '', phone: '', sector: null }; p = { current: '', password: '' };
  list = query(() => '/bookings', { cache: 'canchea_mis_reservas' });
  played = computed(() => { const l = ((this.list.value() ?? []) as any[]).filter((b) => b.status === 'COMPLETED' && !b.guest); return l.length ? `${F.plural(l.length, 'partido', 'partidos')} desde ${F.monthName(l[l.length - 1].date).toLowerCase()}` : ''; });
  edit() { const u = this.api.user()!; this.f = { name: u.name, phone: F.phone(u.phone), sector: u.sector }; this.modal.set('edit'); }
  save() { return this.act.run(async () => { this.api.user.set(await this.api.patch('/auth/me', { ...this.f, phone: this.f.phone || undefined })); this.modal.set(''); this.toast.show('Guardamos tus datos'); }); }
  async pref(k: string, el: HTMLInputElement) { try { this.api.user.set(await this.api.patch('/auth/me', { [k]: el.checked })); } catch (e) { el.checked = !el.checked; this.toast.error(e); } }
  async security() { this.p = { current: '', password: '' }; this.modal.set('pass'); try { this.sessions.set(await this.api.get('/auth/sessions')); } catch (e) { this.toast.error(e); } }
  change() { return this.act.run(async () => { await this.api.post('/auth/password', this.p); this.modal.set(''); this.toast.show('Cambiaste tu contraseña y cerramos las otras sesiones'); }); }
  async close(id: string) { try { await this.api.del(`/auth/sessions/${id}`); this.sessions.update((l) => l.filter((s) => s.id !== id)); } catch (e) { this.toast.error(e); } }
  device(s: any) { if (s.client === 'app') return 'App de Canchea'; const u = s.userAgent as string; return `${/Edg/.test(u) ? 'Edge' : /Firefox/.test(u) ? 'Firefox' : /Chrome/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'Navegador'} en ${/Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iPhone' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'otro equipo'}`; }
}

@Component({
  selector: 'app-help', changeDetection: OnPush, imports: [FormsModule, Field, RouterLink, Badge, Footer],
  template: `<div class="cont n pg"><h1>Ayuda</h1><div class="lines">@for (x of faq; track x[0]) { <details><summary><b>{{ x[0] }}</b><i class="ph ph-caret-down"></i></summary><p class="g">{{ x[1] }}</p></details> }</div>
    <section class="card stack"><h2>Escríbenos</h2>@if (api.user()) { <form class="stack" (ngSubmit)="send()"><app-field label="Asunto" [err]="act.fields()['subject']"><input name="s" maxlength="120" [(ngModel)]="f.subject"></app-field><app-field label="¿Qué pasó?" hint="Si es sobre una reserva, incluye el código." [err]="act.fields()['message']"><textarea name="m" maxlength="2000" [(ngModel)]="f.message"></textarea></app-field>@if (act.error(); as e) { <p class="err">{{ e }}</p> }<button class="btn" style="justify-self:start" [disabled]="act.busy()">Enviar</button></form>
      @if (mine.value()?.length) { <h3>Tus consultas</h3><div class="lines">@for (t of mine.value(); track t.id) { <div class="row sb"><div class="f1"><b>{{ t.subject }}</b><p class="s g">{{ F.stamp(t.createdAt) }}</p></div><app-badge [custom]="t.resolvedAt ? ['Resuelta', 'ok', 'check-circle'] : ['En revisión', 'warn', 'clock']" /></div> }</div> } } @else { <p class="g">Inicia sesión para que podamos responderte.</p><a class="btn" style="justify-self:start" routerLink="/iniciar-sesion" [queryParams]="{ volver: '/ayuda' }">Iniciar sesión</a> }</section></div><app-footer />`,
  styles: `.pg{padding-block:44px;display:grid;gap:32px} summary{display:flex;justify-content:space-between;gap:12px;cursor:pointer;list-style:none} details p{margin-top:8px} details[open] i{rotate:180deg}`,
})
export class Help {
  F = F; api = inject(Api); toast = inject(Toast); act = action(); f = { subject: '', message: '' }; mine = query(() => (this.api.user() ? '/support' : null));
  faq = [['¿Cómo aseguro mi cancha?', 'Elige la hora, paga el anticipo o el total y recibirás la confirmación. Mientras pagas guardamos la cancha por unos minutos.'], ['¿Puedo cancelar?', 'Sí. Cada complejo define hasta cuándo puedes cancelar gratis; lo verás antes de pagar y en el detalle de tu reserva. Después de esa hora no se devuelve el anticipo.'], ['¿Cómo cambio el horario?', 'Entra a Mis reservas, abre la reserva y toca Cambiar horario. Verás solo las horas libres y si cambia el precio.'], ['¿Qué pasa si pago por transferencia?', 'El complejo revisa el depósito y confirma tu turno. Mientras tanto tu reserva aparece como pendiente y nadie más puede tomarla.'], ['¿Cómo invito a mi equipo?', 'En el detalle de tu reserva toca Avisar al equipo. Quien abra el enlace verá la hora y la dirección, sin tus datos de pago.']];
  send() { return this.act.run(async () => { await this.api.post('/support', this.f); this.f = { subject: '', message: '' }; this.toast.show('Recibimos tu consulta. Te avisaremos cuando la resolvamos.'); await this.mine.reload(); }); }
}

const DOCS: Record<string, { title: string; parts: [string, string][] }> = {
  terminos: { title: 'Términos de uso', parts: [['Qué es Canchea', 'Canchea conecta a jugadores con complejos deportivos. El complejo es responsable de la cancha y del servicio; Canchea ofrece la búsqueda, la reserva y el registro de los pagos.'], ['Reservas y pagos', 'El precio, el anticipo y la política de cancelación se muestran antes de pagar y quedan fijos para esa reserva aunque el complejo los cambie después.'], ['Cancelaciones', 'Si cancelas dentro del plazo gratuito se devuelve lo pagado. Si el complejo cancela, se devuelve todo.'], ['Tu cuenta', 'Eres responsable de tu contraseña. Puedes cerrar las sesiones abiertas desde tu cuenta.'], ['Aviso', 'Este es un texto base. Debe revisarlo un abogado antes de abrir el servicio al público.']] },
  privacidad: { title: 'Política de privacidad', parts: [['Qué guardamos', 'Tu nombre, correo, celular, sector preferido y tus reservas. No guardamos el número de tu tarjeta.'], ['Quién lo ve', 'El complejo donde reservas ve tu nombre, celular y las reservas que hiciste ahí. Ningún complejo ve tus reservas en otros.'], ['Ubicación', 'Solo se usa mientras buscas, si lo permites, y no se guarda en tu cuenta.'], ['Mediciones', 'Contamos búsquedas y reservas con un identificador anónimo para mejorar el servicio.'], ['Tus derechos', 'Puedes pedir una copia, una corrección o la eliminación de tus datos desde Ayuda.'], ['Aviso', 'Este es un texto base. Debe revisarlo un abogado según la Ley Orgánica de Protección de Datos Personales del Ecuador.']] },
};
@Component({ selector: 'app-legal', changeDetection: OnPush, imports: [Footer], template: `<div class="cont n" style="padding-block:44px"><h1>{{ d().title }}</h1>@for (p of d().parts; track p[0]) { <section class="mt stack s8"><h2>{{ p[0] }}</h2><p>{{ p[1] }}</p></section> }</div><app-footer />` })
export class Legal { doc = input('terminos'); d = computed(() => DOCS[this.doc()]); }

@Component({ selector: 'app-not-found', changeDetection: OnPush, imports: [RouterLink], template: `<div class="cont n c stack" style="padding-block:56px;justify-items:center"><img src="art/pitch-pale.svg" alt="" width="420" style="border-radius:16px"><h1>Esta página quedó fuera de la cancha</h1><p class="g">Revisa la dirección o vuelve al inicio.</p><a class="btn" routerLink="/">Ir al inicio</a></div>` })
export class NotFound {}
