/** Acceso: iniciar sesión, crear cuenta, verificar, recuperar, enlace compartido y primer uso de la app. */
import { booleanAttribute, ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, OnDestroy, OnInit, signal, viewChildren } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiError, query, store } from '../core/api';
import { CatalogStore, nextSaturday } from '../core/booking';
import { F } from '../core/format';
import { askPush, locate } from '../core/native';
import { action, Field, Logo, Toast, Wait } from '../core/ui';

const OnPush = ChangeDetectionStrategy.OnPush;
/** Solo se aceptan destinos internos: evita que un enlace lleve a otro sitio después de entrar. */
const safe = (v?: string) => (v && /^\/(?![\/\\])/.test(v) ? v : null);
const digits = (s: string) => `+593${s.replace(/\D/g, '').replace(/^(593|0)/, '')}`;

@Component({
  selector: 'app-access', changeDetection: OnPush, imports: [Logo],
  template: `<aside [style.background-image]="'url(art/' + art() + '.svg)'"><div class="in"><app-logo white [class.onlywide]="compact()" /><p class="t big">{{ title() }}</p>@if (text()) { <p class="tx">{{ text() }}</p> }</div></aside><main><div class="box"><ng-content /></div></main>`,
  styles: `:host{display:grid;grid-template-columns:1fr 1fr;min-height:100dvh} aside{background:var(--cesped) center/cover;display:flex;align-items:flex-end;color:#fff;position:sticky;top:0;height:100dvh;overflow:hidden} .in{padding:56px;display:grid;gap:18px;width:100%;background:linear-gradient(transparent,#04261ab8)} .big{font-size:46px;line-height:1.1;max-width:600px;text-wrap:balance} .tx{font-size:19px} main{display:grid;place-items:center;padding:48px 24px} .box{width:min(420px,100%);display:grid;gap:20px}
    @media(max-width:900px){:host{display:block} aside{position:static;height:calc(190px + var(--arriba));background-position:center 62%} .in{padding:20px 16px;gap:10px} .big{font-size:27px} .tx,.onlywide{display:none} main{padding:28px 16px 48px;place-items:start stretch} .box{width:100%}}`,
})
export class AccessLayout { art = input('pitch-tall'); title = input.required<string>(); text = input(''); compact = input(false, { transform: booleanAttribute }); }

@Component({ selector: 'app-password', changeDetection: OnPush, imports: [FormsModule], template: `<span class="ico">@if (lock()) { <i class="ph ph-lock"></i> }<input class="inp" [class.pl]="!lock()" [type]="show() ? 'text' : 'password'" [autocomplete]="auto()" [ngModel]="value()" (ngModelChange)="set($event)" required [attr.aria-label]="label()"><button type="button" class="ib end" [attr.aria-label]="show() ? 'Ocultar contraseña' : 'Mostrar contraseña'" (click)="show.set(!show())"><i [class]="'ph ph-' + (show() ? 'eye-slash' : 'eye')"></i></button></span>`, styles: ':host{display:block} .inp{padding-right:52px} .pl{padding-left:14px !important}' })
export class Password { value = input(''); lock = input(false, { transform: booleanAttribute }); auto = input('current-password'); label = input('Contraseña'); show = signal(false); private el = inject(ElementRef<HTMLElement>); set(v: string) { this.el.nativeElement.dispatchEvent(new CustomEvent('valor', { detail: v })); } }

