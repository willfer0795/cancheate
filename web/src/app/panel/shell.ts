/** Marco del panel del complejo: menú, instalación activa, acompañamiento de soporte y formularios globales. */
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api, Panel } from '../core/api';
import { Chrome } from '../core/booking';
import { F } from '../core/format';
import { Avatar, Logo, Modal, Toast } from '../core/ui';
import { BlockForm, Desk, NewBooking } from './forms';

const OnPush = ChangeDetectionStrategy.OnPush;
const MENU: [string, [string, string, string, string?][]][] = [
  ['Día a día', [['', 'house', 'Inicio'], ['calendario', 'calendar-blank', 'Calendario'], ['reservas', 'list-checks', 'Reservas'], ['clientes', 'users', 'Clientes'], ['pagos', 'money', 'Pagos']]],
  ['Mi complejo', [['instalaciones', 'buildings', 'Instalaciones', 'schedule.manage'], ['canchas', 'soccer-ball', 'Canchas', 'schedule.manage'], ['horarios', 'clock', 'Horarios y bloqueos', 'schedule.manage'], ['tarifas', 'tag', 'Tarifas', 'schedule.manage']]],
  ['Mi negocio', [['reportes', 'chart-bar', 'Reportes', 'reports.view'], ['liquidaciones', 'hand-coins', 'Liquidaciones', 'billing.manage'], ['equipo', 'users-three', 'Equipo', 'team.manage'], ['suscripcion', 'crown', 'Suscripción', 'billing.manage'], ['configuracion', 'gear', 'Configuración', 'team.manage']]],
];
export function menuFor(p: Panel) { return MENU.map(([t, l]) => [t, l.filter((x) => !x[3] || p.can(x[3]))] as [string, typeof l]).filter((g) => g[1].length); }

