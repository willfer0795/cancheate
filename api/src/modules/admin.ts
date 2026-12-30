/** Administración de la plataforma. SUPPORT consulta y acompaña; SUPER_ADMIN además decide dinero, permisos y catálogo. */
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Module, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Audit, AuthUser, config, Db, found, Me, Platform, PlatformRoles, SETTING_DEFAULTS, Settings, Z, zDate, zEmail, zMoney, zName } from '../core/core';
import { addDays, cents, dollars, localDate, shortDate, toInstant, usd } from '../core/domain';
import { code } from './engine';
import { Notifier } from './notifications';
import { PanelSetupModule } from './panel-setup';
import { Reports } from './reports';

const TZ = 'America/Guayaquil';
const ruleSchema = z.object({ percent: z.number().min(0, 'Usa un porcentaje de 0 a 50').max(50, 'Usa un porcentaje de 0 a 50'), priority: z.number().int().min(0).max(10).default(0), from: zDate, to: zDate.nullable().default(null), reason: z.string().trim().min(3, 'Escribe el motivo').max(120) });
const planSchema = z.object({ name: zName, price: zMoney, maxFacilities: z.number().int().min(1).nullable(), maxSpaces: z.number().int().min(1).nullable(), maxMembers: z.number().int().min(1).nullable(), feature: z.string().trim().max(60).default('') });
const settingSchema = z.object({ holdMinutes: z.coerce.number().int().min(3).max(60), defaultCommission: z.coerce.number().min(0).max(50), trialDays: z.coerce.number().int().min(0).max(180), reminderHours: z.coerce.number().int().min(1).max(48), reviewNewFacilities: z.boolean() });

@Controller('admin')
@Platform('SUPER_ADMIN', 'SUPPORT')
export class AdminController {
  constructor(private db: Db, private reports: Reports, private audit: Audit, private notify: Notifier, private settings: Settings) {}

  private month() { const today = localDate(new Date(), TZ), from = `${today.slice(0, 7)}-01`; return { today, from, a: toInstant(from, 0, TZ), b: toInstant(addDays(today, 1), 0, TZ) }; }