@Component({
  selector: 'app-login-form', changeDetection: OnPush, imports: [FormsModule, Field, Password, RouterLink],
  template: `<form class="stack" (ngSubmit)="go()">
    <app-field label="Correo"><span class="ico"><i class="ph ph-envelope-simple"></i><input name="email" type="email" autocomplete="email" [(ngModel)]="email" required></span></app-field>
    <app-field label="Contraseña"><app-password lock [value]="password()" (valor)="password.set($any($event).detail)" /></app-field>
    <a class="link s r" routerLink="/recuperar">Olvidé mi contraseña</a>
    @if (act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }
    <button class="btn w" [disabled]="act.busy()">{{ act.busy() ? 'Entrando…' : 'Iniciar sesión' }}</button></form>`,
})
export class LoginForm implements OnInit {
  api = inject(Api); router = inject(Router); act = action();
  correo = input<string>(); volver = input<string>(); email = signal(''); password = signal('');
  ngOnInit() { this.email.set(this.correo() ?? ''); }
  async go() {
    await this.act.run(async () => {
      try {
        await this.api.accept(await this.api.post('/auth/login', { email: this.email(), password: this.password() }));
        await this.router.navigateByUrl(safe(this.volver()) ?? this.api.home());
      } catch (e) {
        if (e instanceof ApiError && e.code === 'EMAIL_UNVERIFIED') await this.router.navigate(['/verificar'], { queryParams: { correo: this.email(), volver: this.volver() } });
        else throw e;
      }
    });
  }
}

@Component({
  selector: 'app-login', changeDetection: OnPush, imports: [AccessLayout, LoginForm, RouterLink],
  template: `<app-access title="La cancha te espera" text="Encuentra una cancha libre cerca de ti y resérvala en un minuto.">
    <div class="stack s8"><h1>Inicia sesión</h1><p class="g s">Usa la misma cuenta en la web y en la app.</p></div>
    <div class="stack s8"><button class="btn o w" (click)="soon('Google')"><i class="ph ph-google-logo"></i>Continuar con Google</button><button class="btn o w" (click)="soon('Apple')"><i class="ph ph-apple-logo"></i>Continuar con Apple</button></div>
    <p class="or s g">o con tu correo</p>
    <app-login-form [correo]="correo()" [volver]="volver()" />
    <p class="c">¿Aún no tienes cuenta? <a class="link" routerLink="/crear-cuenta" [queryParams]="{ volver: volver() }">Crear cuenta</a></p></app-access>`,
  styles: `.or{display:flex;gap:16px;align-items:center;white-space:nowrap} .or::before,.or::after{content:'';flex:1;height:1px;background:var(--linea)}`,
})
export class Login { volver = input<string>(); correo = input<string>(); toast = inject(Toast); soon(n: string) { this.toast.show(`El acceso con ${n} aún no está configurado. Entra con tu correo.`); } }

