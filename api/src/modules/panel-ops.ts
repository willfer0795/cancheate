/** Panel del complejo, día a día: inicio, calendario, reservas, clientes y pagos. */
import { BadRequestException, Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Facility, Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthUser, Db, Fac, facilityScope, found, Me, Need, normalizePhone, Org, OrgAccess, OrgCtx, SlotTakenError, Track, visitor, Z, zDate, zEmail, zMinute, zMoney, zName, zPhone } from '../core/core';
import { addDays, cents, dateRange, dollars, FREE_CANCEL_HOURS, isFree, Interval, liveStatus, localDate, mergeIntervals, MIN_MINUTES, minuteOf, SOLD, toInstant } from '../core/domain';
import { bookingDto, bookingInclude, Bookings, Calendar, code, payStatus, paymentsDto, spaceDto } from './engine';

const VISIBLE = { notIn: ['HOLD', 'EXPIRED'] } satisfies Prisma.EnumBookingStatusFilter;
const zMinutes = z.coerce.number().int().min(MIN_MINUTES, 'El mínimo para reservar es 1 hora').max(900).refine((n) => n % 30 === 0, 'La duración va de 30 en 30 minutos');

const checkSchema = z.object({ spaceId: z.uuid(), date: zDate, start: zMinute, minutes: zMinutes });
const listSchema = z.object({ date: zDate.optional(), q: z.string().trim().max(60).optional(), status: z.string().max(20).default('ALL'), page: z.coerce.number().int().min(1).default(1), size: z.coerce.number().int().min(1).max(5000).default(10) });
const newBookingSchema = z.object({
  channel: z.enum(['WHATSAPP', 'PHONE', 'WALK_IN', 'ADMIN', 'OTHER']), customerId: z.uuid('Elige un cliente'), spaceId: z.uuid(), date: zDate, start: zMinute, minutes: zMinutes,
  price: zMoney.optional(), payment: z.object({ amount: zMoney, method: z.enum(['CARD', 'TRANSFER', 'CASH', 'OTHER']) }).optional(),
});
const paySchema = z.object({ amount: zMoney, method: z.enum(['CARD', 'TRANSFER', 'CASH', 'OTHER']), note: z.string().trim().max(200).optional() });
const refundSchema = z.object({ amount: zMoney, reason: z.string().trim().min(3, 'Elige un motivo').max(120) });
const cancelSchema = z.object({ reason: z.string().trim().max(120).optional(), refund: z.enum(['ALL', 'NONE', 'POLICY']).default('POLICY') });
const moveSchema = z.object({ date: zDate, start: zMinute, end: zMinute, spaceIds: z.array(z.uuid()).min(1).max(12), notify: z.boolean().default(true) });
const customerSchema = z.object({ name: zName, phone: zPhone, email: z.union([z.literal(''), zEmail]).optional(), notes: z.string().trim().max(500).optional() });

@Controller('orgs/:orgId/facilities/:facilityId')
@OrgAccess('bookings.manage')
export class DayController {
  constructor(private db: Db, private cal: Calendar, private bookings: Bookings, private track: Track) {}

  private day(f: Facility, from: string, days = 1): Prisma.BookingWhereInput {
    return { facilityId: f.id, status: VISIBLE, startAt: { gte: toInstant(from, 0, f.timezone), lt: toInstant(addDays(from, days), 0, f.timezone) } };
  }