  @Get('overview')
  async overview() {
    const { today, from, a, b } = this.month();
    const [k, months, funnel, saas, lost, payouts, review, overdue, waiting] = await Promise.all([
      this.db.$queryRaw<any[]>`select (select count(*) from organizations)::int orgs, (select count(*) from organizations where "createdAt">=${a})::int "newOrgs", (select count(*) from facilities where status='PUBLISHED')::int facilities,
        (select count(*) from bookable_spaces s join facilities f on f.id=s."facilityId" where s.active and not s.archived and f.status='PUBLISHED')::int spaces,
        (select coalesce(sum(total),0) from bookings where status in ('CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW') and "startAt">=${a} and "startAt"<${b})::float gmv,
        (select coalesce(sum(c.amount),0) from commissions c join bookings bk on bk.id=c."bookingId" where c.status<>'CANCELLED' and bk."startAt">=${a} and bk."startAt"<${b})::float commissions,
        (select coalesce(sum(c.amount)/nullif(sum(c.base),0)*100,0) from commissions c join bookings bk on bk.id=c."bookingId" where c.status<>'CANCELLED' and bk."startAt">=${a} and bk."startAt"<${b})::float percent`,
      this.reports.gmvByMonth(6), this.reports.funnel(a, b), this.reports.saas(), this.db.subscription.count({ where: { cancelledAt: { gte: a } } }),
      this.db.payout.findMany({ where: { status: 'PENDING' }, select: { net: true, payDate: true } }), this.db.facility.count({ where: { status: 'PENDING_REVIEW' } }),
      this.db.subscriptionInvoice.findMany({ where: { status: 'OVERDUE' }, select: { issuedAt: true }, orderBy: { issuedAt: 'asc' } }),
      this.db.payment.findMany({ where: { status: 'PENDING_VALIDATION', createdAt: { lt: new Date(Date.now() - 86400_000) } }, include: { booking: { select: { number: true } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    return {
      from, today, ...k[0], months, funnel, saas: { ...saas, lost },
      attention: [
        payouts.length && { icon: 'bank', title: `Aprobar ${s(payouts.length, 'liquidación', 'liquidaciones')}`, detail: `${usd(payouts.reduce((t, p) => t + cents(p.net), 0))} para pagar el ${shortDate(payouts.map((p) => p.payDate).sort()[0])}`, link: '/admin/liquidaciones' },
        review && { icon: 'buildings', title: `Revisar ${s(review, 'complejo nuevo', 'complejos nuevos')}`, detail: 'Esperan publicación', link: '/admin/organizaciones?estado=REVIEW' },
        overdue.length && { icon: 'credit-card', title: s(overdue.length, 'suscripción sin pagar', 'suscripciones sin pagar'), detail: `La más antigua venció el ${shortDate(localDate(overdue[0].issuedAt, TZ))}`, link: '/admin/organizaciones?estado=PAST_DUE' },
        waiting.length && { icon: 'warning', title: s(waiting.length, 'pago sin conciliar', 'pagos sin conciliar'), detail: `Reserva ${code(waiting[0].booking.number)}`, link: '/admin/comisiones' },
      ].filter(Boolean),
    };
  }

  @Get('kpis')
  kpis(@Query('from', new Z(zDate)) from: string, @Query('to', new Z(zDate)) to: string) {
    if (to < from || to > addDays(from, 366)) throw new BadRequestException('Elige un rango de hasta un año');
    return this.reports.kpis(from, to);
  }

  // Organizaciones
  @Get('orgs')
  async orgs(@Query('q') q = '', @Query('status') status = 'ALL') {
    const now = new Date();
    const rows = await this.db.organization.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { members: { some: { role: 'OWNER', OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } } }] } : {}, orderBy: { createdAt: 'asc' },
      include: { members: { where: { role: 'OWNER' }, include: { user: { select: { name: true } } }, take: 1 }, subscription: { include: { plan: true } }, facilities: { select: { status: true, spaces: { where: { archived: false }, select: { id: true } } } }, commissionRules: { where: { active: true, validFrom: { lte: now }, OR: [{ validTo: null }, { validTo: { gt: now } }] }, orderBy: [{ priority: 'desc' }, { validFrom: 'desc' }], take: 1 } },
    });
    const list = rows.map((o) => ({ id: o.id, name: o.name, owner: o.members[0]?.user?.name ?? o.members[0]?.name ?? '', facilities: o.facilities.length, spaces: o.facilities.reduce((t, f) => t + f.spaces.length, 0), review: o.facilities.some((f) => f.status === 'PENDING_REVIEW'), plan: o.subscription?.plan.name ?? '', percent: o.commissionRules[0] ? Number(o.commissionRules[0].percent) : null, status: o.suspendedAt ? 'SUSPENDED' : (o.subscription?.status ?? 'TRIAL') }));
    const counts: Record<string, number> = { ALL: list.length, REVIEW: list.filter((o) => o.review).length };
    for (const o of list) counts[o.status] = (counts[o.status] ?? 0) + 1;
    return { counts, rows: list.filter((o) => status === 'ALL' || (status === 'REVIEW' ? o.review : o.status === status)) };
  }
  @Post('orgs') @PlatformRoles('SUPER_ADMIN')
  async createOrg(@Me() me: AuthUser, @Body(new Z(z.object({ name: zName, ownerEmail: zEmail, planId: z.uuid('Elige un plan'), percent: z.number().min(0).max(50) }))) b: { name: string; ownerEmail: string; planId: string; percent: number }) {
    const s = await this.settings.all(), user = await this.db.user.findFirst({ where: { email: b.ownerEmail, emailVerifiedAt: { not: null } } });
    const o = await this.db.organization.create({ data: { name: b.name, onboardingStep: 2, members: { create: { email: b.ownerEmail, role: 'OWNER', userId: user?.id, name: user?.name, status: user ? 'ACTIVE' : 'INVITED' } }, subscription: { create: { planId: b.planId, status: 'TRIAL', renewsAt: new Date(Date.now() + Number(s.trialDays) * 86400_000) } }, commissionRules: { create: { percent: b.percent, validFrom: new Date(), reason: 'Tarifa inicial' } } } });
    await this.notify.email(b.ownerEmail, `${b.name} ya está en Canchea`, `Entra o crea tu cuenta con este correo para terminar el alta de tu complejo.\n${config.appUrl}/crear-cuenta?correo=${encodeURIComponent(b.ownerEmail)}`);
    await this.audit.log({ orgId: o.id, actor: me, category: 'PLATFORM', icon: 'buildings', title: `${me.name} creó la organización ${b.name}`, detail: b.ownerEmail });
    return { id: o.id };
  }
  @Get('orgs/:id')
  async org(@Param('id') id: string) {
    const { a, b } = this.month(), o = found(await this.db.organization.findUnique({ where: { id }, include: { members: { where: { role: 'OWNER' }, include: { user: { select: { name: true } } }, take: 1 }, subscription: { include: { plan: true } }, commissionRules: { orderBy: { validFrom: 'desc' } }, facilities: { orderBy: { createdAt: 'asc' }, include: { images: { where: { spaceId: null }, orderBy: { sort: 'asc' }, take: 1 }, spaces: { where: { archived: false }, select: { id: true } } } } } }));
    const [m] = await this.db.$queryRaw<any[]>`select coalesce(sum(bk.total),0)::float gmv, coalesce(sum(bk.total) filter (where bk.channel in ('WEB','MOBILE')),0)::float online, count(*) filter (where bk.channel in ('WEB','MOBILE'))::int "onlineCount", coalesce(sum(c.amount) filter (where c.status<>'CANCELLED'),0)::float commission
      from bookings bk left join commissions c on c."bookingId"=bk.id where bk."orgId"=${id}::uuid and bk.status in ('CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW') and bk."startAt">=${a} and bk."startAt"<${b}`;
    const now = new Date();
    return {
      id: o.id, name: o.name, ruc: o.ruc, createdAt: o.createdAt, suspended: !!o.suspendedAt, month: m, owner: o.members[0] ? { name: o.members[0].user?.name ?? o.members[0].name ?? o.members[0].email, email: o.members[0].email } : null,
      subscription: o.subscription && { plan: o.subscription.plan.name, price: Number(o.subscription.plan.price), status: o.subscription.status, renewsAt: o.subscription.renewsAt },
      rules: o.commissionRules.map((r) => ({ id: r.id, percent: Number(r.percent), from: r.validFrom, to: r.validTo, reason: r.reason, priority: r.priority, status: !r.active || (r.validTo && r.validTo <= now) ? 'DONE' : r.validFrom > now ? 'PLANNED' : 'ACTIVE' })),
      facilities: o.facilities.map((f) => ({ id: f.id, name: f.name, slug: f.slug, status: f.status, spaces: f.spaces.length, image: f.images[0]?.url ?? 'scene:night' })),
    };
  }
  /** Una regla nueva cierra la anterior de igual prioridad; las reservas ya creadas conservan su porcentaje. */
  @Post('orgs/:id/commission') @PlatformRoles('SUPER_ADMIN')
  async commission(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(ruleSchema)) b: z.infer<typeof ruleSchema>) {
    const today = localDate(new Date(), TZ);
    if (b.from < today) throw new BadRequestException({ message: 'La comisión nueva solo aplica desde hoy en adelante', field: 'from' });
    if (b.to && b.to < b.from) throw new BadRequestException({ message: 'La fecha final debe ser posterior al inicio', field: 'to' });
    const o = found(await this.db.organization.findUnique({ where: { id } })), from = b.from === today ? new Date() : toInstant(b.from, 0, TZ);
    await this.db.$transaction(async (tx) => {
      const prev = await tx.commissionRule.findFirst({ where: { orgId: id, active: true, priority: b.priority, validFrom: { lt: from }, OR: [{ validTo: null }, { validTo: { gt: from } }] }, orderBy: { validFrom: 'desc' } });
      if (prev && !b.to) await tx.commissionRule.update({ where: { id: prev.id }, data: { validTo: from } });
      await tx.commissionRule.create({ data: { orgId: id, percent: b.percent, priority: b.priority, validFrom: from, validTo: b.to ? toInstant(addDays(b.to, 1), 0, TZ) : null, reason: b.reason } });
      await this.audit.log({ orgId: id, actor: me, category: 'COMMISSIONS', icon: 'percent', title: `${me.name} cambió una comisión`, detail: `${o.name}, ${prev ? `de ${Number(prev.percent)} % ` : ''}a ${b.percent} % desde el ${shortDate(b.from)}` }, tx);
    });
    return { ok: true };
  }
  @Post('orgs/:id/suspended') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async suspend(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(z.object({ suspended: z.boolean() }))) b: { suspended: boolean }) {
    const o = await this.db.organization.update({ where: { id }, data: { suspendedAt: b.suspended ? new Date() : null } });
    await this.audit.log({ orgId: id, actor: me, category: 'PLATFORM', icon: b.suspended ? 'prohibit' : 'check-circle', title: `${me.name} ${b.suspended ? 'suspendió' : 'reactivó'} una organización`, detail: o.name });
  }
  @Post('facilities/:id/review') @HttpCode(204)
  async review(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(z.object({ approve: z.boolean() }))) b: { approve: boolean }) {
    const f = found(await this.db.facility.findFirst({ where: { id, status: 'PENDING_REVIEW' }, include: { org: { include: { members: { where: { role: 'OWNER', userId: { not: null } } } } } } }), 'Esa instalación ya se revisó');
    await this.db.facility.update({ where: { id }, data: { status: b.approve ? 'PUBLISHED' : 'DRAFT' } });
    for (const m of f.org.members) await this.notify.user(m.userId!, b.approve ? { type: 'CONFIRMED', title: `${f.name} ya está publicado`, body: 'Los jugadores ya pueden encontrarlo y reservar.', link: '/panel' } : { type: 'WARNING', title: `Falta ajustar ${f.name}`, body: 'Revisa la dirección, las fotos y los precios, y vuelve a publicarlo.', link: '/panel/instalaciones' });
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PLATFORM', icon: 'buildings', title: `${me.name} ${b.approve ? 'publicó' : 'devolvió'} una instalación`, detail: f.name });
  }
  @Post('orgs/:id/support')
  async support(@Me() me: AuthUser, @Param('id') id: string) {
    const o = found(await this.db.organization.findUnique({ where: { id } }));
    await this.db.supportSession.updateMany({ where: { userId: me.id, endedAt: null }, data: { endedAt: new Date() } });
    await this.db.supportSession.create({ data: { userId: me.id, orgId: id, expiresAt: new Date(Date.now() + 3600_000) } });
    await this.audit.log({ orgId: id, actor: me, category: 'PERMISSIONS', icon: 'headset', title: `${me.name} entró como soporte`, detail: `Panel de ${o.name}` });
    return { orgId: id };
  }
  @Delete('support') @HttpCode(204)
  async endSupport(@Me() me: AuthUser) {
    const s = await this.db.supportSession.findFirst({ where: { userId: me.id, endedAt: null }, include: { org: true }, orderBy: { startedAt: 'desc' } });
    if (!s) return;
    await this.db.supportSession.updateMany({ where: { userId: me.id, endedAt: null }, data: { endedAt: new Date() } });
    await this.audit.log({ orgId: s.orgId, actor: me, category: 'PERMISSIONS', icon: 'headset', title: `${me.name} salió del panel`, detail: `Panel de ${s.org.name}, ${Math.max(1, Math.round((Date.now() - s.startedAt.getTime()) / 60_000))} minutos` });
  }

  // Deportes y espacios
  @Get('sports')
  sports() { return this.db.sport.findMany({ orderBy: { sort: 'asc' }, include: { types: { orderBy: { players: 'asc' } }, attributes: { orderBy: { sort: 'asc' } } } }); }
  @Patch('sports/:id') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async sport(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(z.object({ active: z.boolean() }))) b: { active: boolean }) {
    if (b.active && !(await this.db.spaceType.count({ where: { sportId: id, active: true } }))) throw new BadRequestException('Primero agrega y activa al menos un tipo de cancha');
    const s = await this.db.sport.update({ where: { id }, data: b });
    await this.audit.log({ actor: me, category: 'PLATFORM', icon: 'soccer-ball', title: `${me.name} ${b.active ? 'activó' : 'desactivó'} un deporte`, detail: s.name });
  }
  @Post('sports/:id/types') @PlatformRoles('SUPER_ADMIN')
  async addType(@Param('id') sportId: string, @Body(new Z(z.object({ name: zName, players: z.number().int().min(1).max(60) }))) b: { name: string; players: number }) {
    if (await this.db.spaceType.findFirst({ where: { sportId, name: b.name } })) throw new BadRequestException('Ya existe un tipo con ese nombre');
    return this.db.spaceType.create({ data: { sportId, ...b, active: false } });
  }
  @Patch('types/:id') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async type(@Param('id') id: string, @Body(new Z(z.object({ active: z.boolean() }))) b: { active: boolean }) { await this.db.spaceType.update({ where: { id }, data: b }); }
  @Post('sports/:id/attributes') @PlatformRoles('SUPER_ADMIN')
  addAttribute(@Param('id') sportId: string, @Body(new Z(z.object({ name: zName, dataType: z.enum(['BOOL', 'NUMBER', 'OPTION']), options: z.array(z.string().trim().min(1).max(40)).max(20).default([]), unit: z.string().max(10).nullable().default(null), required: z.boolean(), filterable: z.boolean() }))) b: any) {
    if (b.dataType === 'OPTION' && b.options.length < 2) throw new BadRequestException('Escribe al menos dos opciones');
    const key = b.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return this.db.attributeDef.create({ data: { ...b, sportId, key, sort: 99 } });
  }

  // Usuarios
  @Get('users')
  async users(@Query('q') q = '', @Query('role') role = 'ALL', @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1), text = { contains: q, mode: 'insensitive' as const };
    const byRole: Record<string, Prisma.UserWhereInput> = { ALL: {}, CUSTOMER: { platformRole: 'CUSTOMER', memberships: { none: {} } }, OWNER: { memberships: { some: { role: 'OWNER' } } }, MANAGER: { memberships: { some: { role: 'MANAGER' } } }, STAFF: { memberships: { some: { role: 'STAFF' } } }, SUPPORT: { platformRole: { in: ['SUPPORT', 'SUPER_ADMIN'] } } };
    const where: Prisma.UserWhereInput = { AND: [byRole[role] ?? {}, q ? { OR: [{ name: text }, { email: text }] } : {}] };
    const [total, rows] = await Promise.all([this.db.user.count({ where }), this.db.user.findMany({ where, orderBy: { createdAt: 'asc' }, skip: (p - 1) * 10, take: 10, include: { memberships: { include: { org: { select: { name: true } } } } } })]);
    return { total, page: p, rows: rows.map((u) => ({ id: u.id, name: u.name, email: u.email, active: u.active, verified: !!u.emailVerifiedAt, org: u.platformRole !== 'CUSTOMER' ? 'Canchea' : (u.memberships[0]?.org.name ?? null), role: u.platformRole !== 'CUSTOMER' ? u.platformRole : (u.memberships[0]?.role ?? 'CUSTOMER') })) };
  }
  @Post('users/support') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async addSupport(@Me() me: AuthUser, @Body(new Z(z.object({ email: zEmail }))) b: { email: string }) {
    const u = found(await this.db.user.findFirst({ where: { email: b.email, emailVerifiedAt: { not: null } } }), 'Esa persona aún no tiene una cuenta verificada');
    if (u.platformRole !== 'CUSTOMER') throw new BadRequestException('Esa persona ya es parte de Canchea');
    await this.db.user.update({ where: { id: u.id }, data: { platformRole: 'SUPPORT' } });
    await this.audit.log({ actor: me, category: 'PERMISSIONS', icon: 'user-plus', title: `${me.name} agregó a ${u.name} a soporte`, detail: u.email });
  }
  @Patch('users/:id') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async user(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(z.object({ active: z.boolean().optional(), removeSupport: z.literal(true).optional() }))) b: { active?: boolean; removeSupport?: true }) {
    if (id === me.id) throw new BadRequestException('No puedes cambiar tu propia cuenta');
    const u = await this.db.user.update({ where: { id }, data: { active: b.active, ...(b.removeSupport ? { platformRole: 'CUSTOMER' } : {}) } });
    if (b.active === false || b.removeSupport) await this.db.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actor: me, category: 'PERMISSIONS', icon: 'user-gear', title: `${me.name} ${b.removeSupport ? 'quitó de soporte a' : b.active ? 'reactivó a' : 'desactivó a'} ${u.name}`, detail: u.email });
  }

  // Dinero
  @Get('commissions')
  async commissions(@Query('month') month?: string, @Query('q') q = '', @Query('page') page = '1', @Query('size') size = '10') {
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') ? month! : this.month().from.slice(0, 7), a = toInstant(`${m}-01`, 0, TZ), b = toInstant(`${addDays(`${m}-28`, 5).slice(0, 7)}-01`, 0, TZ);
    const num = q.match(/^(?:cn-?)?(\d{3,8})$/i)?.[1], p = Math.max(1, Number(page) || 1), n = Math.min(5000, Math.max(1, Number(size) || 10));
    const range: Prisma.CommissionWhereInput = { booking: { startAt: { gte: a, lt: b } } };
    const where: Prisma.CommissionWhereInput = q ? { AND: [range, num ? { booking: { number: Number(num) } } : { OR: [{ org: { name: { contains: q, mode: 'insensitive' } } }, { booking: { customer: { name: { contains: q, mode: 'insensitive' } } } }] }] } : range;
    const [[s], total, rows] = await Promise.all([
      this.db.$queryRaw<any[]>`select coalesce(sum(c.amount) filter (where c.status<>'CANCELLED'),0)::float total, count(*) filter (where c.status<>'CANCELLED')::int count, coalesce(sum(c.amount) filter (where c.status='SETTLED'),0)::float settled, coalesce(sum(c.amount) filter (where c.status='PENDING'),0)::float pending,
        coalesce(sum(c.amount)/nullif(sum(c.base),0)*100,0)::float avg, coalesce(min(c.percent),0)::float min, coalesce(max(c.percent),0)::float max from commissions c join bookings bk on bk.id=c."bookingId" where bk."startAt">=${a} and bk."startAt"<${b}`,
      this.db.commission.count({ where }), this.db.commission.findMany({ where, include: { org: { select: { name: true } }, booking: { select: { number: true, customer: { select: { name: true } } } } }, orderBy: { booking: { number: 'desc' } }, skip: (p - 1) * n, take: n }),
    ]);
    return { month: m, summary: s, total, page: p, rows: rows.map((c) => ({ id: c.id, code: code(c.booking.number), customer: c.booking.customer?.name, org: c.org.name, base: Number(c.base), percent: Number(c.percent), status: c.status, amount: c.status === 'CANCELLED' ? 0 : Number(c.amount) })) };
  }
  @Get('payouts')
  async payouts(@Query('status') status = 'PENDING') {
    const s = (['PENDING', 'SENT', 'PAID'] as const).find((x) => x === status) ?? 'PENDING';
    const [rows, pending] = await Promise.all([this.db.payout.findMany({ where: { status: s }, include: { org: { select: { name: true, payoutAccount: true } } }, orderBy: [{ periodStart: 'desc' }, { net: 'desc' }], take: 200 }), this.db.payout.count({ where: { status: 'PENDING' } })]);
    return { pending, rows: rows.map((p) => ({ id: p.id, org: p.org.name, account: p.org.payoutAccount?.last4 ?? null, periodStart: p.periodStart, periodEnd: p.periodEnd, payDate: p.payDate, gross: Number(p.gross), commission: Number(p.commission), net: Number(p.net), status: p.status })) };
  }
  /** Deja constancia de la aprobación o del pago. La transferencia bancaria se hace fuera de la plataforma. */
  @Post('payouts/advance') @HttpCode(200) @PlatformRoles('SUPER_ADMIN')
  async advance(@Me() me: AuthUser, @Body(new Z(z.object({ ids: z.array(z.uuid()).min(1, 'Elige al menos una').max(200), to: z.enum(['SENT', 'PAID']) }))) b: { ids: string[]; to: 'SENT' | 'PAID' }) {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.payout.findMany({ where: { id: { in: b.ids }, status: b.to === 'SENT' ? 'PENDING' : 'SENT' }, include: { org: { include: { payoutAccount: true } } } });
      const missing = rows.filter((r) => b.to === 'SENT' && !r.org.payoutAccount);
      if (missing.length) throw new BadRequestException(`${missing.map((r) => r.org.name).join(', ')} no tiene cuenta bancaria registrada`);
      const { count } = await tx.payout.updateMany({ where: { id: { in: rows.map((r) => r.id) }, status: b.to === 'SENT' ? 'PENDING' : 'SENT' }, data: b.to === 'SENT' ? { status: 'SENT', sentAt: new Date() } : { status: 'PAID', paidAt: new Date() } });
      for (const r of rows) await this.audit.log({ orgId: r.orgId, actor: me, category: 'PAYMENTS', icon: 'bank', title: `${me.name} ${b.to === 'SENT' ? 'aprobó' : 'marcó como pagada'} una liquidación`, detail: `${r.org.name}, ${usd(cents(r.net))}` }, tx);
      return { count };
    });
  }

  // Planes
  @Get('plans')
  async plans() {
    const [plans, invoices] = await Promise.all([this.db.plan.findMany({ orderBy: { sort: 'asc' }, include: { _count: { select: { subscriptions: { where: { status: { not: 'CANCELLED' } } } } } } }), this.db.subscriptionInvoice.findMany({ orderBy: { issuedAt: 'desc' }, take: 10, include: { subscription: { include: { org: { select: { name: true } } } } } })]);
    return { plans: plans.map(({ _count, ...p }) => ({ ...p, price: Number(p.price), orgs: _count.subscriptions })), invoices: invoices.map((i) => ({ id: i.id, org: i.subscription.org.name, plan: i.planName, issuedAt: i.issuedAt, status: i.status, amount: Number(i.amount) })) };
  }
  @Post('plans') @PlatformRoles('SUPER_ADMIN')
  async addPlan(@Me() me: AuthUser, @Body(new Z(planSchema)) b: z.infer<typeof planSchema>) {
    const p = await this.db.plan.create({ data: { ...b, price: dollars(b.price), sort: await this.db.plan.count() } });
    await this.audit.log({ actor: me, category: 'PLATFORM', icon: 'crown', title: `${me.name} creó el plan ${b.name}`, detail: `${usd(b.price)} al mes` });
    return { id: p.id };
  }
  @Patch('plans/:id') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async plan(@Me() me: AuthUser, @Param('id') id: string, @Body(new Z(planSchema.extend({ active: z.boolean() }).partial().omit({ feature: true }).extend({ feature: z.string().trim().max(60).optional() }))) b: any) {
    const p = await this.db.plan.update({ where: { id }, data: { ...b, price: b.price != null ? dollars(b.price) : undefined } });
    await this.audit.log({ actor: me, category: 'PLATFORM', icon: 'crown', title: `${me.name} cambió el plan ${p.name}`, detail: b.active === undefined ? `${usd(cents(p.price))} al mes` : p.active ? 'Disponible' : 'No disponible para nuevas organizaciones' });
  }

  // Control
  @Get('audit')
  async auditLog(@Query('q') q = '', @Query('category') category = 'ALL', @Query('page') page = '1') {
    const p = Math.max(1, Number(page) || 1), where: Prisma.AuditLogWhereInput = { ...(category !== 'ALL' ? { category } : {}), ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' } }, { detail: { contains: q, mode: 'insensitive' } }] } : {}) };
    const [total, rows] = await Promise.all([this.db.auditLog.count({ where }), this.db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (p - 1) * 15, take: 15 })]);
    return { total, page: p, rows };
  }
  @Get('settings')
  async getSettings() { const s = await this.settings.all(); return { holdMinutes: +s.holdMinutes, defaultCommission: +s.defaultCommission, trialDays: +s.trialDays, reminderHours: +s.reminderHours, reviewNewFacilities: s.reviewNewFacilities === 'true', paymentProvider: config.paymentProvider, mail: !!config.smtpUrl }; }
  @Put('settings') @HttpCode(204) @PlatformRoles('SUPER_ADMIN')
  async putSettings(@Me() me: AuthUser, @Body(new Z(settingSchema)) b: z.infer<typeof settingSchema>) {
    for (const key of Object.keys(SETTING_DEFAULTS) as (keyof typeof b)[]) await this.db.platformSetting.upsert({ where: { key }, create: { key, value: String(b[key]) }, update: { value: String(b[key]) } });
    await this.audit.log({ actor: me, category: 'PLATFORM', icon: 'gear', title: `${me.name} cambió la configuración`, detail: 'Ajustes de la plataforma' });
  }
  @Get('tickets')
  tickets() { return this.db.supportTicket.findMany({ orderBy: [{ resolvedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }], take: 50, include: { user: { select: { name: true, email: true } } } }); }
  @Post('tickets/:id/resolve') @HttpCode(204)
  async resolve(@Param('id') id: string) {
    const t = found(await this.db.supportTicket.findFirst({ where: { id, resolvedAt: null } }), 'Esa consulta ya se resolvió');
    await this.db.supportTicket.update({ where: { id }, data: { resolvedAt: new Date() } });
    await this.notify.user(t.userId, { type: 'CONFIRMED', title: 'Resolvimos tu consulta', body: t.subject, link: '/ayuda' });
  }
}

@Module({ imports: [PanelSetupModule], controllers: [AdminController] })
export class AdminModule {}