@Component({
  selector: 'app-register', changeDetection: OnPush, imports: [AccessLayout, FormsModule, Field, Password, RouterLink],
  template: `<app-access art="tall-dusk" title="Arma el partido, nosotros guardamos la hora" compact>
    <div class="stack s8"><h1>Crea tu cuenta</h1><p class="g s">Cuéntanos cómo vas a usar Canchea.</p></div>
    <div class="two" role="radiogroup" aria-label="Cómo vas a usar Canchea">
      <button type="button" class="opt use" role="radio" [attr.aria-checked]="use() === 'play'" (click)="use.set('play')"><i class="ph ph-soccer-ball"></i><b>Quiero jugar</b><span class="s g">Buscar y reservar canchas</span></button>
      <button type="button" class="opt use" role="radio" [attr.aria-checked]="use() === 'own'" (click)="use.set('own')"><i class="ph ph-storefront"></i><b>Tengo canchas</b><span class="s g">Administrar mi complejo</span></button></div>
    <form class="stack" (ngSubmit)="go()">
      <app-field label="Nombre y apellido" [err]="act.fields()['name']"><input name="name" autocomplete="name" [(ngModel)]="f.name" required></app-field>
      <app-field label="Correo" [err]="act.fields()['email']"><input name="email" type="email" autocomplete="email" [(ngModel)]="f.email" required></app-field>
      <app-field label="Celular" hint="Te avisaremos aquí si cambia tu reserva." [err]="act.fields()['phone']"><span class="ico"><span class="pre lg">+593</span><input name="phone" type="tel" autocomplete="tel-national" placeholder="98 555 0142" [(ngModel)]="f.phone" required></span></app-field>
      <app-field label="Contraseña" hint="Mínimo 8 caracteres, con un número." [err]="act.fields()['password']"><app-password auto="new-password" [value]="f.password" (valor)="f.password = $any($event).detail" /></app-field>
      <label class="chk"><input type="checkbox" name="terms" [(ngModel)]="f.terms"><span>Acepto los <a class="link" routerLink="/terminos" target="_blank">términos</a> y la <a class="link" routerLink="/privacidad" target="_blank">política de privacidad</a></span></label>
      @if (act.fields()['terms'] || act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }
      <button class="btn w" [disabled]="act.busy()">{{ act.busy() ? 'Creando…' : 'Crear cuenta' }}</button></form>
    <p class="c">¿Ya tienes cuenta? <a class="link" routerLink="/iniciar-sesion" [queryParams]="{ volver: volver() }">Iniciar sesión</a></p></app-access>`,
  styles: '.use{display:grid;gap:8px;align-content:start;justify-items:start} .use i{font-size:24px} .use[aria-checked=true] i{color:var(--cesped)}',
})
export class Register implements OnInit {
  api = inject(Api); router = inject(Router); act = action(); volver = input<string>(); correo = input<string>(); tipo = input<string>();
  use = signal<'play' | 'own'>('play'); f = { name: '', email: '', phone: '', password: '', terms: false };
  ngOnInit() { this.f.email = this.correo() ?? ''; if (this.tipo() === 'complejo') this.use.set('own'); }
  go() {
    return this.act.run(async () => {
      const { email } = await this.api.post('/auth/register', { ...this.f, phone: digits(this.f.phone) });
      await this.router.navigate(['/verificar'], { queryParams: { correo: email, volver: this.volver() ?? (this.use() === 'own' ? '/registrar-complejo' : undefined) } });
    });
  }
}

@Component({
  selector: 'app-verify', changeDetection: OnPush, imports: [AccessLayout, RouterLink],
  template: `<app-access title="Un paso más y a la cancha" compact><span class="sq"><i class="ph ph-envelope-simple"></i></span>
    <div class="stack s8"><h1>Revisa tu correo</h1><p class="g">Enviamos un código de 6 dígitos a<br><b style="color:var(--noche)">{{ correo() }}</b></p></div>
    <div class="code" (paste)="paste($event)">@for (n of idx; track n) { <input #d class="inp" inputmode="numeric" [attr.autocomplete]="n === 0 ? 'one-time-code' : 'off'" [attr.aria-label]="'Dígito ' + (n + 1)" [value]="code()[n]" (input)="type(n, $event)" (keydown)="key(n, $event)"> }</div>
    @if (act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }
    <button class="btn w" [disabled]="act.busy() || full().length < 6" (click)="go()">{{ act.busy() ? 'Verificando…' : 'Verificar' }}</button>
    @if (left() > 0) { <p class="c s g">Puedes pedir otro código en 0:{{ left().toString().padStart(2, '0') }}</p> } @else { <button class="link c" (click)="resend()">Enviar otro código</button> }
    <a class="link c s" routerLink="/crear-cuenta">Usar otro correo</a></app-access>`,
  styles: '.sq{display:grid;place-items:center;width:64px;height:64px;border-radius:16px;background:var(--amar-c)} .sq i{font-size:28px} .code{display:grid;grid-template-columns:repeat(6,1fr);gap:8px} .code .inp{height:60px;text-align:center;font-size:24px;font-weight:700;padding:0}',
})
export class Verify implements OnInit, OnDestroy {
  api = inject(Api); router = inject(Router); toast = inject(Toast); act = action(); correo = input<string>(''); volver = input<string>();
  idx = [0, 1, 2, 3, 4, 5]; code = signal<string[]>(Array(6).fill('')); full = computed(() => this.code().join('')); left = signal(45);
  private boxes = viewChildren<ElementRef<HTMLInputElement>>('d'); private t: any;
  ngOnInit() { this.tick(); }
  ngOnDestroy() { clearInterval(this.t); }
  private tick() { clearInterval(this.t); this.left.set(45); this.t = setInterval(() => { this.left.update((n) => n - 1); if (this.left() <= 0) clearInterval(this.t); }, 1000); }
  private fill(s: string, from = 0) { const c = [...this.code()]; [...s].slice(0, 6 - from).forEach((x, i) => (c[from + i] = x)); this.code.set(c); this.boxes()[Math.min(5, from + s.length)]?.nativeElement.focus(); if (c.join('').length === 6) void this.go(); }
  type(n: number, e: Event) { const el = e.target as HTMLInputElement, v = el.value.replace(/\D/g, ''); if (!v) { el.value = ''; this.code.update((c) => c.map((x, i) => (i === n ? '' : x))); return; } const s = v.length > 1 && this.code()[n] && v.length === 2 ? v.replace(this.code()[n], '') || v[1] : v; el.value = s[0]; this.fill(s, n); }
  key(n: number, e: KeyboardEvent) { if (e.key === 'Backspace' && !this.code()[n] && n) { this.code.update((c) => c.map((x, i) => (i === n - 1 ? '' : x))); this.boxes()[n - 1].nativeElement.focus(); e.preventDefault(); } }
  paste(e: ClipboardEvent) { const s = e.clipboardData?.getData('text').replace(/\D/g, '') ?? ''; if (s) { e.preventDefault(); this.fill(s.slice(0, 6)); } }
  go() { return this.act.run(async () => { await this.api.accept(await this.api.post('/auth/verify', { email: this.correo(), code: this.full() })); await this.router.navigateByUrl(safe(this.volver()) ?? this.api.home()); }); }
  async resend() { try { await this.api.post('/auth/resend', { email: this.correo() }); this.toast.show('Enviamos otro código a tu correo'); this.tick(); } catch (e) { this.toast.error(e); } }
}

