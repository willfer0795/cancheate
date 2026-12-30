import { ChangeDetectionStrategy, Component, inject, NgZone } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { Api, NATIVE } from './core/api';
import { startNative } from './core/native';
import { Avatar, Modal, Toast, Toasts } from './core/ui';

@Component({
  selector: 'app-root', changeDetection: ChangeDetectionStrategy.OnPush, imports: [RouterOutlet, Toasts, Modal, Avatar],
  template: `<router-outlet /><app-toasts />
    @if (api.expired(); as e) { <app-modal title="Vuelve a entrar" (closed)="other('/')">
      <p>Cerramos tu sesión por seguridad después de 30 días sin usarla, o porque cambió tu contraseña. Tus reservas siguen igual.</p>
      <div class="row"><app-avatar [name]="e.name" size="" /><div class="f1"><b>{{ e.name }}</b><p class="s g cut">{{ e.email }}</p></div></div>
      <ng-container ft><button class="btn o" (click)="other('/iniciar-sesion')">Usar otra cuenta</button><button class="btn" (click)="again(e.email)">Iniciar sesión</button></ng-container></app-modal> }`,
})
export class App {
  api = inject(Api);
  private router = inject(Router);
  constructor() {
    if (NATIVE) void startNative(this.router, this.api, inject(Toast), inject(NgZone));
  }
  other(url: string) { this.api.expired.set(null); void this.router.navigateByUrl(url); }
  again(correo: string) { this.api.expired.set(null); void this.router.navigate(['/iniciar-sesion'], { queryParams: { correo, volver: this.router.url } }); }
}
