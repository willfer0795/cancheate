/** Componentes compartidos por todas las áreas. */
import { AfterViewInit, booleanAttribute, ChangeDetectionStrategy, Component, computed, Directive, effect, ElementRef, inject, Injectable, input, model, OnDestroy, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError, Query } from './api';
import { F, initials, money } from './format';

const OnPush = ChangeDetectionStrategy.OnPush;

/** Avisos breves. Se muestran en la capa superior para no quedar detrás de un diálogo. */
@Injectable({ providedIn: 'root' })
export class Toast {
  readonly items = signal<{ id: number; text: string; bad: boolean }[]>([]);
  private n = 0;
  show(text: string, bad = false) { const id = ++this.n; this.items.update((l) => [...l.slice(-2), { id, text, bad }]); setTimeout(() => this.items.update((l) => l.filter((x) => x.id !== id)), bad ? 6500 : 4000); }
  error(e: unknown) { this.show(e instanceof Error ? e.message : 'Algo salió mal. Vuelve a intentar.', true); }
}
@Component({
  selector: 'app-toasts', changeDetection: OnPush,
  template: `<div #box class="toasts" popover="manual" role="status" aria-live="polite">@for (t of toast.items(); track t.id) { <div [class.bad]="t.bad"><i class="ph" [class.ph-check-circle]="!t.bad" [class.ph-warning-circle]="t.bad"></i>{{ t.text }}</div> }</div>`,
})
export class Toasts {
  toast = inject(Toast);
  private box = viewChild.required<ElementRef<HTMLElement>>('box');
  constructor() {
    effect(() => {
      const n = this.toast.items().length, el = this.box().nativeElement;
      if (!el.showPopover) return;
      if (el.matches(':popover-open')) el.hidePopover();
      if (n) el.showPopover();
    });
  }
}

/** Ventana en escritorio y hoja inferior en el celular. Se crea con @if y avisa al cerrarse. */
@Component({
  selector: 'app-modal', changeDetection: OnPush,
  template: `<dialog #d [class.side]="side()" [class.wide]="wide()" [attr.aria-label]="title()" (cancel)="$event.preventDefault(); closed.emit()" (mousedown)="$event.target === d && closed.emit()">
    <div class="hd"><h2>{{ title() }}</h2><button type="button" class="ib" aria-label="Cerrar" (click)="closed.emit()"><i class="ph ph-x"></i></button></div>
    <div class="bd"><ng-content /></div><div class="ft"><ng-content select="[ft]" /></div></dialog>`,
})
export class Modal implements AfterViewInit, OnDestroy {
  title = input.required<string>();
  side = input(false, { transform: booleanAttribute });
  wide = input(false, { transform: booleanAttribute });
  closed = output<void>();
  private d = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  private from = document.activeElement as HTMLElement | null;
  ngAfterViewInit() { this.d().nativeElement.showModal(); }
  ngOnDestroy() { this.d().nativeElement.close(); this.from?.focus?.({ preventScroll: true }); }
}

@Component({ selector: 'app-badge', changeDetection: OnPush, template: `@if (v(); as b) { <span class="badge {{ b[1] }}">@if (b[2]) { <i class="ph ph-{{ b[2] }}"></i> }{{ b[0] }}</span> }` })
export class Badge {
  status = input<string>(); pay = input<string>(); custom = input<[string, string, string]>();
  v = computed(() => this.custom() ?? (this.status() ? F.STATUS[this.status()!] : this.pay() ? F.PAY[this.pay()!] : null));
}

const TINTS = ['#cfe0ff', '#ffd2c2', '#e2d5fa', '#cdeedd', '#ffe6a3', '#d3e8f3', '#f7d3e3'];
@Component({ selector: 'app-avatar', changeDetection: OnPush, template: `<span class="av {{ size() }}" [style.background]="tint()" aria-hidden="true">{{ text() }}</span>`, styles: ':host{display:inline-flex;flex:none}' })
export class Avatar {
  name = input.required<string>(); size = input('');
  text = computed(() => initials(this.name()));
  tint = computed(() => TINTS[[...this.name()].reduce((t, c) => t + c.charCodeAt(0), 0) % TINTS.length]);
}

@Component({ selector: 'app-logo', changeDetection: OnPush, imports: [RouterLink], template: `<a class="row" [routerLink]="to()" aria-label="Canchea, inicio"><img src="art/logo.svg" alt="" width="34" height="34"><b [class.w]="white()">Canchea</b></a>`, styles: `a{gap:11px;display:inline-flex} b{font:400 21px/1 var(--titulo);letter-spacing:-.01em} .w{color:#fff}` })
export class Logo { white = input(false, { transform: booleanAttribute }); to = input('/'); }

@Component({ selector: 'app-stars', changeDetection: OnPush, template: `<span class="rate star" [attr.aria-label]="value() + ' de 5 estrellas'">@for (n of [1,2,3,4,5]; track n) { <i [class]="(n <= value() ? 'ph-fill' : 'ph') + ' ph-star'"></i> }</span>`, styles: '.rate{gap:3px}' })
export class Stars { value = input.required<number>(); }