  @Get('dashboard')
  async dashboard(@Fac() fac: Facility) {
    const f = await this.cal.facility({ id: fac.id }), z = f.timezone, now = new Date(), today = localDate(now, z), minute = minuteOf(now, z);
    const [rows, pending, busy] = await Promise.all([
      this.db.booking.findMany({ where: this.day(fac, today), include: bookingInclude, orderBy: { startAt: 'asc' } }),
      this.db.booking.findMany({ where: { facilityId: f.id, status: 'PENDING', endAt: { gt: now } }, include: bookingInclude, orderBy: { startAt: 'asc' }, take: 5 }),
      this.cal.busy(f.spaces.map((s) => s.id), today, z),
    ]);
    const active = rows.filter((b) => b.status !== 'CANCELLED');
    const open = f.spaces.filter((s) => s.active).map((s) => ({ s, o: this.cal.opening(f, s.id, today), list: busy.get(s.id)! }));
    const len = (l: Interval[]) => l.reduce((t, i) => t + i.end - i.start, 0);
    const available = open.reduce((t, x) => t + (x.o ? x.o.end - x.o.start : 0) - len(x.list.filter((b) => b.blockoutId)), 0);
    const used = open.reduce((t, x) => t + len(x.list.filter((b) => b.bookingId)), 0);
    const total = active.reduce((t, b) => t + cents(b.total), 0), paid = active.reduce((t, b) => t + cents(b.paid), 0);
    return {
      now, date: today, minute, count: active.length, pendingToday: active.filter((b) => b.status === 'PENDING').length,
      usedHours: used / 60, availableHours: Math.max(0, available) / 60, occupancy: available > 0 ? Math.round((used / available) * 100) : 0,
      total: total / 100, paid: paid / 100, due: active.reduce((t, b) => t + Math.max(0, cents(b.total) - cents(b.paid)), 0) / 100,
      pending: pending.map(bookingDto),
      next: active.filter((b) => b.status === 'CONFIRMED' && b.startAt > now).slice(0, 6).map(bookingDto),
      courts: open.map(({ s, o, list }) => {
        const cur = list.find((b) => b.start <= minute && b.end > minute), nxt = list.find((b) => b.start > minute);
        const closed = !o || minute >= o.end || minute < o.start;
        return { ...spaceDto(s), closed, name2: cur?.name ?? null, blocked: !!cur?.blockoutId, until: cur ? cur.end : (nxt?.start ?? o?.end ?? 0), opensAt: o && minute < o.start ? o.start : null };
      }),
      week: f.specialHours.filter((s) => s.date >= today && s.date <= addDays(today, 7)).sort((a, b) => a.date.localeCompare(b.date)).map((s) => ({ date: s.date, name: s.name, closed: s.closed, openMin: s.openMin, closeMin: s.closeMin })),
    };
  }

  @Get('pending-count')
  async pendingCount(@Fac() f: Facility) { return { count: await this.db.booking.count({ where: { facilityId: f.id, status: 'PENDING', endAt: { gt: new Date() } } }) }; }

  @Get('calendar')
  async calendar(@Fac() fac: Facility, @Query('from', new Z(zDate)) from: string, @Query('days') n?: string) {
    const f = await this.cal.facility({ id: fac.id }), days = Math.min(7, Math.max(1, Number(n) || 1)), z = f.timezone, now = new Date();
    const ids = f.spaces.map((s) => s.id), start = toInstant(from, 0, z), end = toInstant(addDays(from, days), 0, z);
    const occ = await this.db.spaceOccupancy.findMany({ where: { spaceId: { in: ids }, startAt: { lt: end }, endAt: { gt: start } }, orderBy: { startAt: 'asc' }, include: { blockout: true, bookingItem: { include: { booking: { include: { customer: true } } } } } });
    const dates = dateRange(from, addDays(from, days - 1));
    const items = occ.flatMap((o) => {
      const b = o.bookingItem?.booking;
      if (b?.status === 'HOLD' && b.holdExpiresAt! < now) return [];
      // Un bloqueo de varios días se parte en un tramo por fecha.
      return dates.flatMap((date) => {
        const s = Math.max(0, minuteOf(o.startAt, z, date)), e = Math.min(1440, minuteOf(o.endAt, z, date));
        if (e <= 0 || s >= 1440 || e <= s) return [];
        return [{ id: b?.id ?? o.blockoutId!, kind: b ? 'booking' : 'block', spaceId: o.spaceId, date, start: s, end: e, name: b ? (b.customer?.name ?? 'Reservando en línea') : o.blockout!.reason, channel: b?.channel ?? null, status: b ? liveStatus(b) : 'BLOCKED' }];
      });
    });
    return {
      today: localDate(now, z), minute: minuteOf(now, z), spaces: f.spaces.filter((s) => s.active || items.some((i) => i.spaceId === s.id)).map(spaceDto), items,
      days: dates.map((date) => ({ date, special: f.specialHours.find((s) => s.date === date)?.name ?? null, hours: Object.fromEntries(f.spaces.map((s) => { const o = this.cal.opening(f, s.id, date); return [s.id, o && { start: o.start, end: o.end }]; })) })),
    };
  }