@Component({
  selector: 'app-forgot', changeDetection: OnPush, imports: [AccessLayout, FormsModule, Field, RouterLink],
  template: `<app-access title="Volvemos a dejarte entrar" compact>
    @if (sent()) { <div class="stack s8" role="status"><h1>Revisa tu correo</h1><p class="g">Si <b>{{ email() }}</b> tiene una cuenta, le enviamos un enlace para crear una contraseña nueva. Vence en 1 hora.</p></div><button class="btn o w" (click)="sent.set(false)">Escribir otro correo</button> }
    @else { <div class="stack s8"><h1>Recupera tu contraseña</h1><p class="g">Escribe el correo de tu cuenta y te enviaremos un enlace para crear una nueva.</p></div>
      <form class="stack" (ngSubmit)="go()"><app-field label="Correo" [err]="act.fields()['email']"><span class="ico"><i class="ph ph-envelope-simple"></i><input name="email" type="email" autocomplete="email" [(ngModel)]="email" required></span></app-field>
      @if (act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }<button class="btn w" [disabled]="act.busy()">Enviar enlace</button></form> }
    <a class="link c" routerLink="/iniciar-sesion">Volver a iniciar sesión</a></app-access>`,
})
export class Forgot { api = inject(Api); act = action(); email = signal(''); sent = signal(false); go() { return this.act.run(async () => { await this.api.post('/auth/forgot', { email: this.email() }); this.sent.set(true); }); } }