@Component({ selector: 'app-steps', changeDetection: OnPush, template: `<ol class="steps">@for (s of list(); track s; let i = $index) { <li [class.on]="i + 1 === at()" [class.ok]="i + 1 < at()" [attr.aria-current]="i + 1 === at() ? 'step' : null"><span class="n">@if (i + 1 < at()) { <i class="ph ph-check" style="font-size:15px"></i> } @else { {{ i + 1 }} }</span><b>{{ s }}</b></li> }</ol>` })
export class Steps { list = input.required<string[]>(); at = input.required<number>(); }

/** Carga y error de una consulta. Se usa mientras `q.value()` no existe. */
@Component({
  selector: 'app-wait', changeDetection: OnPush, imports: [RouterLink],
  template: `@if (q().error(); as e) {
    <div class="fail"><img src="art/pitch-pale.svg" alt="" width="440" height="200"><h2>{{ e.status === 404 ? 'No lo encontramos' : e.status === 403 ? 'No tienes acceso' : 'No pudimos cargar esta página' }}</h2>
    <p class="g">{{ e.offline ? 'Revisa tu conexión y vuelve a intentar. Si estabas pagando, mira primero en Mis reservas antes de pagar otra vez.' : e.message }}</p>
    @if (e.status !== 404 && e.status !== 403) { <button class="btn" (click)="q().reload()">Intentar de nuevo</button> }<a class="btn o" [routerLink]="back()[0]">{{ back()[1] }}</a></div>
  } @else { <div class="stack" role="status" aria-label="Cargando">@for (n of rows(); track n) { <div class="sk" [style.height.px]="n"></div> }</div> }`,
  styles: `:host{display:block} .fail{display:grid;gap:14px;justify-items:center;text-align:center;max-width:420px;margin:40px auto} .fail img{border-radius:16px} .btn{width:min(320px,100%)}`,
})
export class Wait { q = input.required<Query<any>>(); rows = input([110, 320]); back = input<[string, string]>(['/reservas', 'Ir a Mis reservas']); }

/** Campo con etiqueta, ayuda y error. */
@Component({ selector: 'app-field', changeDetection: OnPush, template: `<label class="field" [class.bad]="err()"><span>{{ label() }}</span><ng-content />@if (err()) { <span class="err" role="alert">{{ err() }}</span> } @else if (hint()) { <span class="hint">{{ hint() }}</span> }</label>`, styles: ':host{display:block;min-width:0}' })
export class Field { label = input.required<string>(); hint = input(''); err = input<string | null | undefined>(null); }

/** Formularios simples: guarda errores por campo y evita dobles envíos. */
export function action() {
  const busy = signal(false), error = signal<string | null>(null), fields = signal<Record<string, string>>({});
  return {
    busy: busy.asReadonly(), error, fields,
    async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
      if (busy()) return undefined;
      busy.set(true); error.set(null); fields.set({});
      try { return await fn(); } catch (e) {
        if (e instanceof ApiError && e.field) fields.set({ [e.field.split('.')[0]]: e.message });
        else error.set(e instanceof Error ? e.message : 'Algo salió mal. Vuelve a intentar.');
        return undefined;
      } finally { busy.set(false); }
    },
  };
}

/** Filas accesibles con teclado. */
@Directive({ selector: '[appRow]', host: { tabindex: '0', '(keydown.enter)': 'open.emit()', '(click)': 'click($event)' } })
export class Row { open = output<void>({ alias: 'appRow' }); click(e: Event) { if (!(e.target as HTMLElement).closest('a,button,input,.menu')) this.open.emit(); } }

/** Entrada de dinero en dólares: acepta coma o punto. */
@Component({
  selector: 'app-money', changeDetection: OnPush, template: `<span class="ico"><span class="pre g">$</span><input class="inp" inputmode="decimal" [value]="shown()" [attr.aria-label]="label()" [disabled]="disabled()" (input)="read($event)" (blur)="text.set(null)"></span>`, styles: ':host{display:block} .inp{padding-left:32px !important}',
})
export class Money {
  value = model<number | null>(null); label = input<string | null>(null); disabled = input(false);
  text = signal<string | null>(null);
  shown = computed(() => this.text() ?? (this.value() == null ? '' : money(this.value()).slice(1)));
  read(e: Event) { const t = (e.target as HTMLInputElement).value; this.text.set(t); const s = t.replace(/[^\d.,]/g, ''), c = /[.,]\d{0,2}$/.exec(s); const v = c ? Number(s.slice(0, c.index).replace(/[.,]/g, '') + '.' + s.slice(c.index + 1)) : Number(s.replace(/[.,]/g, '')); this.value.set(s ? v : null); }
}

