import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes, UrlTree } from '@angular/router';
import { Api, Panel } from './core/api';

const logged: CanActivateFn = (_r, s) => (inject(Api).user() ? true : inject(Router).createUrlTree(['/iniciar-sesion'], { queryParams: { volver: s.url } }));
const guest: CanActivateFn = () => { const a = inject(Api); return a.user() ? inject(Router).parseUrl(a.home()) : true; };
const staff: CanActivateFn = (r, s) => { const a = inject(Api), u = a.user(); return !u ? logged(r, s) : u.role !== 'CUSTOMER' ? true : inject(Router).parseUrl(a.home()); };
const panel: CanActivateFn = async (r, s): Promise<boolean | UrlTree> => {
  const api = inject(Api), p = inject(Panel), router = inject(Router);
  if (!api.user()) return logged(r, s) as UrlTree;
  try {
    const c = await p.load();
    if (!c) return router.parseUrl(api.user()!.role === 'CUSTOMER' ? '/registrar-complejo' : '/admin');
    if (c.onboardingStep <= 5 && c.role === 'OWNER') return router.parseUrl('/registrar-complejo');
    // Solo al llegar a la portada del panel: un enlace directo a una reserva abre esa reserva.
    if (/^\/panel\/?(\?|$)/.test(s.url) && p.mustChoose()) return router.parseUrl('/elegir-instalacion');
  } catch { /* la pantalla muestra el error y permite reintentar */ }
  return true;
};
/** Con una sola instalación, o como soporte, no hay nada que elegir. */
const several: CanActivateFn = async (r, s) => {
  const p = inject(Panel), router = inject(Router), ok = (await panel(r, s)) as boolean | UrlTree, o = p.org();
  return ok === true && o && (o.support || o.facilities.length < 2) ? router.parseUrl('/panel') : ok;
};
const can = (perm: string): CanActivateFn => () => (inject(Panel).can(perm) ? true : inject(Router).parseUrl('/panel'));
const T = (t: string) => `${t} | Canchea`;
const a = () => import('./pages/access');
const p = () => import('./pages/player');
const b = () => import('./pages/booking');
const d = () => import('./panel/day');
const s = () => import('./panel/setup');
const n = () => import('./panel/business');
const m = () => import('./admin/admin');

