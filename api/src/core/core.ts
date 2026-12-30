/** Infraestructura compartida: configuración, base de datos, validación, sesión, permisos y auditoría. */
import {
  ArgumentMetadata, BadRequestException, CanActivate, ConflictException, createParamDecorator, ExecutionContext, ForbiddenException,
  Global, Injectable, Logger, Module, NotFoundException, OnModuleInit, PipeTransform, SetMetadata, UnauthorizedException, UseGuards, applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma, PrismaClient, RoleCode } from '@prisma/client';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as jwt from 'jsonwebtoken';
import { z, ZodType } from 'zod';
import { isFree } from './domain';

// ───── Configuración ─────

export const ROOT = path.join(__dirname, '..', '..');
const prod = process.env.NODE_ENV === 'production';

function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (s && s.length >= 32) return s;
  if (prod) throw new Error('JWT_SECRET es obligatorio en producción (mínimo 32 caracteres).');
  const file = path.join(ROOT, '.secret');
  if (!existsSync(file)) writeFileSync(file, randomBytes(48).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}
export const config = {
  prod,
  port: Number(process.env.PORT ?? 3000),
  appUrl: process.env.APP_URL ?? 'http://localhost:3000',
  jwtSecret: jwtSecret(),
  smtpUrl: process.env.SMTP_URL || '',
  mailFrom: process.env.MAIL_FROM ?? 'Canchea <no-responder@canchea.local>',
  paymentProvider: process.env.PAYMENT_PROVIDER ?? (prod ? '' : 'sandbox'),
  webhookSecret: process.env.WEBHOOK_SECRET ?? '',
  uploads: process.env.UPLOADS_DIR ?? path.join(ROOT, 'uploads'),
};

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ───── Base de datos ─────

@Injectable()
export class Db extends PrismaClient implements OnModuleInit {
  async onModuleInit() { await this.$connect(); }
}
export type Tx = Prisma.TransactionClient;

/** La restricción de exclusión de PostgreSQL rechazó un solape. */
export const isOverlapError = (e: unknown) => /space_occupancies_no_overlap|23P01/.test(String((e as Error)?.message ?? e));

/** Pone en fila las escrituras sobre las mismas canchas. Sin esto, muchos intentos a la vez se esperan en círculo hasta que PostgreSQL detecta el interbloqueo. */
export async function queueSpaces(tx: Tx, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
}

export class SlotTakenError extends ConflictException {
  constructor(message = 'Esa hora ya está ocupada', extra: object = {}) { super({ message, code: 'SLOT_TAKEN', ...extra }); }
}

// ───── Validación ─────

@Injectable()
export class Z<T> implements PipeTransform {
  constructor(private schema: ZodType<T>) {}
  transform(value: unknown, _m: ArgumentMetadata): T {
    const r = this.schema.safeParse(value ?? {});
    if (r.success) return r.data;
    const issue = r.error.issues[0];
    throw new BadRequestException({ message: issue.message, field: issue.path.join('.'), code: 'INVALID' });
  }
}
/** Para PATCH: valida y conserva solo los campos enviados, sin aplicar valores por defecto. */
@Injectable()
export class ZPatch<T> extends Z<T> {
  transform(value: unknown, m: ArgumentMetadata): T {
    const out = super.transform(value, m) as object, sent = Object.keys((value as object) ?? {});
    return Object.fromEntries(Object.entries(out).filter(([k]) => sent.includes(k))) as T;
  }
}
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida').refine((s) => !isNaN(Date.parse(s)), 'Fecha no válida');
export const zMinute = z.coerce.number().int().min(0).max(1440).refine((n) => n % 30 === 0, 'La hora debe ir de 30 en 30 minutos');
export const zMoney = z.coerce.number().min(0, 'El monto no puede ser negativo').max(100000).transform((n) => Math.round(n * 100));
export const zPhone = z.string().trim().transform((s) => normalizePhone(s)).refine((s) => /^\+\d{9,15}$/.test(s), 'Faltan números en el celular.');
export const zPassword = z.string().min(8, 'La contraseña necesita al menos 8 caracteres').max(100).regex(/\d/, 'La contraseña necesita un número');
export const zName = z.string().trim().min(2, 'Escribe un nombre').max(80);
export const zEmail = z.string().trim().toLowerCase().pipe(z.email('Revisa el correo'));

export function normalizePhone(s: string): string {
  const plus = s.trim().startsWith('+');
  let d = s.replace(/\D/g, '');
  if (!plus) d = d.startsWith('593') ? d : `593${d.replace(/^0/, '')}`;
  return `+${d.replace(/^5930/, '593')}`;
}