  /** Revisión inmediata de «Nueva reserva»: libre con precio, o quién la ocupa y qué más hay. */
  @Get('check')
  async check(@Fac() fac: Facility, @Query(new Z(checkSchema)) q: z.infer<typeof checkSchema>) {
    const f = await this.cal.facility({ id: fac.id }), s = found(f.spaces.find((x) => x.id === q.spaceId)), slot = { start: q.start, end: q.start + q.minutes };
    const open = this.cal.opening(f, s.id, q.date), busy = (await this.cal.busy([s.id], q.date, f.timezone)).get(s.id)!;
    const p = this.cal.price(f, s, q.date, slot), hit = busy.find((b) => b.start < slot.end && slot.start < b.end);
    const inside = !!open && slot.start >= open.start && slot.end <= open.end;
    const free = inside && !hit;
    return {
      free, total: dollars(p.cents), label: [...new Set(p.parts.map((x) => x.label))].join(' y '), conflict: hit ? { name: hit.name, start: hit.start, end: hit.end, block: !!hit.blockoutId } : null,
      closed: !inside ? { open: open?.start ?? null, close: open?.end ?? null } : null, suggestions: free ? [] : await this.cal.suggestions(f, s, q.date, slot),
    };
  }

  @Get('bookings')
  async list(@Fac() f: Facility, @Query(new Z(listSchema)) q: z.infer<typeof listSchema>) {
    const num = q.q?.match(/^(?:cn-?)?(\d{3,})$/i)?.[1];
    const digits = q.q?.replace(/\D/g, '').replace(/^0/, '');
    const where: Prisma.BookingWhereInput = q.q
      ? { facilityId: f.id, status: VISIBLE, OR: [{ customer: { name: { contains: q.q, mode: 'insensitive' } } }, ...(digits && digits.length >= 4 ? [{ customer: { phone: { contains: digits } } }] : []), ...(num && num.length < 9 ? [{ number: Number(num) }] : [])] }
      : this.day(f, q.date ?? localDate(new Date(), f.timezone));
    const rows = (await this.db.booking.findMany({ where, include: bookingInclude, orderBy: [{ startAt: 'desc' }, { number: 'asc' }], take: q.q ? 300 : undefined })).map(bookingDto);
    const counts: Record<string, number> = { ALL: rows.length };
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    const list = q.status === 'ALL' ? rows : rows.filter((r) => r.status === q.status);
    return { counts, total: list.length, page: q.page, rows: list.slice((q.page - 1) * q.size, q.page * q.size) };
  }

  @Post('bookings')
  async create(@Fac() fac: Facility, @Org() org: OrgCtx, @Me() me: AuthUser, @Body(new Z(newBookingSchema)) b: z.infer<typeof newBookingSchema>, @Req() req: Request) {
    const f = await this.cal.facility({ id: fac.id });
    found(await this.db.customer.findFirst({ where: { id: b.customerId, orgId: org.orgId } }), 'No encontramos ese cliente');
    const s = found(f.spaces.find((x) => x.id === b.spaceId)), end = b.start + b.minutes;
    const total = b.price ?? this.cal.price(f, s, b.date, { start: b.start, end }).cents;
    if (b.payment && (b.payment.amount <= 0 || b.payment.amount > total)) throw new BadRequestException({ message: 'El pago no puede superar el precio', field: 'amount' });
    try {
      const id = await this.bookings.create({ facility: f, spaceIds: [b.spaceId], date: b.date, start: b.start, end, channel: b.channel, status: 'CONFIRMED', customerId: b.customerId, actor: me, totalCents: b.price, online: false });
      if (b.payment) await this.bookings.pay({ id }, me, { cents: b.payment.amount, method: b.payment.method });
      return { id };
    } catch (e) {
      if (e instanceof SlotTakenError) void this.track.event('CONFLICT', visitor(req), me.id, f.id);
      throw e;
    }
  }