@Component({
  selector: 'app-panel-shell', changeDetection: OnPush, imports: [RouterOutlet, RouterLink, RouterLinkActive, Logo, Modal, NewBooking, BlockForm],
  template: `<div class="adm"><aside><app-logo white to="/panel" />
      <button class="who" (click)="pick.set(true)" aria-label="Cambiar de instalación"><i class="ph ph-map-pin"></i><span class="f1"><b>{{ panel.facility()?.name ?? panel.org()?.name }}</b><br><span class="xs">{{ F.plural(panel.org()?.facilities?.length ?? 0, 'instalación', 'instalaciones') }}</span></span><i class="ph ph-caret-up-down"></i></button>
      @for (g of menu(); track g[0]) { <p class="gh">{{ g[0] }}</p><nav [attr.aria-label]="g[0]">@for (m of g[1]; track m[0]) { <a [routerLink]="['/panel', ...(m[0] ? [m[0]] : [])]" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: !m[0] }"><i [class]="'ph ph-' + m[1]"></i>{{ m[2] }}@if (m[0] === 'reservas' && panel.pending()) { <span class="cnt">{{ panel.pending() }}</span> }</a> }</nav> }
      <p class="gh">Mi cuenta</p><nav><a routerLink="/avisos"><i class="ph ph-bell"></i>Avisos@if (api.unread()) { <span class="cnt">{{ api.unread() }}</span> }</a><a routerLink="/"><i class="ph ph-arrow-u-up-left"></i>Ir al sitio</a></nav></aside>
    <div class="bodyc"><header class="mt0">@if (chrome.back(); as b) { <button class="ib bk" aria-label="Volver" (click)="b.to()"><i class="ph ph-arrow-left"></i></button><b class="sw1 cut">{{ b.title }}</b> } @else { <button class="sw1" (click)="pick.set(true)"><i class="ph ph-map-pin"></i><span class="cut">{{ panel.facility()?.name ?? panel.org()?.name }}</span><i class="ph ph-caret-up-down"></i></button> }<a class="ib" routerLink="/avisos" aria-label="Avisos"><i class="ph ph-bell"></i></a></header>
      @if (panel.org()?.support) { <div class="supb" role="status"><i class="ph ph-headset"></i><span>Estás viendo el panel de {{ panel.org()!.name }} como soporte. Todo queda en la auditoría.</span><button class="btn k sm" (click)="exit()">Salir</button></div> }
      @if (panel.org()?.suspended) { <div class="supb" style="background:var(--rojo-c)"><i class="ph ph-prohibit"></i><span>Tu negocio está suspendido. Puedes ver tus datos, pero no crear ni cambiar nada. Escríbenos desde <a class="link" routerLink="/ayuda">Ayuda</a>.</span></div> }
      <main>@if (panel.org()) { <router-outlet /> } @else { <div class="empty"><h2>No pudimos cargar tu panel</h2><p style="margin:10px 0 18px">Revisa tu conexión y vuelve a intentar.</p><button class="btn" (click)="reload()">Intentar de nuevo</button></div> }</main>
      <nav class="tabbar" aria-label="Principal"><a routerLink="/panel" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }"><i class="ph ph-house"></i>Inicio</a><a routerLink="/panel/calendario" routerLinkActive="on"><i class="ph ph-calendar-blank"></i>Calendario</a><button class="fab" (click)="desk.booking.set({})"><i class="ph ph-plus"></i>Reservar</button><a routerLink="/panel/reservas" routerLinkActive="on"><i class="ph ph-list-checks"></i>Reservas</a><a routerLink="/panel/mas" [class.on]="more()"><i class="ph ph-list"></i>Más</a></nav></div></div>
    @if (desk.booking()) { <app-new-booking /> }@if (desk.block()) { <app-block-form /> }
    @if (pick()) { <app-modal title="Tus instalaciones" (closed)="pick.set(false)"><div class="stack s8" role="radiogroup">@for (f of panel.org()?.facilities ?? []; track f.id) { <button class="opt" role="radio" [attr.aria-checked]="f.id === panel.facilityId()" (click)="panel.pick(f.id); pick.set(false)"><span class="rad"></span><span class="f1"><b>{{ f.name }}</b><br><span class="s g">{{ f.sector }}{{ f.status === 'PUBLISHED' ? '' : f.status === 'DRAFT' ? ', borrador' : ', en revisión' }}</span></span></button> }</div>@if (panel.orgs().length > 1) { <b>Tus negocios</b><div class="chips">@for (o of panel.orgs(); track o.id) { <button class="chip" [attr.aria-pressed]="o.id === panel.org()?.id" (click)="org(o.id)">{{ o.name }}</button> }</div> }@if ((panel.org()?.facilities?.length ?? 0) > 1 && !panel.org()?.support) { <a class="link" routerLink="/elegir-instalacion">Ver todas con sus reservas de hoy</a> }</app-modal> }`,
})
export class PanelShell {
  F = F; api = inject(Api); panel = inject(Panel); desk = inject(Desk); chrome = inject(Chrome); router = inject(Router); toast = inject(Toast); pick = signal(false); menu = computed(() => menuFor(this.panel));
  constructor() { this.desk.booking.set(null); this.desk.block.set(null); }
  more() { return !/^\/panel(\/(calendario|reservas).*)?(\?.*)?$/.test(this.router.url); }
  async org(id: string) { try { this.panel.facilityId.set(null); await this.panel.load(id); this.panel.enter(); this.pick.set(false); await this.router.navigateByUrl('/panel'); } catch (e) { this.toast.error(e); } }
  async reload() { try { await this.panel.load(); } catch (e) { this.toast.error(e); } }
  async exit() { try { await this.api.del('/admin/support'); await this.api.reloadUser(); this.panel.org.set(null); await this.router.navigateByUrl('/admin/organizaciones'); } catch (e) { this.toast.error(e); } }
}

@Component({
  selector: 'app-panel-more', changeDetection: OnPush, imports: [RouterLink, Avatar],
  template: `<h1>Más</h1>@if (api.user(); as u) { <a class="card row" routerLink="/cuenta"><app-avatar [name]="u.name" /><span class="f1"><b>{{ u.name }}</b><br><span class="s g">{{ F.ROLE[panel.org()?.role ?? ''] }} de {{ panel.org()?.name }}</span></span><i class="ph ph-caret-right"></i></a> }
    @for (g of menu(); track g[0]) { <section class="card st"><h2>{{ g[0] }}</h2><nav class="lines">@for (m of g[1]; track m[0]) { @if (!['', 'calendario', 'reservas'].includes(m[0])) { <a class="row g16" [routerLink]="['/panel', m[0]]"><i [class]="'ph ph-' + m[1]"></i><b class="f1">{{ m[2] }}</b><i class="ph ph-caret-right"></i></a> } }</nav></section> }<a class="btn o w" routerLink="/">Ir al sitio de jugadores</a><button class="btn od w" (click)="api.logout()">Cerrar sesión</button>`,
})
export class PanelMore { F = F; api = inject(Api); panel = inject(Panel); menu = computed(() => menuFor(this.panel)); }