export const found = <T>(v: T | null | undefined, what = 'No encontramos lo que buscas'): T => {
  if (v == null) throw new NotFoundException(what);
  return v;
};

// ───── Sesión ─────

export interface AuthUser { id: string; name: string; email: string; role: RoleCode; sid: string }
export const signAccess = (u: AuthUser) =>
  jwt.sign({ name: u.name, email: u.email, role: u.role, sid: u.sid }, config.jwtSecret, { subject: u.id, expiresIn: '15m', algorithm: 'HS256' });

export function readUser(req: any): AuthUser | null {
  if (req.user !== undefined) return req.user;
  const h = String(req.headers.authorization ?? '');
  try {
    const p = jwt.verify(h.replace(/^Bearer /, ''), config.jwtSecret, { algorithms: ['HS256'] }) as any;
    req.user = { id: p.sub, name: p.name, email: p.email, role: p.role, sid: p.sid };
  } catch { req.user = null; }
  return req.user;
}

export const Me = createParamDecorator((_: unknown, c: ExecutionContext) => readUser(c.switchToHttp().getRequest()));
export const visitor = (req: any) => String(req.headers['x-visitor'] ?? '').slice(0, 64) || sha(String(req.ip) + req.headers['user-agent']).slice(0, 24);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private db: Db) {}
  async canActivate(c: ExecutionContext) {
    const u = readUser(c.switchToHttp().getRequest());
    if (!u) throw new UnauthorizedException('Inicia sesión para continuar');
    const s = await this.db.session.findUnique({ where: { id: u.sid }, select: { revokedAt: true, user: { select: { active: true, platformRole: true } } } });
    if (!s || s.revokedAt || !s.user.active) throw new UnauthorizedException('Tu sesión ya no está activa');
    u.role = s.user.platformRole;
    return true;
  }
}
export const LoggedIn = () => UseGuards(AuthGuard);

// ───── Permisos por organización e instalación ─────

export const PERMISSIONS = {
  'bookings.manage': 'Ver y crear reservas',
  'payments.register': 'Registrar pagos',
  'bookings.cancel': 'Cancelar y devolver',
  'schedule.manage': 'Cambiar horarios y tarifas',
  'reports.view': 'Ver reportes',
  'team.manage': 'Invitar personas',
  'billing.manage': 'Liquidaciones y suscripción',
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  OWNER: Object.keys(PERMISSIONS) as Permission[],
  MANAGER: ['bookings.manage', 'payments.register', 'bookings.cancel', 'schedule.manage', 'reports.view'],
  STAFF: ['bookings.manage', 'payments.register'],
  SUPPORT: ['bookings.manage', 'payments.register', 'bookings.cancel', 'schedule.manage', 'reports.view'],
};

export interface OrgCtx { orgId: string; role: RoleCode; permissions: Permission[]; facilityIds: string[] | null; support: boolean; user: AuthUser }

@Injectable()
export class Access {
  constructor(private db: Db) {}
  private cache?: Promise<Record<string, Permission[]>>;
  private permissions() {
    return (this.cache ??= this.db.rolePermission.findMany().then((rows) => {
      const out: Record<string, Permission[]> = {};
      for (const r of rows) (out[r.roleCode] ??= []).push(r.permissionCode as Permission);
      return out;
    }).catch((e) => { this.cache = undefined; throw e; }));
  }

  async context(user: AuthUser, orgId: string): Promise<OrgCtx> {
    if (!z.uuid().safeParse(orgId).success) throw new NotFoundException('No encontramos ese negocio');
    const perms = await this.permissions();
    const m = await this.db.organizationMember.findFirst({ where: { orgId, userId: user.id, status: 'ACTIVE' }, include: { access: true } });
    if (m) return { orgId, role: m.role, permissions: perms[m.role] ?? [], facilityIds: m.role === 'OWNER' ? null : m.access.map((a) => a.facilityId), support: false, user };
    if (user.role === 'SUPPORT' || user.role === 'SUPER_ADMIN') {
      const s = await this.db.supportSession.findFirst({ where: { userId: user.id, orgId, endedAt: null, expiresAt: { gt: new Date() } } });
      if (s) return { orgId, role: user.role, permissions: perms.SUPPORT ?? [], facilityIds: null, support: true, user };
    }
    throw new ForbiddenException('No tienes acceso a este negocio');
  }
}