  @Get('payments')
  async payments(@Fac() f: Facility, @Query('tab') tab = 'RECEIVED', @Query('date') d?: string) {
    const today = localDate(new Date(), f.timezone), date = zDate.safeParse(d).success ? d! : today, month = `${today.slice(0, 7)}-01`;
    const [rows, validate, refunds] = await Promise.all([
      this.db.booking.findMany({ where: { ...this.day(f, date), status: { notIn: ['HOLD', 'EXPIRED', 'CANCELLED'] } }, include: bookingInclude, orderBy: { startAt: 'desc' } }),
      this.db.payment.findMany({ where: { status: 'PENDING_VALIDATION', booking: { facilityId: f.id, status: { notIn: ['CANCELLED', 'EXPIRED'] } } }, include: { booking: { include: bookingInclude } }, orderBy: { createdAt: 'asc' } }),
      this.db.refund.findMany({ where: { booking: { facilityId: f.id }, createdAt: { gte: toInstant(month, 0, f.timezone) } }, include: { payment: true, booking: { include: bookingInclude } }, orderBy: { createdAt: 'desc' } }),
    ]);
    const row = (b: (typeof rows)[number]) => { const x = bookingDto(b); return { bookingId: b.id, code: x.code, date: x.date, start: x.start, customer: x.customer?.name ?? '', spaces: x.spaces.map((s) => s.name).join(', ') }; };
    const received = rows.flatMap((b) => b.payments.filter((p) => p.status === 'PAID').map((p) => ({ ...row(b), id: p.id, amount: Number(p.amount), method: p.method, concept: cents(p.amount) >= cents(b.total) ? 'FULL' : cents(p.amount) < cents(b.total) && b.payments[0].id === p.id ? 'DEPOSIT' : 'BALANCE', at: p.createdAt })));
    const due = rows.filter((b) => cents(b.total) > cents(b.paid)).map((b) => ({ ...row(b), id: b.id, amount: (cents(b.total) - cents(b.paid)) / 100, status: payStatus(b) }));
    return {
      date, summary: { paid: rows.reduce((t, b) => t + cents(b.paid), 0) / 100, payments: received.length, due: due.reduce((t, x) => t + cents(x.amount), 0) / 100, dueCount: due.length, refunded: refunds.reduce((t, r) => t + cents(r.amount), 0) / 100, refunds: refunds.length, validate: validate.length },
      rows: tab === 'DUE' ? due
        : tab === 'VALIDATE' ? validate.map((p) => ({ ...row(p.booking), id: p.id, amount: Number(p.amount), method: p.method, at: p.createdAt }))
        : tab === 'REFUNDS' ? refunds.map((r) => ({ ...row(r.booking), id: r.id, amount: Number(r.amount), method: r.payment.method, reason: r.reason, at: r.createdAt })) : received,
    };
  }
}

@Controller('orgs/:orgId')
@OrgAccess('bookings.manage')
export class BookingController {
  constructor(private db: Db, private bookings: Bookings) {}
  private where = (o: OrgCtx, id: string): Prisma.BookingWhereInput => ({ id, orgId: o.orgId, status: VISIBLE, ...facilityScope(o) });