@Component({
  selector: 'app-reset', changeDetection: OnPush, imports: [AccessLayout, Field, Password],
  template: `<app-access title="Volvemos a dejarte entrar" compact><div class="stack s8"><h1>Crea una contraseña nueva</h1><p class="g">Al guardarla cerraremos tu sesión en los demás dispositivos.</p></div>
    <form class="stack" (submit)="go($event)"><app-field label="Contraseña nueva"><app-password auto="new-password" [value]="a()" (valor)="a.set($any($event).detail)" /></app-field>
      <ul class="stack s8 s g">@for (r of rules(); track r[0]) { <li class="row g8"><i [class]="'ph ph-' + (r[1] ? 'check-circle' : 'circle')" [style.color]="r[1] ? 'var(--cesped)' : ''"></i>{{ r[0] }}</li> }</ul>
      <app-field label="Repite la contraseña" [err]="b() && a() !== b() ? 'Las contraseñas no coinciden.' : ''"><app-password auto="new-password" label="Repite la contraseña" [value]="b()" (valor)="b.set($any($event).detail)" /></app-field>
      @if (act.error(); as e) { <p class="note bad" role="alert"><i class="ph ph-warning-circle"></i>{{ e }}</p> }
      <button class="btn w" [disabled]="act.busy() || !ok()">Guardar contraseña</button></form></app-access>`,
})
export class Reset {
  api = inject(Api); router = inject(Router); toast = inject(Toast); act = action(); token = input(''); a = signal(''); b = signal('');
  rules = computed<[string, boolean][]>(() => [['Al menos 8 caracteres', this.a().length >= 8], ['Incluye un número', /\d/.test(this.a())], ['Incluye una mayúscula (recomendado)', /[A-ZÁÉÍÓÚÑ]/.test(this.a())]]);
  ok = computed(() => this.rules()[0][1] && this.rules()[1][1] && this.a() === this.b());
  go(e: Event) { e.preventDefault(); return this.act.run(async () => { await this.api.post('/auth/reset', { token: this.token(), password: this.a() }); this.toast.show('Guardamos tu contraseña. Ya puedes entrar.'); await this.router.navigateByUrl('/iniciar-sesion'); }); }
}

@Component({
  selector: 'app-shared', changeDetection: OnPush, imports: [LoginForm, RouterLink, Wait],
  template: `<main><a class="ib" routerLink="/" aria-label="Cerrar"><i class="ph ph-x"></i></a>
    @if (q.value(); as b) { <div class="prev row g16"><img [src]="F.img(b.image)" alt="" width="76" height="76"><div><p class="s g">Te compartieron una reserva</p><b>{{ F.shortDate(b.date) }}, {{ F.hm(b.start) }}</b><p class="s g">{{ b.facility }}</p></div></div>
      @if (api.user()) { <h1>¿Te sumas al partido?</h1><p class="g">La verás en Mis reservas con la hora, la cancha y cómo llegar.</p><button class="btn w" (click)="join()">Ver la reserva</button> }
      @else { <div class="stack s8"><h1>Inicia sesión para verla</h1><p class="g">Al entrar te llevamos directo a esta reserva.</p></div><app-login-form [volver]="'/r/' + token()" /><p class="c">¿No tienes cuenta? <a class="link" routerLink="/crear-cuenta" [queryParams]="{ volver: '/r/' + token() }">Crear cuenta</a></p> }
    } @else { <app-wait [q]="q" [rows]="[108, 260]" [back]="['/', 'Ir al inicio']" /> }</main>`,
  styles: 'main{width:min(460px,100% - 32px);margin:0 auto;padding:calc(24px + var(--arriba)) 0 48px;display:grid;gap:22px} .prev{background:#f0f5f2;border-radius:16px;padding:16px} .prev img{border-radius:12px;object-fit:cover;aspect-ratio:1}',
})
export class Shared {
  F = F; api = inject(Api); router = inject(Router); toast = inject(Toast); token = input.required<string>();
  q = query(() => `/shared/${encodeURIComponent(this.token())}`);
  async join() { try { const { id } = await this.api.post(`/shared/${encodeURIComponent(this.token())}/join`); await this.router.navigate(['/reservas', id]); } catch (e) { this.toast.error(e); } }
}

