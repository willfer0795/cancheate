/** Cliente de la API, sesión y consultas con estado. */
import { computed, DestroyRef, effect, inject, Injectable, Signal, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { API_URL } from './config';

export const NATIVE = Capacitor.isNativePlatform();

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly field?: string, readonly code?: string, readonly body?: any) { super(message); }
  get offline() { return this.status === 0; }
}
export interface OrgLink { id: string; name: string; role: 'OWNER' | 'MANAGER' | 'STAFF'; onboarded: boolean }
export interface User {
  id: string; name: string; email: string; phone: string | null; sector: string | null; role: 'CUSTOMER' | 'SUPPORT' | 'SUPER_ADMIN'; createdAt: string;
  notifyChanges: boolean; notifyReminder: boolean; notifyLastMinute: boolean; orgs: OrgLink[]; support: { id: string; name: string } | null;
}
type Params = Record<string, string | number | boolean | null | undefined>;
const RT = 'canchea_rt';

/** localStorage puede no existir (modo privado); nada de lo guardado es imprescindible. */
export const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* sin espacio */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* nada */ } },
};

@Injectable({ providedIn: 'root' })
export class Api {
  private router = inject(Router);
  private token: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  readonly user = signal<User | null>(null);
  /** Se llena cuando la sesión vence con la app abierta: muestra «Vuelve a entrar». */
  readonly expired = signal<{ name: string; email: string } | null>(null);
  readonly online = signal(navigator.onLine);
  readonly unread = signal(0);
  deviceToken: string | null = null;
  private visitor = store.get('canchea_v') ?? crypto.randomUUID();

  constructor() {
    store.set('canchea_v', this.visitor);
    addEventListener('online', () => this.online.set(true));
    addEventListener('offline', () => this.online.set(false));
  }

  /** Recupera la sesión guardada al abrir la app. */
  async start() {
    if (store.get('canchea_s') !== '1') return;
    await this.refresh();
  }

  get = <T = any>(path: string, params?: Params) => this.call<T>('GET', path, undefined, params);
  post = <T = any>(path: string, body: unknown = {}) => this.call<T>('POST', path, body);
  put = <T = any>(path: string, body: unknown = {}) => this.call<T>('PUT', path, body);
  patch = <T = any>(path: string, body: unknown = {}) => this.call<T>('PATCH', path, body);
  del = <T = any>(path: string, body?: unknown) => this.call<T>('DELETE', path, body);