  @Get('bookings/:id')
  async one(@Org() o: OrgCtx, @Param('id') id: string) {
    const b = found(await this.db.booking.findFirst({ where: this.where(o, id), include: { ...bookingInclude, events: { orderBy: { createdAt: 'asc' } } } }), 'No encontramos esa reserva');
    return { ...bookingDto(b), ...paymentsDto(b), events: b.events, cancelHours: FREE_CANCEL_HOURS[b.cancelPolicy] };
  }
  @Post('bookings/:id/confirm') @HttpCode(200)
  async confirm(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser) { return { id: await this.bookings.confirm(this.where(o, id), me) }; }
  /** Rechazar solo aplica a reservas por confirmar y devuelve lo pagado. */
  @Post('bookings/:id/reject') @HttpCode(200)
  async reject(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser) {
    const w = { ...this.where(o, id), status: 'PENDING' as const };
    return this.bookings.cancel(w, me, { reason: 'El complejo no pudo confirmar', refund: 'ALL', byTeam: true });
  }
  @Post('bookings/:id/cancel') @HttpCode(200) @Need('bookings.cancel')
  cancel(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser, @Body(new Z(cancelSchema)) b: z.infer<typeof cancelSchema>) { return this.bookings.cancel(this.where(o, id), me, { ...b, byTeam: true }); }
  @Post('bookings/:id/arrived') @HttpCode(204)
  arrived(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser) { return this.bookings.arrive(this.where(o, id), me, true); }
  @Post('bookings/:id/no-show') @HttpCode(204)
  noShow(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser) { return this.bookings.arrive(this.where(o, id), me, false); }
  @Post('bookings/:id/payments') @HttpCode(200) @Need('payments.register')
  async pay(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser, @Body(new Z(paySchema)) b: z.infer<typeof paySchema>) { return { id: await this.bookings.pay(this.where(o, id), me, { cents: b.amount, method: b.method, note: b.note }) }; }
  @Post('bookings/:id/refunds') @HttpCode(200) @Need('bookings.cancel')
  async refund(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser, @Body(new Z(refundSchema)) b: z.infer<typeof refundSchema>) { return { id: await this.bookings.refund(this.where(o, id), me, b.amount, b.reason) }; }
  @Get('bookings/:id/options')
  async options(@Org() o: OrgCtx, @Param('id') id: string, @Query('date', new Z(zDate)) date: string, @Query('minutes', new Z(zMinutes)) minutes: number, @Query('start') start?: string) { return this.bookings.rescheduleOptions(await this.bookings.get(this.where(o, id)), date, minutes, true, start ? Number(start) || 0 : undefined); }
  @Patch('bookings/:id/schedule')
  async move(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser, @Body(new Z(moveSchema)) b: z.infer<typeof moveSchema>) { return { id: await this.bookings.reschedule(this.where(o, id), me, { ...b, byTeam: true }) }; }
  @Post('payments/:id/validate') @HttpCode(200) @Need('payments.register')
  async validate(@Org() o: OrgCtx, @Param('id') id: string, @Me() me: AuthUser, @Body(new Z(z.object({ ok: z.boolean() }))) b: { ok: boolean }) { return { id: await this.bookings.validateTransfer(o.orgId, id, me, b.ok, o.facilityIds) }; }

  // ───── Clientes ─────

  @Get('customers')
  async customers(@Org() o: OrgCtx, @Query('q') q = '', @Query('filter') filter = 'ALL', @Query('page') page = '1') {
    type Row = { id: string; name: string; phone: string | null; linked: boolean; bookings: number; last: Date | null; spent: number; debt: number };
    const rows = await this.db.$queryRaw<Row[]>`
      select c.id, c.name, c.phone, (c."userId" is not null) as linked,
        count(b.id) filter (where b.status in ('PENDING','CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW'))::int as bookings,
        max(b."startAt") filter (where b.status in ('CONFIRMED','IN_PLAY','COMPLETED') and b."startAt" <= now()) as last,
        coalesce(sum(b.paid), 0)::float as spent,
        coalesce(sum(b.total - b.paid) filter (where b.status in ('CONFIRMED','IN_PLAY','COMPLETED') and b."endAt" < now()), 0)::float as debt
      from customers c left join bookings b on b."customerId" = c.id
      where c."orgId" = ${o.orgId}::uuid group by c.id`;
    const text = q.trim().toLowerCase(), digits = q.replace(/\D/g, '').replace(/^0/, ''), old = Date.now() - 60 * 86400_000;
    const hit = rows.filter((r) => !text || r.name.toLowerCase().includes(text) || (digits.length >= 3 && r.phone?.includes(digits)));
    const tests: Record<string, (r: Row) => boolean> = { ALL: () => true, FREQUENT: (r) => r.bookings >= 5, DEBT: (r) => r.debt > 0, AWAY: (r) => !!r.last && r.last.getTime() < old };
    const list = hit.filter(tests[filter] ?? tests.ALL).sort((a, b) => (b.last?.getTime() ?? 0) - (a.last?.getTime() ?? 0) || b.spent - a.spent), p = Math.max(1, Number(page) || 1);
    return { counts: Object.fromEntries(Object.entries(tests).map(([k, t]) => [k, hit.filter(t).length])), total: list.length, page: p, rows: list.slice((p - 1) * 10, p * 10) };
  }