@Component({
  selector: 'app-welcome', changeDetection: OnPush,
  template: `<main><div class="in"><h1>Encuentra cancha y juega hoy</h1><p>Compara precios, elige la hora y paga el anticipo desde tu celular.</p><button class="btn y w" (click)="go('/crear-cuenta?volver=/permisos')">Crear cuenta</button><button class="btn ghost w" (click)="go('/iniciar-sesion?volver=/permisos')">Ya tengo cuenta</button><button class="btn nb w" (click)="go('/permisos')">Mirar canchas sin cuenta</button></div></main>`,
  styles: `main{min-height:100dvh;background:#0a4a37 url(/art/tall-dusk.svg) center/cover;display:flex;align-items:flex-end;color:#fff} .in{width:100%;padding:120px 20px calc(24px + var(--abajo));display:grid;gap:10px;background:linear-gradient(transparent,#042419e0 45%)} h1{font-size:36px} p{margin-bottom:14px} .nb{background:none} @media(min-width:700px){.in{max-width:520px;margin:auto}}`,
})
export class Welcome { router = inject(Router); go(u: string) { store.set('canchea_intro', '1'); void this.router.navigateByUrl(u); } }

@Component({
  selector: 'app-permissions', changeDetection: OnPush,
  template: `<main>@if (step() === 1) { <span class="sq"><i class="ph ph-bell"></i></span><h1>Te avisamos si algo cambia</h1><p class="g">Activa las notificaciones para no perderte nada de tus partidos.</p>
      <ul class="lines">@for (r of push; track r[1]) { <li class="row g16"><i [class]="'ph ph-' + r[0]"></i><div><b>{{ r[1] }}</b><p class="s g">{{ r[2] }}</p></div></li> }</ul><div class="ft"><button class="btn w" (click)="yes()">Activar notificaciones</button><button class="btn nb w" (click)="step.set(2)">Ahora no</button></div> }
    @else { <span class="sq"><i class="ph ph-map-pin"></i></span><h1>Canchas cerca de ti</h1><p class="g">Usamos tu ubicación solo mientras buscas, para ordenar las canchas por distancia.</p>
      <ul class="lines">@for (r of geo; track r[1]) { <li class="row g16"><i [class]="'ph ph-' + r[0]"></i><div><b>{{ r[1] }}</b><p class="s g">{{ r[2] }}</p></div></li> }</ul><div class="ft"><button class="btn w" (click)="near()">Usar mi ubicación</button><button class="btn nb w" (click)="end()">Elegir mi sector</button></div> }</main>`,
  styles: `main{min-height:100dvh;width:min(480px,100%);margin:auto;padding:calc(56px + var(--arriba)) 20px calc(24px + var(--abajo));display:flex;flex-direction:column;gap:16px} .sq{display:grid;place-items:center;width:84px;height:84px;border-radius:22px;background:var(--peto)} .sq i{font-size:40px} .lines{margin-top:16px} .lines i{color:var(--cesped);font-size:24px} .ft{margin-top:auto;display:grid;gap:8px} .nb{background:none;color:var(--cesped)} .nb:hover{background:var(--niebla) !important}`,
})
export class Permissions {
  router = inject(Router); cat = inject(CatalogStore); toast = inject(Toast); step = signal(1);
  push = [['check-circle', 'Reserva confirmada', 'Apenas el complejo la acepta'], ['clock', 'Recordatorio', '3 horas antes de jugar'], ['warning', 'Cambios y cancelaciones', 'Al instante']];
  geo = [['navigation-arrow', 'Distancia real', 'Sabes cuánto te toma llegar'], ['map-trifold', 'Mapa centrado en ti', 'Sin escribir tu dirección']];
  async yes() { await askPush().catch(() => false); this.step.set(2); }
  async near() { try { const s = this.cat.nearest(await locate()); if (!s) throw 0; await this.router.navigate(['/buscar'], { queryParams: { ciudad: s.city, sector: s.name, fecha: nextSaturday(), deporte: 'futbol' } }); } catch { this.toast.show('No pudimos leer tu ubicación. Elige tu sector.'); this.end(); } }
  end() { void this.router.navigateByUrl('/'); }
}