const PERM = 'perm';
@Injectable()
export class OrgGuard implements CanActivate {
  constructor(private reflector: Reflector, private access: Access, private db: Db) {}
  async canActivate(c: ExecutionContext) {
    const req = c.switchToHttp().getRequest();
    const ctx = await this.access.context(readUser(req)!, req.params.orgId);
    const need = this.reflector.getAllAndOverride<Permission | undefined>(PERM, [c.getHandler(), c.getClass()]);
    if (need && !ctx.permissions.includes(need)) throw new ForbiddenException('Tu rol no permite hacer esto');
    if (req.method !== 'GET') {
      const org = await this.db.organization.findUnique({ where: { id: ctx.orgId }, select: { suspendedAt: true } });
      if (org?.suspendedAt) throw new ForbiddenException('El negocio está suspendido. Escribe a soporte.');
    }
    const fid = req.params.facilityId;
    if (fid) {
      const f = z.uuid().safeParse(fid).success ? await this.db.facility.findFirst({ where: { id: fid, orgId: ctx.orgId } }) : null;
      if (!f) throw new NotFoundException('No encontramos esa instalación');
      if (ctx.facilityIds && !ctx.facilityIds.includes(fid)) throw new ForbiddenException('No tienes acceso a esta instalación');
      req.facility = f;
    }
    req.org = ctx;
    return true;
  }
}
/** Exige sesión, membresía y, si se indica, un permiso. */
export const OrgAccess = (perm?: Permission) => applyDecorators(SetMetadata(PERM, perm), UseGuards(AuthGuard, OrgGuard));
export const Need = (perm: Permission) => SetMetadata(PERM, perm);
export const Org = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getRequest().org as OrgCtx);
export const Fac = createParamDecorator((_: unknown, c: ExecutionContext) => c.switchToHttp().getRequest().facility);
/** Filtro de instalaciones visibles para quien consulta. */
export const facilityScope = (ctx: OrgCtx) => (ctx.facilityIds ? { facilityId: { in: ctx.facilityIds } } : {});

const PLATFORM = 'platform';
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(c: ExecutionContext) {
    const u = readUser(c.switchToHttp().getRequest());
    const roles = this.reflector.getAllAndOverride<RoleCode[]>(PLATFORM, [c.getHandler(), c.getClass()]);
    if (!u || !roles.includes(u.role)) throw new ForbiddenException('Solo para administración de la plataforma');
    return true;
  }
}
export const Platform = (...roles: RoleCode[]) => applyDecorators(SetMetadata(PLATFORM, roles), UseGuards(AuthGuard, PlatformGuard));
export const PlatformRoles = (...roles: RoleCode[]) => SetMetadata(PLATFORM, roles);

// ───── Auditoría, ajustes e indicadores ─────

export type AuditCategory = 'PRICES' | 'BOOKINGS' | 'PAYMENTS' | 'PERMISSIONS' | 'COMMISSIONS' | 'PLATFORM';

@Injectable()
export class Audit {
  constructor(private db: Db) {}
  log(e: { orgId?: string | null; actor?: { id: string } | null; category: AuditCategory; icon: string; title: string; detail: string }, tx: Tx = this.db) {
    const { actor, ...data } = e;
    return tx.auditLog.create({ data: { ...data, actorId: actor?.id } });
  }
}

export const SETTING_DEFAULTS = { holdMinutes: '10', defaultCommission: '15', trialDays: '30', reminderHours: '3', reviewNewFacilities: 'true' };
@Injectable()
export class Settings {
  constructor(private db: Db) {}
  async all(): Promise<typeof SETTING_DEFAULTS> {
    const rows = await this.db.platformSetting.findMany();
    return { ...SETTING_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
  }
}

export type TrackType = 'SEARCH' | 'VIEW_FACILITY' | 'CHECK_AVAILABILITY' | 'SELECT_TIME' | 'BOOKED' | 'CONFLICT';
@Injectable()
export class Track {
  private log = new Logger('Track');
  constructor(private db: Db) {}
  /** Nunca interrumpe la operación principal si falla. */
  async event(type: TrackType, visitorId: string, userId?: string | null, facilityId?: string | null) {
    await this.db.analyticsEvent.create({ data: { type, visitorId, userId, facilityId } }).catch((e) => this.log.warn(e.message));
  }
}

@Global()
@Module({
  providers: [Db, Access, Audit, Settings, Track, AuthGuard, OrgGuard, PlatformGuard],
  exports: [Db, Access, Audit, Settings, Track, AuthGuard, OrgGuard, PlatformGuard],
})
export class CoreModule {}
export { isFree };