  /** Vincula solo por correo ya verificado; el celular no prueba identidad. */
  private async linkData(email?: string) {
    if (!email) return {};
    const u = await this.db.user.findFirst({ where: { email, emailVerifiedAt: { not: null } } });
    return u ? { userId: u.id, linkedAt: new Date() } : {};
  }
  @Post('customers')
  async createCustomer(@Org() o: OrgCtx, @Body(new Z(customerSchema)) b: z.infer<typeof customerSchema>) {
    const dup = await this.db.customer.findFirst({ where: { orgId: o.orgId, phone: b.phone } });
    if (dup) throw new BadRequestException({ message: `Ese celular ya es de ${dup.name}`, field: 'phone' });
    return this.db.customer.create({ data: { orgId: o.orgId, name: b.name, phone: b.phone, email: b.email || null, notes: b.notes || null, ...(await this.linkData(b.email)) } });
  }
  @Get('customers/:id')
  async customer(@Org() o: OrgCtx, @Param('id') id: string) {
    const c = found(await this.db.customer.findFirst({ where: { id, orgId: o.orgId } }), 'No encontramos ese cliente');
    const all = await this.db.booking.findMany({ where: { customerId: id, orgId: o.orgId, status: VISIBLE, ...facilityScope(o) }, include: bookingInclude, orderBy: { startAt: 'desc' } });
    const rows = all.map(bookingDto), noShow = rows.filter((r) => r.status === 'NO_SHOW'), now = new Date();
    return {
      id: c.id, name: c.name, phone: c.phone, email: c.email, notes: c.notes, linkedAt: c.linkedAt, linked: !!c.userId,
      bookings: rows.filter((r) => r.status !== 'CANCELLED').length, since: all.length ? rows[rows.length - 1].date : null, spent: all.reduce((t, b) => t + cents(b.paid), 0) / 100,
      noShows: noShow.length, lastNoShow: noShow[0]?.date ?? null, debt: all.filter((b) => (SOLD as readonly string[]).includes(b.status) && b.status !== 'NO_SHOW' && b.endAt < now).reduce((t, b) => t + Math.max(0, cents(b.total) - cents(b.paid)), 0) / 100,
      history: rows.slice(0, 20).map((r) => ({ id: r.id, date: r.date, start: r.start, spaces: r.spaces.map((s) => s.name).join(', '), channel: r.channel, status: r.status, total: r.status === 'CANCELLED' ? r.paid : r.total })),
    };
  }
  @Patch('customers/:id')
  async updateCustomer(@Org() o: OrgCtx, @Param('id') id: string, @Body(new Z(customerSchema.partial())) b: Partial<z.infer<typeof customerSchema>>) {
    const c = found(await this.db.customer.findFirst({ where: { id, orgId: o.orgId } }), 'No encontramos ese cliente');
    await this.db.customer.update({ where: { id }, data: { ...b, email: b.email === '' ? null : b.email, ...(c.userId ? {} : await this.linkData(b.email)) } });
    return { id };
  }
}

@Module({ controllers: [DayController, BookingController] })
export class PanelOpsModule {}
export { code, isFree, mergeIntervals, normalizePhone };
