/** Elegir instalación: aparece al entrar cuando hay más de una. */
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, Panel, query } from '../core/api';
import { F } from '../core/format';
import { Avatar, Logo, Toast, Wait } from '../core/ui';
import { FacilityForm } from './setup';

@Component({
  selector: 'app-choose', changeDetection: ChangeDetectionStrategy.OnPush, imports: [Logo, Avatar, Wait, FacilityForm],
  template: `<header><app-logo />@if (api.user(); as u) { <div class="row g16"><app-avatar [name]="u.name" /><span class="who"><b>{{ u.name }}</b><br><span class="xs g">{{ panel.org()?.name }}</span></span><button class="link out" (click)="api.logout()">Cerrar sesión</button></div> }</header>
    <main class="cont"><div><h1>¿A qué instalación quieres entrar?</h1><p class="g">Hola, {{ first() }}. Puedes cambiar de instalación cuando quieras desde el menú del panel.</p></div>
      @if (panel.orgs().length > 1) { <div class="chips" role="group" aria-label="Tus negocios">@for (o of panel.orgs(); track o.id) { <button class="chip" [attr.aria-pressed]="o.id === panel.org()?.id" (click)="org(o.id)">{{ o.name }}</button> }</div> }
      @if (q.value(); as l) { <ul class="grid">@for (f of l; track f.id) { <li class="card" [class.last]="f.id === last()"><div class="im"><img [src]="F.img(f.image)" alt="">@if (f.id === last()) { <span class="lb"><i class="ph ph-clock-counter-clockwise"></i>Tu último ingreso</span> }</div>
          <div class="in"><div><h2>{{ f.name }}</h2><p class="s g">{{ f.sector }}, {{ f.city }}<br>{{ F.plural(f.spaces, 'cancha', 'canchas') }}{{ f.status === 'PUBLISHED' ? '' : f.status === 'DRAFT' ? ', borrador' : ', en revisión' }}</p></div>
            <div class="nums"><p><b class="t">{{ f.today }}</b><span class="s g">{{ f.today === 1 ? 'reserva hoy' : 'reservas hoy' }}</span></p><p [class.am]="f.pending"><b class="t">{{ f.pending }}</b><span class="s" [class.g]="!f.pending">por confirmar</span></p></div>
            <button class="btn w" [class.o]="f.id !== last()" [attr.aria-label]="'Entrar a ' + f.name" (click)="enter(f.id)">Entrar</button></div></li> }</ul>
        @if (panel.can('team.manage')) { <button class="btn o add" (click)="add.set(true)"><i class="ph ph-plus"></i>Agregar instalación</button> } }
      @else { <app-wait [q]="q" [rows]="[440]" [back]="['/', 'Ir al sitio']" /> }</main>
    @if (add()) { <app-facility-form (closed)="added($event)" /> }`,
  styles: `:host{display:block;min-height:100dvh;background:var(--niebla)} header{background:#fff;border-bottom:1px solid var(--linea);display:flex;justify-content:space-between;align-items:center;gap:16px;min-height:calc(75px + var(--arriba));padding:calc(12px + var(--arriba)) 46px 12px} .who{line-height:1.25} .out{margin-left:20px;min-height:44px} main{display:grid;gap:28px;padding-block:48px 72px;max-width:1112px} main h1{margin-bottom:8px}
    .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px} .card{padding:0;overflow:hidden;display:flex;flex-direction:column} .last{border:2px solid var(--cesped)} .im{position:relative} img{width:100%;aspect-ratio:1.95;object-fit:cover} .lb{position:absolute;left:12px;top:12px;display:inline-flex;align-items:center;gap:7px;background:var(--peto);border-radius:8px;padding:5px 11px;font-size:14px;font-weight:700} .lb i{font-size:17px} .in{padding:18px 20px 20px;display:flex;flex-direction:column;gap:16px;flex:1} .in h2{font-size:21px;margin-bottom:6px} .nums{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--linea);padding-top:16px;margin-top:auto} .nums p{display:grid;gap:3px} .nums p+p{border-left:1px solid var(--linea);padding-left:18px} .nums .t{font-size:24px;line-height:1.1} .am{color:var(--amar-t)} .add{justify-self:start}
    @media(max-width:900px){header{padding-inline:16px} .who{display:none} .out{margin-left:0} main{padding-block:28px 40px;gap:22px} main h1{font-size:28px} .grid{grid-template-columns:minmax(0,1fr);gap:18px} .add{width:100%}}`,
})
export class Choose {
  F = F; api = inject(Api); panel = inject(Panel); router = inject(Router); toast = inject(Toast); add = signal(false);
  q = query<any[]>(() => (this.panel.org() ? `${this.panel.o()}/facilities` : null));
  first = computed(() => this.api.user()?.name.split(' ')[0] ?? '');
  last = signal(this.panel.lastFacility());
  enter(id: string) { this.panel.pick(id); this.panel.enter(); void this.router.navigateByUrl('/panel'); }
  async org(id: string) { try { this.panel.facilityId.set(null); const c = await this.panel.load(id); if (c && c.facilities.length === 1) this.enter(c.facilities[0].id); } catch (e) { this.toast.error(e); } }
  added(id: string | null) { this.add.set(false); if (id) { this.panel.pick(id); this.panel.enter(); void this.router.navigate(['/panel/instalaciones', id]); } }
}
