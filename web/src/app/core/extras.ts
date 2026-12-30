/** Piezas de los paneles: menú de acciones, barras y selector de fotos. */
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Api } from './api';
import { Toast } from './ui';

const OnPush = ChangeDetectionStrategy.OnPush;

/** Menú «…». Se ubica con posición fija para que las tablas no lo recorten. */
@Component({
  selector: 'app-menu', changeDetection: OnPush,
  template: `<button #b type="button" class="ib" [attr.aria-label]="label()" aria-haspopup="menu" [attr.aria-expanded]="!!at()" (click)="toggle(b); $event.stopPropagation()"><i class="ph ph-dots-three"></i></button>@if (at(); as p) { <div role="menu" [style.top.px]="p.top" [style.right.px]="p.right" (click)="at.set(null)"><ng-content /></div> }`,
  styles: `:host{display:inline-block} div{position:fixed;z-index:60}`,
  host: { class: 'menu', '(document:click)': 'at.set(null)', '(document:keydown.escape)': 'at.set(null)', '(window:scroll)': 'at.set(null)', '(window:resize)': 'at.set(null)' },
})
export class Menu {
  label = input('Más acciones'); at = signal<{ top: number; right: number } | null>(null);
  toggle(b: HTMLElement) { if (this.at()) { this.at.set(null); return; } const r = b.getBoundingClientRect(); this.at.set({ top: r.bottom + 170 > innerHeight ? Math.max(8, r.top - 150) : r.bottom + 4, right: document.documentElement.clientWidth - r.right }); }
}

export interface Bar { name: string; value: number; label: string; hint?: string }
@Component({
  selector: 'app-vbars', changeDetection: OnPush,
  template: `<div class="v" role="img" [attr.aria-label]="alt()">@for (r of rows(); track r.name) { <div [title]="r.name + ': ' + (r.hint ?? r.label)"><b>{{ r.label }}</b><i [style.height.%]="r.value / max() * 78"></i></div> }</div><div class="x" aria-hidden="true">@for (r of rows(); track r.name) { <span>{{ r.name }}</span> }</div>`,
  styles: `.v,.x{display:flex;gap:8px} .v{height:220px;border-bottom:1.5px solid #b3beb8} .v>div{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:8px} .v b{font-size:14px;white-space:nowrap} .v i{display:block;width:min(52px,72%);min-height:2px;background:var(--cesped);border-radius:4px 4px 0 0} .v>div:hover i{background:var(--cesped-osc)} .x{padding-top:9px} .x span{flex:1;min-width:0;text-align:center;font-size:13.5px;color:var(--gris)}`,
})
export class VBars { rows = input.required<Bar[]>(); max = computed(() => Math.max(1, ...this.rows().map((r) => r.value))); alt = computed(() => this.rows().map((r) => `${r.name}: ${r.hint ?? r.label}`).join('. ')); }

@Component({
  selector: 'app-hbars', changeDetection: OnPush,
  template: `@for (r of rows(); track $index) { <div [title]="r.name + ': ' + (r.hint ?? r.label)"><span class="cut">{{ r.name }}</span><span class="t"><i [style.width.%]="r.value / top() * 100"></i></span><b>{{ r.label }}</b></div> } @empty { <p class="g">Aún no hay datos en este periodo.</p> }`,
  styles: `:host{display:grid;gap:14px} div{display:grid;grid-template-columns:minmax(76px,var(--w,104px)) 1fr auto;gap:12px;align-items:center} .t{display:block} i{display:block;height:13px;min-width:2px;background:var(--cesped);border-radius:0 4px 4px 0} b{min-width:34px;text-align:right}`,
})
export class HBars { rows = input.required<Bar[]>(); max = input<number>(); top = computed(() => this.max() ?? Math.max(1, ...this.rows().map((r) => r.value))); }

/** Sube fotos; las muy grandes se reducen en el navegador para no gastar datos del celular. */
@Component({
  selector: 'app-upload', changeDetection: OnPush,
  template: `<label class="btn o w" [class.busy]="busy()"><i class="ph ph-upload-simple"></i>{{ busy() ? 'Subiendo…' : text() }}<input type="file" accept="image/jpeg,image/png,image/webp" multiple [disabled]="busy()" (change)="pick($any($event.target))"></label>`,
  styles: `:host{display:block} label{position:relative;cursor:pointer} input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%} label:focus-within{outline:3px solid #0b7a4b55;outline-offset:2px} .busy{opacity:.6}`,
})
export class Upload {
  private api = inject(Api); private toast = inject(Toast); url = input.required<string>(); text = input('Subir fotos'); done = output<void>(); busy = signal(false);
  async pick(el: HTMLInputElement) {
    const files = [...(el.files ?? [])].slice(0, 10); el.value = ''; if (!files.length) return;
    this.busy.set(true);
    try { for (const f of files) { const d = new FormData(); d.append('file', await shrink(f), f.name); await this.api.post(this.url(), d); } this.toast.show(files.length > 1 ? 'Subimos tus fotos' : 'Subimos tu foto'); } catch (e) { this.toast.error(e); } finally { this.busy.set(false); this.done.emit(); }
  }
}
async function shrink(f: File): Promise<Blob> {
  if (f.size < 900_000) return f;
  try {
    const b = await createImageBitmap(f), k = Math.min(1, 1800 / Math.max(b.width, b.height)), c = document.createElement('canvas');
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
    return (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85))) ?? f;
  } catch { return f; }
}