  private async send(method: string, path: string, body?: unknown, params?: Params) {
    const q = Object.entries(params ?? {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    const form = body instanceof FormData;
    try {
      const r = await fetch(`${API_URL}/api${path}${q ? `?${q}` : ''}`, {
        method, credentials: 'include', body: body === undefined ? undefined : form ? body : JSON.stringify(body),
        headers: { ...(form || body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), 'X-Visitor': this.visitor, ...(NATIVE ? { 'X-Client': 'app' } : {}) },
      });
      this.online.set(true);
      return r;
    } catch {
      this.online.set(false);
      throw new ApiError('No hay conexión. Revisa tu internet y vuelve a intentar.', 0);
    }
  }
  private async call<T>(method: string, path: string, body?: unknown, params?: Params): Promise<T> {
    let r = await this.send(method, path, body, params);
    if (r.status === 401 && this.user() && !path.startsWith('/auth/login')) {
      if (await this.refresh()) r = await this.send(method, path, body, params);
    }
    if (r.status === 204) return undefined as T;
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(data?.message ?? 'Algo salió mal. Vuelve a intentar.', r.status, data?.field, data?.code, data);
    return data as T;
  }

  private refresh() {
    return (this.refreshing ??= (async () => {
      try {
        const saved = NATIVE ? await SecureStorage.get(RT).catch(() => null) : undefined;
        const r = await this.send('POST', '/auth/refresh', NATIVE ? { refreshToken: saved } : {});
        if (r.ok) { await this.accept(await r.json()); return true; }
        const u = this.user();
        this.clear();
        if (u) this.expired.set({ name: u.name, email: u.email });
        return false;
      } catch { return false; } finally { this.refreshing = null; }
    })());
  }
  async accept(r: { accessToken: string; refreshToken?: string; user: User }) {
    this.token = r.accessToken;
    if (NATIVE && r.refreshToken) await SecureStorage.set(RT, r.refreshToken);
    store.set('canchea_s', '1');
    this.expired.set(null);
    this.user.set(r.user);
    void this.countUnread();
  }
  private clear() {
    this.token = null; this.user.set(null); this.unread.set(0);
    for (const k of ['canchea_s', 'canchea_mis_reservas', 'canchea_org', 'canchea_fac']) store.del(k);
    try { sessionStorage.removeItem('canchea_in'); } catch { /* sin almacenamiento */ }
    if (NATIVE) void SecureStorage.remove(RT).catch(() => {});
  }
  async logout() {
    try { await this.post('/auth/logout', { deviceToken: this.deviceToken ?? undefined }); } catch { /* sin conexión: igual se cierra aquí */ }
    this.clear();
    await this.router.navigateByUrl('/');
  }
  async reloadUser() { this.user.set(await this.get<User>('/auth/me')); }
  async countUnread() { try { this.unread.set((await this.get('/notifications')).unread); } catch { /* se reintenta luego */ } }

  /** A dónde va cada persona al entrar. */
  home(u = this.user()) {
    if (!u) return '/';
    if (u.role !== 'CUSTOMER') return '/admin';
    if (!u.orgs.length) return '/';
    return u.orgs.some((o) => o.onboarded || o.role !== 'OWNER') ? '/panel' : '/registrar-complejo';
  }
}

export interface Query<T> { value: Signal<T | undefined>; error: Signal<ApiError | null>; loading: Signal<boolean>; savedAt: Signal<string | null>; reload: () => Promise<void>; set: (v: T) => void }

/** Consulta reactiva: vuelve a pedir cuando cambian las señales leídas en `path` y conserva lo anterior mientras tanto. */
export function query<T = any>(path: () => string | null, opts: { params?: () => Params; cache?: string; every?: number } = {}): Query<T> {
  const api = inject(Api), value = signal<T | undefined>(undefined), error = signal<ApiError | null>(null), loading = signal(false), savedAt = signal<string | null>(null);
  let turn = 0, last: string | null = null;
  const run = async (p: string | null, params?: Params, quiet = false) => {
    const mine = ++turn;
    if (!p) { value.set(undefined); return; }
    // Otra ruta es otro recurso: no se muestra el dato anterior con el título nuevo.
    if (last !== p) { value.set(undefined); last = p; }
    if (!quiet) loading.set(true);
    try {
      const v = await api.get<T>(p, params);
      if (mine !== turn) return;
      value.set(v); error.set(null); savedAt.set(null);
      if (opts.cache) store.set(opts.cache, JSON.stringify({ at: new Date().toISOString(), v }));
    } catch (e) {
      if (mine !== turn) return;
      const err = e instanceof ApiError ? e : new ApiError('Algo salió mal. Vuelve a intentar.', 500);
      const saved = opts.cache && err.offline ? store.get(opts.cache) : null;
      if (saved) { const { at, v } = JSON.parse(saved); value.set(v); savedAt.set(at); error.set(null); }
      else if (!quiet) error.set(err);
    } finally { if (mine === turn) loading.set(false); }
  };
  effect(() => { const p = path(), q = opts.params?.(); untracked(() => void run(p, q)); });
  const again = (quiet = false) => run(untracked(path), opts.params ? untracked(opts.params) : undefined, quiet);
  const destroy = inject(DestroyRef);
  if (opts.every) { const t = setInterval(() => { if (document.visibilityState === 'visible') void again(true); }, opts.every); destroy.onDestroy(() => clearInterval(t)); }
  destroy.onDestroy(() => { turn++; });
  return { value: value.asReadonly(), error: error.asReadonly(), loading: loading.asReadonly(), savedAt: savedAt.asReadonly(), reload: () => again(), set: (v) => value.set(v) };
}

/** Contexto del panel: negocio, permisos e instalación activa. */
export interface OrgContext { id: string; name: string; role: string; permissions: string[]; support: boolean; onboardingStep: number; suspended: boolean; facilities: { id: string; name: string; slug: string; sector: string; city: string; status: string; timezone: string }[] }
@Injectable({ providedIn: 'root' })
export class Panel {
  private api = inject(Api);
  readonly org = signal<OrgContext | null>(null);
  readonly facilityId = signal<string | null>(null);
  readonly pending = signal(0);
  readonly facility = computed(() => this.org()?.facilities.find((f) => f.id === this.facilityId()) ?? null);
  readonly o = computed(() => `/orgs/${this.org()?.id}`);
  readonly f = computed(() => `/orgs/${this.org()?.id}/facilities/${this.facilityId()}`);
  can = (p: string) => !!this.org()?.permissions.includes(p);
  /** Orgs disponibles: las propias o la que se acompaña como soporte. */
  readonly orgs = computed(() => { const u = this.api.user(); return !u ? [] : u.support ? [u.support] : u.orgs; });

  async load(orgId?: string) {
    const list = this.orgs(), wanted = orgId ?? store.get('canchea_org'), id = (list.find((o) => o.id === wanted) ?? list[0])?.id;
    if (!id) { this.org.set(null); return null; }
    const c = await this.api.get<OrgContext>(`/orgs/${id}`), f = store.get('canchea_fac') ?? this.lastFacility();
    store.set('canchea_org', id);
    this.facilityId.set((c.facilities.find((x) => x.id === (this.facilityId() ?? f)) ?? c.facilities[0])?.id ?? null);
    this.org.set(c);
    void this.count();
    return c;
  }
  pick(id: string) { store.set('canchea_fac', id); if (!this.org()?.support) store.set(this.lastKey(), id); this.facilityId.set(id); void this.count(); }
  /** Última instalación de esta persona en este equipo. Se conserva al cerrar sesión. */
  private lastKey = () => `canchea_ultima_${this.api.user()?.id}`;
  lastFacility = () => store.get(this.lastKey());
  /** Al entrar con varias instalaciones se elige una; luego no se vuelve a preguntar en esta sesión. */
  enter() { try { sessionStorage.setItem('canchea_in', this.org()!.id); } catch { /* sin almacenamiento: se preguntará de nuevo */ } }
  mustChoose() { const o = this.org(); let seen: string | null = null; try { seen = sessionStorage.getItem('canchea_in'); } catch { /* sin almacenamiento */ } return !!o && !o.support && o.facilities.length > 1 && seen !== o.id; }
  async count() { if (this.org() && this.facilityId()) try { this.pending.set((await this.api.get(`${this.f()}/pending-count`)).count); } catch { /* el menú sigue sin número */ } }
}
export { NativeApp };