@Component({ selector: 'app-pages', changeDetection: OnPush, template: `<div class="row sb wrap"><span class="s g">{{ from() }} a {{ to() }} de {{ total() }}</span>@if (total() > size()) { <span class="row g8"><button class="ib box" aria-label="Página anterior" [disabled]="page() === 1" (click)="page.set(page() - 1)"><i class="ph ph-caret-left"></i></button><button class="ib box" aria-label="Página siguiente" [disabled]="to() >= total()" (click)="page.set(page() + 1)"><i class="ph ph-caret-right"></i></button></span> }</div>`, styles: `:host{display:block;padding:12px 16px} button:disabled{opacity:.4}` })
export class Pages {
  page = model.required<number>(); total = input.required<number>(); size = input(10);
  from = computed(() => Math.min(this.total(), (this.page() - 1) * this.size() + 1)); to = computed(() => Math.min(this.total(), this.page() * this.size()));
}

@Component({ selector: 'app-qr', changeDetection: OnPush, template: `<img [src]="src()" alt="Código QR de la reserva" width="170" height="170">`, styles: ':host{display:grid;justify-content:center;min-height:170px}' })
export class Qr {
  text = input.required<string>(); src = signal('data:,');
  constructor() { effect(() => { const t = this.text(); void import('qrcode').then(async (m) => this.src.set(await (m.default ?? m).toDataURL(t, { margin: 0, width: 340, color: { dark: '#17223b', light: '#ffffff' } }))); }); }
}

export interface Pin { id: string; lat: number; lng: number; label?: string }
/** Mapa de OpenStreetMap con marcadores de precio, o un pin que se puede arrastrar. */
@Component({ selector: 'app-map', changeDetection: OnPush, template: `<div #el class="map" role="application" aria-label="Mapa"></div>`, styles: ':host{display:block;min-height:260px;isolation:isolate} .map{height:100%;min-height:inherit;border-radius:inherit}' })
export class MapView implements AfterViewInit, OnDestroy {
  pins = input<Pin[]>([]); /** Espacio tapado arriba y abajo por otros elementos. */ cover = input<[number, number]>([40, 40]); selected = model<string | null>(null); drag = input(false, { transform: booleanAttribute }); moved = output<{ lat: number; lng: number }>();
  private el = viewChild.required<ElementRef<HTMLElement>>('el');
  private map = signal<any>(null); private L: any; private layer: any; private seen = ''; private obs?: ResizeObserver;
  constructor() {
    effect(() => {
      const map = this.map(), pins = this.pins(), sel = this.selected();
      if (!map) return;
      const L = this.L;
      this.layer.clearLayers();
      for (const p of pins) {
        const price = p.label != null;
        const icon = L.divIcon({ className: price ? `pin${p.id === sel ? ' on' : ''}` : 'pin-one', html: price ? `<span></span>` : '<i class="ph-fill ph-map-pin"></i>', iconSize: price ? [54, 34] : [44, 44], iconAnchor: price ? [27, 17] : [22, 40] });
        const m = L.marker([p.lat, p.lng], { icon, draggable: this.drag(), alt: p.label ?? 'Ubicación', zIndexOffset: p.id === sel ? 1000 : 0 }).addTo(this.layer);
        if (price) m.getElement()?.querySelector('span')?.append(p.label!);
        m.on('click', () => this.selected.set(p.id));
        m.on('dragend', () => { const c = m.getLatLng(); this.moved.emit({ lat: c.lat, lng: c.lng }); });
      }
      const key = pins.map((p) => `${p.id}${p.lat}${p.lng}`).join();
      if (pins.length && key !== this.seen) { this.seen = key; this.fit(map, pins); }
    });
  }
  private fit(map: any, pins: Pin[]) { if (pins.length > 1) map.fitBounds(pins.map((p) => [p.lat, p.lng]), { paddingTopLeft: [40, this.cover()[0]], paddingBottomRight: [40, this.cover()[1]], maxZoom: 15 }); else if (pins.length) map.setView([pins[0].lat, pins[0].lng], 15); }
  async ngAfterViewInit() {
    const m = await import('leaflet'); this.L = (m as any).default ?? m;
    const el = this.el().nativeElement;
    if (!el.isConnected) return;
    const map = this.L.map(el, { zoomControl: true, attributionControl: true }).setView([-2.15, -79.9], 12);
    this.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    this.layer = this.L.layerGroup().addTo(map);
    // Si nació oculto (lista en el celular), se vuelve a encuadrar al mostrarse.
    let hidden = !el.offsetWidth;
    this.obs = new ResizeObserver(() => { map.invalidateSize(); if (hidden && el.offsetWidth) { hidden = false; this.fit(map, this.pins()); } }); this.obs.observe(el);
    this.map.set(map);
  }
  ngOnDestroy() { this.obs?.disconnect(); this.map()?.remove(); }
}

export const UI = [Modal, Badge, Avatar, Logo, Stars, Steps, Wait, Field, Row, Money, Pages, RouterLink] as const;