export const routes: Routes = [
  { path: 'iniciar-sesion', title: T('Inicia sesión'), canActivate: [guest], loadComponent: () => a().then((x) => x.Login) },
  { path: 'crear-cuenta', title: T('Crea tu cuenta'), canActivate: [guest], loadComponent: () => a().then((x) => x.Register) },
  { path: 'verificar', title: T('Verifica tu correo'), canActivate: [guest], loadComponent: () => a().then((x) => x.Verify) },
  { path: 'recuperar', title: T('Recupera tu contraseña'), canActivate: [guest], loadComponent: () => a().then((x) => x.Forgot) },
  { path: 'nueva-contrasena', title: T('Contraseña nueva'), loadComponent: () => a().then((x) => x.Reset) },
  { path: 'bienvenida', title: T('Bienvenida'), loadComponent: () => a().then((x) => x.Welcome) },
  { path: 'permisos', title: T('Permisos'), loadComponent: () => a().then((x) => x.Permissions) },
  { path: 'r/:token', title: T('Te compartieron una reserva'), loadComponent: () => a().then((x) => x.Shared) },
  { path: 'registrar-complejo', title: T('Registra tu complejo'), canActivate: [logged], loadComponent: () => import('./pages/onboarding').then((x) => x.Onboarding) },
  { path: 'elegir-instalacion', title: T('Elige una instalación'), canActivate: [several], loadComponent: () => import('./panel/choose').then((x) => x.Choose) },
  {
    path: 'panel', canActivate: [panel], loadComponent: () => import('./panel/shell').then((x) => x.PanelShell),
    children: [
      { path: '', title: T('Inicio'), loadComponent: () => d().then((x) => x.Dashboard) },
      { path: 'calendario', title: T('Calendario'), loadComponent: () => d().then((x) => x.CalendarPage) },
      { path: 'reservas', title: T('Reservas'), loadComponent: () => d().then((x) => x.BookingsPage) },
      { path: 'reservas/:id', title: T('Reserva'), loadComponent: () => d().then((x) => x.BookingPage) },
      { path: 'clientes', title: T('Clientes'), loadComponent: () => d().then((x) => x.CustomersPage) },
      { path: 'clientes/:id', title: T('Cliente'), loadComponent: () => d().then((x) => x.CustomerPage) },
      { path: 'pagos', title: T('Pagos'), loadComponent: () => d().then((x) => x.PaymentsPage) },
      { path: 'mas', title: T('Más'), loadComponent: () => import('./panel/shell').then((x) => x.PanelMore) },
      { path: 'instalaciones', title: T('Instalaciones'), canActivate: [can('schedule.manage')], loadComponent: () => s().then((x) => x.FacilitiesPage) },
      { path: 'instalaciones/:id', title: T('Instalación'), canActivate: [can('schedule.manage')], loadComponent: () => s().then((x) => x.FacilityPage) },
      { path: 'canchas', title: T('Canchas'), canActivate: [can('schedule.manage')], loadComponent: () => s().then((x) => x.SpacesPage) },
      { path: 'horarios', title: T('Horarios y bloqueos'), canActivate: [can('schedule.manage')], loadComponent: () => s().then((x) => x.SchedulePage) },
      { path: 'tarifas', title: T('Tarifas'), canActivate: [can('schedule.manage')], loadComponent: () => s().then((x) => x.PricesPage) },
      { path: 'reportes', title: T('Reportes'), canActivate: [can('reports.view')], loadComponent: () => n().then((x) => x.ReportsPage) },
      { path: 'liquidaciones', title: T('Liquidaciones'), canActivate: [can('billing.manage')], loadComponent: () => n().then((x) => x.PayoutsPage) },
      { path: 'equipo', title: T('Equipo'), canActivate: [can('team.manage')], loadComponent: () => n().then((x) => x.TeamPage) },
      { path: 'suscripcion', title: T('Suscripción'), canActivate: [can('billing.manage')], loadComponent: () => n().then((x) => x.SubscriptionPage) },
      { path: 'configuracion', title: T('Configuración'), canActivate: [can('team.manage')], loadComponent: () => n().then((x) => x.SettingsPage) },
    ],
  },
  {
    path: 'admin', canActivate: [staff], loadComponent: () => m().then((x) => x.AdminShell),
    children: [
      { path: '', title: T('Resumen'), loadComponent: () => m().then((x) => x.Overview) },
      { path: 'indicadores', title: T('Indicadores'), loadComponent: () => m().then((x) => x.Kpis) },
      { path: 'organizaciones', title: T('Organizaciones'), loadComponent: () => m().then((x) => x.Orgs) },
      { path: 'organizaciones/:id', title: T('Organización'), loadComponent: () => m().then((x) => x.OrgPage) },
      { path: 'deportes', title: T('Deportes y espacios'), loadComponent: () => m().then((x) => x.Sports) },
      { path: 'usuarios', title: T('Usuarios'), loadComponent: () => m().then((x) => x.Users) },
      { path: 'comisiones', title: T('Comisiones'), loadComponent: () => m().then((x) => x.Commissions) },
      { path: 'liquidaciones', title: T('Liquidaciones'), loadComponent: () => m().then((x) => x.Payouts) },
      { path: 'planes', title: T('Planes'), loadComponent: () => m().then((x) => x.Plans) },
      { path: 'auditoria', title: T('Auditoría'), loadComponent: () => m().then((x) => x.AuditPage) },
      { path: 'consultas', title: T('Consultas'), loadComponent: () => m().then((x) => x.Tickets) },
      { path: 'configuracion', title: T('Configuración'), loadComponent: () => m().then((x) => x.PlatformSettings) },
      { path: 'mas', title: T('Más'), loadComponent: () => m().then((x) => x.AdminMore) },
    ],
  },
  {
    path: '', loadComponent: () => p().then((x) => x.PlayerShell),
    children: [
      { path: '', pathMatch: 'full', title: 'Canchea, encuentra cancha y juega hoy', loadComponent: () => p().then((x) => x.Home) },
      { path: 'buscar', title: T('Buscar canchas'), loadComponent: () => p().then((x) => x.SearchPage) },
      { path: 'canchas/:slug', title: T('Complejo'), loadComponent: () => p().then((x) => x.FacilityDetail) },
      { path: 'canchas/:slug/horario', title: T('Elige canchas y horario'), loadComponent: () => b().then((x) => x.SchedulePicker) },
      { path: 'reservar/:id', title: T('Confirma y paga'), canActivate: [logged], canDeactivate: [(c: any) => c.leave()], loadComponent: () => b().then((x) => x.Checkout) },
      { path: 'reservas', title: T('Mis reservas'), canActivate: [logged], loadComponent: () => b().then((x) => x.MyBookings) },
      { path: 'reservas/:id', title: T('Detalle de reserva'), canActivate: [logged], loadComponent: () => b().then((x) => x.BookingDetail) },
      { path: 'reservas/:id/lista', title: T('La cancha es tuya'), canActivate: [logged], loadComponent: () => b().then((x) => x.Success) },
      { path: 'avisos', title: T('Notificaciones'), canActivate: [logged], loadComponent: () => p().then((x) => x.Notices) },
      { path: 'cuenta', title: T('Mi cuenta'), canActivate: [logged], loadComponent: () => p().then((x) => x.Account) },
      { path: 'ayuda', title: T('Ayuda'), loadComponent: () => p().then((x) => x.Help) },
      { path: 'terminos', title: T('Términos'), data: { doc: 'terminos' }, loadComponent: () => p().then((x) => x.Legal) },
      { path: 'privacidad', title: T('Privacidad'), data: { doc: 'privacidad' }, loadComponent: () => p().then((x) => x.Legal) },
      { path: '**', title: T('Página no encontrada'), loadComponent: () => p().then((x) => x.NotFound) },
    ],
  },
];
