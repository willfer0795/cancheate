/** Ubicación de una instalación: mismos campos y mapa en el alta, en el panel y al agregar otra. */
import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { CatalogStore } from './booking';
import { Option, Pick } from './pick';
import { Field, MapView, Pin } from './ui';

export interface Spot { city: string; sector: string; address: string; reference: string; lat: number | null; lng: number | null }
export const NO_SPOT: Spot = { city: '', sector: '', address: '', reference: '', lat: null, lng: null };
export const spotOf = (f: any): Spot => ({ city: f.city, sector: f.sector, address: f.address, reference: f.reference ?? '', lat: f.lat, lng: f.lng });
export const spotReady = (s: Spot) => !!s.city && !!s.sector && s.address.trim().length > 3 && s.lat != null;
export const spotBody = (s: Spot) => ({ ...s, address: s.address.trim(), reference: s.reference.trim() || null });

/** El valor guardado siempre aparece en la lista, aunque ya no esté en el catálogo. */
const keep = (list: Option[], v: string) => (v && !list.some((o) => o.value === v) ? [{ value: v, label: v }, ...list] : list);

@Component({
  selector: 'app-place', changeDetection: ChangeDetectionStrategy.OnPush, imports: [Pick, Field],
  template: `<app-pick label="Ciudad" placeholder="Elige una ciudad" [options]="cities()" [err]="errors()['city']" [value]="value().city" (picked)="city($event)" />
    <app-pick label="Sector" [placeholder]="value().city ? 'Elige un sector' : 'Primero elige la ciudad'" [disabled]="!value().city" [search]="'Buscar sector en ' + value().city" [hint]="value().city ? 'Sectores disponibles en ' + value().city + '.' : ''" [options]="sectors()" [err]="errors()['sector']" [value]="value().sector" (picked)="sector($event)" />
    <app-field label="Dirección" [err]="errors()['address']"><span class="ico"><i class="ph ph-map-pin"></i><input class="inp" [value]="value().address" (input)="set({ address: $any($event.target).value })" maxlength="160" autocomplete="street-address" placeholder="Calle principal e intersección"></span></app-field>
    <app-field label="Referencia (opcional)" hint="Un lugar conocido que ayude a los jugadores a llegar." [err]="errors()['reference']"><span class="ico"><i class="ph ph-signpost"></i><input class="inp" [value]="value().reference" (input)="set({ reference: $any($event.target).value })" maxlength="120" placeholder="Ej.: junto al Banco Pichincha"></span></app-field>`,
  styles: ':host{display:grid;gap:16px;min-width:0} :host>*{min-width:0}',
})
export class Place {
  cat = inject(CatalogStore); value = model.required<Spot>(); errors = input<Record<string, string>>({});
  private now = computed(() => ({ city: this.value().city, sector: this.value().sector }), { equal: (a, b) => a.city === b.city && a.sector === b.sector });
  cities = computed(() => keep(this.cat.cities(), this.now().city));
  sectors = computed(() => keep(this.cat.sectors(this.now().city), this.now().sector));
  set(p: Partial<Spot>) { this.value.update((v) => ({ ...v, ...p })); }
  /** El pin salta al centro de la ciudad y luego al del sector; la persona solo lo afina. */
  city(city: string) {
    if (city === this.value().city) return;
    const l = this.cat.value()!.sectors.filter((s) => s.city === city), mid = (k: 'lat' | 'lng') => l.reduce((t, s) => t + s[k], 0) / l.length;
    this.set({ city, sector: '', lat: mid('lat'), lng: mid('lng') });
  }
  sector(name: string) { const s = this.cat.sector(this.value().city, name); this.set({ sector: name, ...(s && name !== this.value().sector && { lat: s.lat, lng: s.lng }) }); }
}

@Component({
  selector: 'app-place-map', changeDetection: ChangeDetectionStrategy.OnPush, imports: [MapView],
  template: `<app-map drag [pins]="pins()" (moved)="value.set({ ...value(), lat: $event.lat, lng: $event.lng })" />@if (!pins().length) { <div class="veil"><i class="ph ph-map-pin"></i><b>Elige la ciudad para ubicarte</b></div> } @else { <span class="badge">Arrastra el pin a la entrada</span> }`,
  styles: `:host{display:block;position:relative;border-radius:var(--r);overflow:hidden;border:1px solid var(--linea);min-height:300px} app-map{height:100%;min-height:inherit} .badge{position:absolute;left:14px;bottom:26px;background:#fff;z-index:2;box-shadow:0 1px 5px #17223b33} .veil{position:absolute;inset:0;z-index:3;background:#e9efebf2;display:grid;place-content:center;justify-items:center;gap:10px;color:var(--gris);text-align:center;padding:20px} .veil i{font-size:46px;color:#8fa79b}`,
})
export class PlaceMap {
  value = model.required<Spot>();
  pins = computed<Pin[]>(() => { const v = this.value(); return v.city && v.lat != null && v.lng != null ? [{ id: 'p', lat: v.lat, lng: v.lng }] : []; });
}
