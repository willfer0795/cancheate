/**
 * Motor de reservas: calendario único, precios, cobros, comisiones y cambios de estado.
 * Todos los canales (web, app, WhatsApp, teléfono, presencial) pasan por aquí.
 */
import { BadRequestException, Global, Injectable, Module, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Booking, BookingStatus, Channel, PaymentMethod, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Audit, AuthUser, config, Db, found, isOverlapError, queueSpaces, Settings, SlotTakenError, Tx } from '../core/core';
import {
  cents, dayName, dollars, freeCancelUntil, freeStarts, hhmm, Interval, isFree, liveStatus, localDate, MIN_MINUTES, minuteOf, ONLINE, openingFor, overlaps,
  percentOf, pickCommissionRule, quote, Rule, shortDate, toInstant, usd, weekdayOf,
} from '../core/domain';
import { Notifier } from './notifications';

// ───── Pasarela ─────

export abstract class PaymentGateway {
  abstract readonly name: string;
  abstract charge(o: { token: string; cents: number; key: string }): Promise<{ ref: string; last4: string }>;
  abstract refund(o: { ref: string; cents: number; key: string }): Promise<{ ref: string }>;
}
/** Pasarela de prueba: acepta solo tokens de tarjetas de prueba. Nunca recibe números de tarjeta. */
@Injectable()
export class SandboxGateway extends PaymentGateway {
  readonly name = 'sandbox';
  async charge(o: { token: string; cents: number; key: string }) {
    if (config.paymentProvider !== 'sandbox') throw new ServiceUnavailableException('El pago con tarjeta aún no está disponible. Usa transferencia.');
    const m = /^tok_test_(ok|declined)_(\d{4})$/.exec(o.token);
    if (!m) throw new BadRequestException('Revisa los datos de la tarjeta');
    if (m[1] === 'declined') throw new UnprocessableEntityException({ message: 'Tu banco rechazó la tarjeta. Prueba con otra.', code: 'CARD_DECLINED' });
    return { ref: `sbx_${randomUUID()}`, last4: m[2] };
  }
  async refund() { return { ref: `sbx_rf_${randomUUID()}` }; }
}

// ───── Calendario ─────

export const facilityInclude = {
  org: true, hours: true, specialHours: true,
  images: { orderBy: { sort: 'asc' } },
  spaces: { where: { archived: false }, orderBy: [{ sort: 'asc' }, { name: 'asc' }], include: { type: true, attributes: { include: { attribute: true } } } },
  priceRules: { orderBy: { sort: 'asc' }, include: { spaces: true } },
} satisfies Prisma.FacilityInclude;
export type FullFacility = Prisma.FacilityGetPayload<{ include: typeof facilityInclude }>;
export type FullSpace = FullFacility['spaces'][number];

export function spaceDto(s: { id: string; name: string; type: { id: string; name: string; players: number }; attributes?: { boolValue: boolean | null; attribute: { key: string } }[] }) {
  const flag = (k: string) => !!s.attributes?.find((a) => a.attribute.key === k)?.boolValue;
  return { id: s.id, name: s.name, type: s.type.name, typeId: s.type.id, covered: flag('techada'), lighting: flag('iluminacion'), bibs: flag('petos'), art: s.type.players > 10 ? 'blue' : 'green' };
}

@Injectable()
export class Calendar {
  constructor(private db: Db) {}

  async facility(where: { id: string } | { slug: string }, tx: Tx = this.db): Promise<FullFacility> {
    return found(await tx.facility.findUnique({ where, include: facilityInclude }), 'No encontramos esa instalación');
  }
  /** Con `standard` se ignoran las tarifas especiales. */
  rules(f: FullFacility, spaceId: string, standard = false): Rule[] {
    return f.priceRules.filter((r) => (!standard || r.standard) && r.spaces.some((s) => s.spaceId === spaceId))
      .map((r) => ({ name: r.name, weekdays: r.weekdays, startMin: r.startMin, endMin: r.endMin, cents: cents(r.price), sort: r.sort }));
  }
  opening = (f: FullFacility, spaceId: string | null, date: string) => openingFor(spaceId, date, f.hours, f.specialHours);
  price = (f: FullFacility, s: FullSpace, date: string, slot: Interval) => quote(cents(s.basePrice), this.rules(f, s.id), weekdayOf(date), slot);

  /** Ocupaciones por cancha en minutos locales del día pedido. */
  async busy(spaceIds: string[], date: string, zone: string, opts: { days?: number; ignoreBooking?: string } = {}, tx: Tx = this.db) {
    const from = toInstant(date, 0, zone), to = toInstant(date, 1440 * (opts.days ?? 1), zone), now = new Date();
    const rows = await tx.spaceOccupancy.findMany({
      where: { spaceId: { in: spaceIds }, startAt: { lt: to }, endAt: { gt: from } }, orderBy: { startAt: 'asc' },
      include: { bookingItem: { select: { booking: { select: { id: true, status: true, holdExpiresAt: true, customer: { select: { name: true } } } } } }, blockout: { select: { id: true, reason: true } } },
    });
    const out = new Map<string, (Interval & { name: string; bookingId?: string; blockoutId?: string })[]>(spaceIds.map((id) => [id, []]));
    for (const r of rows) {
      const b = r.bookingItem?.booking;
      if (b && (b.id === opts.ignoreBooking || (b.status === 'HOLD' && b.holdExpiresAt! < now))) continue;
      out.get(r.spaceId)!.push({ start: minuteOf(r.startAt, zone, date), end: minuteOf(r.endAt, zone, date), name: b ? (b.customer?.name ?? 'Reserva en curso') : r.blockout!.reason, bookingId: b?.id, blockoutId: r.blockout?.id });
    }
    return out;
  }

  /** Minuto a partir del cual aún se puede reservar ese día. */
  firstMinute(date: string, zone: string): number {
    const today = localDate(new Date(), zone);
    return date > today ? 0 : date < today ? 1441 : minuteOf(new Date(), zone);
  }

  /** Alternativas cercanas para la pantalla «Horario ocupado». */
  async suggestions(f: FullFacility, space: FullSpace, date: string, slot: Interval) {
    const len = slot.end - slot.start;
    const peers = f.spaces.filter((s) => s.active && s.spaceTypeId === space.spaceTypeId);
    const busy = await this.busy(peers.map((s) => s.id), date, f.timezone);
    const from = this.firstMinute(date, f.timezone);
    const all = peers.flatMap((s) => freeStarts(this.opening(f, s.id, date), busy.get(s.id)!, len, from).map((start) => ({ s, start, gap: start - slot.start })));
    const score = (o: (typeof all)[number]) => Math.abs(o.gap) + (o.s.id === space.id ? 0 : o.gap === 0 ? 0 : 200);
    return all.sort((a, b) => score(a) - score(b)).slice(0, 3).map(({ s, start, gap }) => ({
      spaceId: s.id, name: s.name, start, end: start + len, total: dollars(this.price(f, s, date, { start, end: start + len }).cents),
      hint: gap === 0 ? `${s.type.name}, misma hora` : gapLabel(gap),
    }));
  }
}
const HOURS = ['', 'Una hora', 'Dos horas', 'Tres horas', 'Cuatro horas', 'Cinco horas', 'Seis horas'];
export const gapLabel = (gap: number) => {
  const a = Math.abs(gap), h = a % 60 ? `${Math.floor(a / 60) ? `${Math.floor(a / 60)} h ` : ''}30 min` : (HOURS[a / 60] ?? `${a / 60} horas`);
  return `${h} ${gap < 0 ? 'antes' : 'después'}`;
};

// ───── Reservas ─────

export const bookingInclude = {
  customer: true, facility: { select: { id: true, name: true, slug: true, address: true, reference: true, sector: true, city: true, phone: true, timezone: true, lat: true, lng: true, images: { take: 1, orderBy: { sort: 'asc' } } } },
  items: { include: { space: { include: { type: true, attributes: { include: { attribute: true } } } } } },
  payments: { orderBy: { createdAt: 'asc' } }, refunds: { orderBy: { createdAt: 'asc' } }, commission: true,
} satisfies Prisma.BookingInclude;
export type FullBooking = Prisma.BookingGetPayload<{ include: typeof bookingInclude }>;

export const code = (n: number) => `CN-${n}`;
export const METHOD: Record<PaymentMethod, string> = { CARD: 'Tarjeta', TRANSFER: 'Transferencia', CASH: 'Efectivo', OTHER: 'Otro' };
export const CHANNEL: Record<Channel, string> = { WEB: 'la web', MOBILE: 'la app', WHATSAPP: 'WhatsApp', PHONE: 'teléfono', WALK_IN: 'el complejo', ADMIN: 'el panel', OTHER: 'otro canal' };

export function payStatus(b: { total: unknown; paid: unknown; payments: { status: string }[] }) {
  if (cents(b.paid) >= cents(b.total)) return 'PAID';
  if (b.payments.some((p) => p.status === 'PENDING_VALIDATION')) return 'VALIDATING';
  return cents(b.paid) > 0 ? 'DEPOSIT' : 'DUE';
}

export function bookingDto(b: FullBooking) {
  const z = b.facility.timezone, date = localDate(b.startAt, z), start = minuteOf(b.startAt, z), end = minuteOf(b.endAt, z, date);
  const total = cents(b.total), paid = cents(b.paid);
  return {
    id: b.id, code: code(b.number), shareToken: b.shareToken, status: liveStatus(b), payStatus: payStatus(b), channel: b.channel,
    date, start, end, startAt: b.startAt, endAt: b.endAt, createdAt: b.createdAt, holdExpiresAt: b.holdExpiresAt,
    total: total / 100, paid: paid / 100, due: Math.max(0, total - paid) / 100, depositPercent: b.depositPercent, deposit: dollars(percentOf(total, b.depositPercent)),
    freeCancelUntil: b.freeCancelUntil, canCancelFree: b.freeCancelUntil > new Date(), cancelReason: b.cancelReason, message: b.message, arrivedAt: b.arrivedAt,
    facility: { ...b.facility, images: undefined, image: b.facility.images[0]?.url ?? 'scene:night' },
    customer: b.customer && { id: b.customer.id, name: b.customer.name, phone: b.customer.phone, linked: !!b.customer.userId },
    spaces: b.items.map((i) => ({ ...spaceDto(i.space), price: dollars(cents(i.price)), breakdown: i.breakdown as unknown as { minutes: number; rate: number; label: string }[] }))
      .sort((a, c) => a.name.localeCompare(c.name, 'es', { numeric: true })),
  };
}
export const paymentsDto = (b: FullBooking) => ({
  payments: b.payments.map((p) => ({ id: p.id, amount: dollars(cents(p.amount)), method: p.method, status: p.status, last4: p.cardLast4, note: p.note, createdAt: p.createdAt })),
  refunds: b.refunds.map((r) => ({ id: r.id, amount: dollars(cents(r.amount)), reason: r.reason, createdAt: r.createdAt })),
  commission: b.commission && { percent: Number(b.commission.percent), amount: b.commission.status === 'CANCELLED' ? 0 : dollars(cents(b.commission.amount)), status: b.commission.status },
});

export interface CreateInput {
  facility: FullFacility; spaceIds: string[]; date: string; start: number; end: number; channel: Channel;
  status: 'HOLD' | 'PENDING' | 'CONFIRMED'; customerId?: string; actor: AuthUser | null; holdMinutes?: number; message?: string; totalCents?: number; online: boolean;
}

@Injectable()
export class Bookings {
  constructor(private db: Db, private cal: Calendar, private gateway: PaymentGateway, private audit: Audit, private notify: Notifier, private settings: Settings) {}

  get = async (where: Prisma.BookingWhereInput, tx: Tx = this.db): Promise<FullBooking> => found(await tx.booking.findFirst({ where, include: bookingInclude }), 'No encontramos esa reserva');

  event = (tx: Tx, bookingId: string, type: string, title: string, detail?: string | null) => tx.bookingEvent.create({ data: { bookingId, type, title, detail } });

  /** Bloquea la fila para que dos operaciones sobre la misma reserva no se pisen. */
  private async lock(tx: Tx, id: string) { await tx.$queryRaw`select id from bookings where id = ${id}::uuid for update`; }

  private run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn, { timeout: 20_000, maxWait: 10_000 }).catch((e) => {
      if (isOverlapError(e) || /40P01|deadlock/i.test(String(e?.message))) throw new SlotTakenError();
      throw e;
    });
  }

  /** Comprueba reglas y devuelve el precio vigente. La base de datos tiene la última palabra sobre los solapes. */
  private check(f: FullFacility, spaceIds: string[], date: string, slot: Interval, online: boolean) {
    const spaces = [...new Set(spaceIds)].sort().map((id) => {
      const s = f.spaces.find((x) => x.id === id);
      if (!s) throw new BadRequestException('Esa cancha no pertenece a la instalación');
      if (!s.active) throw new BadRequestException(`${s.name} no recibe reservas nuevas`);
      return s;
    });
    if (!spaces.length) throw new BadRequestException('Elige al menos una cancha');
    const len = slot.end - slot.start;
    if (len <= 0) throw new BadRequestException('La hora de fin debe ser posterior al inicio');
    if (len < MIN_MINUTES) throw new BadRequestException('El mínimo para reservar es 1 hora');
    for (const s of spaces) {
      const open = this.cal.opening(f, s.id, date);
      if (!open || slot.start < open.start || slot.end > open.end) throw new BadRequestException(open ? `${s.name} abre de ${hhmm(open.start)} a ${hhmm(open.end)} ese día` : 'El complejo está cerrado ese día');
    }
    if (online) {
      if (slot.start < this.cal.firstMinute(date, f.timezone)) throw new BadRequestException('Esa hora ya pasó');
      const limit = localDate(new Date(Date.now() + f.org.maxAdvanceDays * 86400_000), f.timezone);
      if (date > limit) throw new BadRequestException(`Puedes reservar con hasta ${f.org.maxAdvanceDays} días de anticipación`);
    }
    return spaces.map((s) => ({ space: s, ...this.cal.price(f, s, date, slot) }));
  }

  /** Libera reservas temporales vencidas para que no estorben. */
  async releaseExpired(tx: Tx = this.db, spaceIds?: string[]) {
    const old = await tx.booking.findMany({ where: { status: 'HOLD', holdExpiresAt: { lt: new Date() }, ...(spaceIds ? { items: { some: { spaceId: { in: spaceIds } } } } : {}) }, select: { id: true } });
    for (const b of old) {
      const { count } = await tx.booking.updateMany({ where: { id: b.id, status: 'HOLD', holdExpiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
      if (count) await tx.spaceOccupancy.deleteMany({ where: { bookingItem: { bookingId: b.id } } });
    }
  }

  async create(i: CreateInput): Promise<string> {
    const f = i.facility, slot = { start: i.start, end: i.end };
    const priced = this.check(f, i.spaceIds, i.date, slot, i.online);
    if (i.totalCents != null && priced.length === 1) {
      priced[0].cents = i.totalCents;
      priced[0].parts = [{ minutes: i.end - i.start, rate: Math.round((i.totalCents * 60) / (i.end - i.start)), label: 'Precio acordado' }];
    }
    const startAt = toInstant(i.date, i.start, f.timezone), endAt = toInstant(i.date, i.end, f.timezone);
    return this.run(async (tx) => {
      await queueSpaces(tx, i.spaceIds);
      await this.releaseExpired(tx, i.spaceIds);
      const b = await tx.booking.create({
        data: {
          orgId: f.orgId, facilityId: f.id, customerId: i.customerId, createdById: i.actor?.id, channel: i.channel, status: i.status, startAt, endAt, message: i.message,
          total: dollars(priced.reduce((t, p) => t + p.cents, 0)), depositPercent: f.org.depositPercent, cancelPolicy: f.org.cancelPolicy,
          freeCancelUntil: freeCancelUntil(startAt, f.org.cancelPolicy), holdExpiresAt: i.status === 'HOLD' ? new Date(Date.now() + (i.holdMinutes ?? 10) * 60_000) : null,
        },
      });
      for (const p of priced) {
        await tx.bookingItem.create({ data: { bookingId: b.id, spaceId: p.space.id, price: dollars(p.cents), breakdown: p.parts.map((x) => ({ ...x, rate: x.rate / 100 })), occupancy: { create: { spaceId: p.space.id, startAt, endAt } } } });
      }
      if (i.status !== 'HOLD') await this.event(tx, b.id, 'CREATED', `Reserva creada desde ${CHANNEL[i.channel]}`, i.actor?.name);
      return b.id;
    });
  }

  /** Guarda el porcentaje vigente cuando se creó la reserva. Solo aplica a reservas del marketplace. */
  private async addCommission(tx: Tx, b: Booking) {
    if (!(ONLINE as readonly string[]).includes(b.channel)) return;
    const rule = pickCommissionRule(await tx.commissionRule.findMany({ where: { orgId: b.orgId } }), b.createdAt);
    const percent = rule ? Number(rule.percent) : Number((await this.settings.all()).defaultCommission);
    await tx.commission.create({ data: { bookingId: b.id, orgId: b.orgId, ruleId: rule?.id, base: b.total, percent, amount: dollars(percentOf(cents(b.total), percent)) } });
  }

  private async refreshPaid(tx: Tx, id: string) {
    const [p, r] = await Promise.all([
      tx.payment.aggregate({ where: { bookingId: id, status: 'PAID' }, _sum: { amount: true } }),
      tx.refund.aggregate({ where: { bookingId: id }, _sum: { amount: true } }),
    ]);
    return tx.booking.update({ where: { id }, data: { paid: dollars(cents(p._sum.amount) - cents(r._sum.amount)) } });
  }

  private paidTitle(b: Booking, c: number) {
    if (cents(b.paid) + c >= cents(b.total)) return cents(b.paid) > 0 ? 'Saldo recibido' : 'Pago total recibido';
    return cents(b.paid) > 0 ? 'Pago recibido' : 'Anticipo recibido';
  }

  /** Paso 2 del jugador: convierte la reserva temporal en definitiva. */
  async checkout(id: string, user: AuthUser, o: { option: 'DEPOSIT' | 'FULL'; method: 'CARD' | 'TRANSFER'; token?: string; name: string; phone: string; message?: string }) {
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id, createdById: user.id }, tx);
      if (b.status !== 'HOLD' || b.holdExpiresAt! < new Date()) throw new SlotTakenError('Se acabó el tiempo y soltamos la cancha. Elige la hora otra vez.', { code: 'HOLD_EXPIRED' });
      const org = found(await tx.organization.findUnique({ where: { id: b.orgId } }));
      const total = cents(b.total), amount = o.option === 'FULL' ? total : percentOf(total, b.depositPercent);

      let customer = await tx.customer.findFirst({ where: { orgId: b.orgId, userId: user.id } });
      customer = customer
        ? await tx.customer.update({ where: { id: customer.id }, data: { phone: customer.phone ?? o.phone } })
        : await tx.customer.create({ data: { orgId: b.orgId, userId: user.id, name: o.name, phone: o.phone, email: user.email, linkedAt: new Date() } });

      let paidNow = 0;
      await this.event(tx, id, 'CREATED', `Reserva creada desde ${CHANNEL[b.channel]}`, customer.name);
      if (amount > 0 && o.method === 'CARD') {
        const c = await this.gateway.charge({ token: o.token ?? '', cents: amount, key: `${id}:checkout` });
        await tx.payment.create({ data: { bookingId: id, amount: dollars(amount), method: 'CARD', status: 'PAID', collectedBy: org.collectMode, cardLast4: c.last4, providerRef: c.ref, createdById: user.id } });
        await this.event(tx, id, 'PAYMENT', `${this.paidTitle(b, amount)}, ${usd(amount)}`, 'Tarjeta');
        paidNow = amount;
      } else if (amount > 0) {
        await tx.payment.create({ data: { bookingId: id, amount: dollars(amount), method: 'TRANSFER', status: 'PENDING_VALIDATION', collectedBy: 'DIRECT', createdById: user.id } });
        await this.event(tx, id, 'PAYMENT_PENDING', `Transferencia por validar, ${usd(amount)}`, 'El complejo confirma cuando recibe el pago');
      }
      const status: BookingStatus = paidNow === amount && org.autoConfirm ? 'CONFIRMED' : 'PENDING';
      const saved = await tx.booking.update({ where: { id }, data: { status, holdExpiresAt: null, customerId: customer.id, message: o.message || null } });
      await this.refreshPaid(tx, id);
      await this.addCommission(tx, saved);
      if (status === 'CONFIRMED') await this.event(tx, id, 'CONFIRMED', 'Reserva confirmada', 'Automático');
      const d = bookingDto({ ...b, customer });
      const when = `${dayName(d.date)} ${shortDate(d.date)} a las ${hhmm(d.start)}`;
      await this.notify.user(user.id, status === 'CONFIRMED'
        ? { type: 'CONFIRMED', title: 'Tu reserva está confirmada', body: `${when} en ${b.facility.name}.`, link: `/reservas/${id}` }
        : { type: 'REVIEWING', title: o.method === 'TRANSFER' && amount ? 'Estamos revisando tu transferencia' : 'El complejo revisa tu reserva', body: `${b.facility.name} te confirmará el turno del ${when}.`, link: `/reservas/${id}` }, 'notifyChanges', tx);
      await this.notify.team(b.orgId, b.facilityId, o.method === 'TRANSFER' && amount ? 'notifyTransfer' : 'notifyNewBooking', { type: 'NEW_BOOKING', title: o.method === 'TRANSFER' && amount ? 'Transferencia por validar' : 'Reserva nueva', body: `${customer.name}, ${d.spaces.map((s) => s.name).join(', ')}, ${when}.`, link: `/panel/reservas/${id}` }, tx);
      return id;
    });
  }

  async dropHold(id: string, userId: string) {
    await this.run(async (tx) => {
      const { count } = await tx.booking.updateMany({ where: { id, createdById: userId, status: 'HOLD' }, data: { status: 'EXPIRED' } });
      if (count) await tx.spaceOccupancy.deleteMany({ where: { bookingItem: { bookingId: id } } });
    });
  }

  /** Registra un pago hecho en el complejo o cobra el saldo con tarjeta. */
  async pay(where: Prisma.BookingWhereInput, actor: AuthUser, o: { cents?: number; method: PaymentMethod; note?: string; token?: string; online?: boolean }) {
    const { id } = await this.get(where);
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id }, tx);
      if (['CANCELLED', 'EXPIRED', 'HOLD'].includes(b.status)) throw new BadRequestException('Esta reserva ya no admite pagos');
      const waiting = b.payments.filter((p) => p.status === 'PENDING_VALIDATION').reduce((t, p) => t + cents(p.amount), 0);
      const due = cents(b.total) - cents(b.paid) - waiting, amount = o.cents ?? due;
      if (due <= 0) throw new BadRequestException(waiting ? 'Primero valida la transferencia pendiente' : 'Esta reserva ya está pagada');
      if (amount <= 0 || amount > due) throw new BadRequestException(`El monto debe ser de hasta ${usd(due)}`);
      const org = found(await tx.organization.findUnique({ where: { id: b.orgId } }));
      const c = o.online ? await this.gateway.charge({ token: o.token ?? '', cents: amount, key: `${id}:${b.payments.length}` }) : null;
      await tx.payment.create({ data: { bookingId: id, amount: dollars(amount), method: o.method, status: 'PAID', collectedBy: o.online ? org.collectMode : 'DIRECT', cardLast4: c?.last4, providerRef: c?.ref, note: o.note || null, createdById: actor.id } });
      await this.event(tx, id, 'PAYMENT', `${this.paidTitle(b, amount)}, ${usd(amount)}`, METHOD[o.method]);
      await this.refreshPaid(tx, id);
      if (!o.online) await this.audit.log({ orgId: b.orgId, actor, category: 'PAYMENTS', icon: 'money', title: `${actor.name} registró un pago de ${usd(amount)}`, detail: `Reserva ${code(b.number)}, ${b.facility.name}` }, tx);
      return id;
    });
  }

  async validateTransfer(orgId: string, paymentId: string, actor: AuthUser, ok: boolean, facilityIds: string[] | null) {
    const p = found(await this.db.payment.findFirst({ where: { id: paymentId, booking: { orgId, ...(facilityIds ? { facilityId: { in: facilityIds } } : {}) } } }), 'No encontramos ese pago');
    return this.run(async (tx) => {
      await this.lock(tx, p.bookingId);
      const { count } = await tx.payment.updateMany({ where: { id: p.id, status: 'PENDING_VALIDATION' }, data: { status: ok ? 'PAID' : 'REJECTED' } });
      if (!count) throw new BadRequestException('Ese pago ya se revisó');
      const b = await this.get({ id: p.bookingId }, tx);
      await this.event(tx, b.id, ok ? 'PAYMENT' : 'PAYMENT_REJECTED', ok ? `Transferencia recibida, ${usd(cents(p.amount))}` : 'La transferencia no llegó', actor.name);
      await this.refreshPaid(tx, b.id);
      await this.audit.log({ orgId, actor, category: 'PAYMENTS', icon: 'bank', title: `${actor.name} ${ok ? 'validó' : 'rechazó'} una transferencia de ${usd(cents(p.amount))}`, detail: `Reserva ${code(b.number)}, ${b.facility.name}` }, tx);
      if (ok && b.status === 'PENDING') await this.confirmIn(tx, b, actor);
      else if (!ok && b.customer?.userId) await this.notify.user(b.customer.userId, { type: 'WARNING', title: 'No encontramos tu transferencia', body: `Habla con ${b.facility.name} para no perder tu turno.`, link: `/reservas/${b.id}` }, 'notifyChanges', tx);
      return b.id;
    });
  }

  private async confirmIn(tx: Tx, b: FullBooking, actor: AuthUser) {
    await tx.booking.update({ where: { id: b.id }, data: { status: 'CONFIRMED' } });
    await this.event(tx, b.id, 'CONFIRMED', 'Reserva confirmada', actor.name);
    if (b.customer?.userId) {
      const d = bookingDto(b);
      await this.notify.user(b.customer.userId, { type: 'CONFIRMED', title: 'Tu reserva está confirmada', body: `${dayName(d.date)} ${shortDate(d.date)} a las ${hhmm(d.start)} en ${b.facility.name}.`, link: `/reservas/${b.id}` }, 'notifyChanges', tx);
    }
  }

  async confirm(where: Prisma.BookingWhereInput, actor: AuthUser) {
    const { id } = await this.get(where);
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id }, tx);
      if (b.status !== 'PENDING') throw new BadRequestException('Esta reserva ya no está por confirmar');
      await this.confirmIn(tx, b, actor);
      return id;
    });
  }

  private async refundIn(tx: Tx, b: FullBooking, amount: number, reason: string, actor: AuthUser | null) {
    let left = amount;
    for (const p of [...b.payments].reverse()) {
      if (left <= 0 || p.status !== 'PAID') continue;
      const room = cents(p.amount) - b.refunds.filter((r) => r.paymentId === p.id).reduce((t, r) => t + cents(r.amount), 0);
      const part = Math.min(room, left);
      if (part <= 0) continue;
      const g = p.providerRef ? await this.gateway.refund({ ref: p.providerRef, cents: part, key: `${p.id}:${b.refunds.length}` }) : null;
      await tx.refund.create({ data: { bookingId: b.id, paymentId: p.id, amount: dollars(part), reason, providerRef: g?.ref, createdById: actor?.id } });
      left -= part;
    }
    if (left > 0) throw new BadRequestException('No puedes devolver más de lo que se pagó');
    await this.event(tx, b.id, 'REFUND', `Devolución de ${usd(amount)}`, reason);
    await this.refreshPaid(tx, b.id);
  }

  async refund(where: Prisma.BookingWhereInput, actor: AuthUser, amount: number, reason: string) {
    const { id } = await this.get(where);
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id }, tx);
      if (amount <= 0) throw new BadRequestException('Escribe cuánto vas a devolver');
      await this.refundIn(tx, b, amount, reason, actor);
      await this.audit.log({ orgId: b.orgId, actor, category: 'PAYMENTS', icon: 'arrow-u-up-left', title: `${actor.name} devolvió ${usd(amount)}`, detail: `Reserva ${code(b.number)}, ${b.facility.name}` }, tx);
      if (b.customer?.userId) await this.notify.user(b.customer.userId, { type: 'REFUND', title: `Te devolvimos ${usd(amount)}`, body: `Por tu reserva en ${b.facility.name}.`, link: `/reservas/${id}` }, 'notifyChanges', tx);
      return id;
    });
  }

  /** `refund`: según la política guardada en la reserva, todo o nada. */
  async cancel(where: Prisma.BookingWhereInput, actor: AuthUser, o: { reason?: string; refund: 'POLICY' | 'ALL' | 'NONE'; byTeam: boolean }) {
    const { id } = await this.get(where);
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id }, tx), now = new Date();
      if (!['PENDING', 'CONFIRMED', 'IN_PLAY'].includes(b.status)) throw new BadRequestException('Esta reserva ya no se puede cancelar');
      if (!o.byTeam && b.startAt <= now) throw new BadRequestException('El partido ya empezó');
      const paid = cents(b.paid);
      const back = o.refund === 'ALL' || (o.refund === 'POLICY' && b.freeCancelUntil > now) ? paid : 0;
      await tx.payment.updateMany({ where: { bookingId: id, status: 'PENDING_VALIDATION' }, data: { status: 'REJECTED' } });
      if (back) await this.refundIn(tx, b, back, o.reason || 'Reserva cancelada', actor);
      await tx.spaceOccupancy.deleteMany({ where: { bookingItem: { bookingId: id } } });
      await tx.booking.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: o.reason || null } });
      if (b.commission?.status === 'PENDING') {
        const kept = paid - back;
        await tx.commission.update({ where: { id: b.commission.id }, data: kept > 0 ? { base: dollars(kept), amount: dollars(percentOf(kept, Number(b.commission.percent))) } : { status: 'CANCELLED' } });
      }
      await this.event(tx, id, 'CANCELLED', 'Reserva cancelada', o.reason || actor.name);
      const d = bookingDto(b), when = `${dayName(d.date)} ${shortDate(d.date)} a las ${hhmm(d.start)}`;
      if (o.byTeam) {
        await this.audit.log({ orgId: b.orgId, actor, category: 'BOOKINGS', icon: 'x-circle', title: `${actor.name} canceló una reserva`, detail: `${code(b.number)}${o.reason ? `, motivo: ${o.reason.toLowerCase()}` : ''}` }, tx);
        if (b.customer?.userId) await this.notify.user(b.customer.userId, { type: 'CANCELLED', title: 'Cancelaron tu reserva', body: `${b.facility.name} canceló el turno del ${when}.${back ? ` Te devolvemos ${usd(back)}.` : ''}`, link: `/reservas/${id}` }, 'notifyChanges', tx);
      } else {
        await this.notify.team(b.orgId, b.facilityId, 'notifyCancellation', { type: 'CANCELLED', title: 'Reserva cancelada', body: `${b.customer?.name}, ${d.spaces.map((s) => s.name).join(', ')}, ${when}.`, link: `/panel/reservas/${id}` }, tx);
        if (back) await this.notify.user(actor.id, { type: 'REFUND', title: `Te devolvimos ${usd(back)}`, body: `Por la reserva cancelada en ${b.facility.name}.`, link: `/reservas/${id}` }, 'notifyChanges', tx);
      }
      return { refunded: dollars(back) };
    });
  }

  /** Opciones de «Cambiar horario»: primero lo libre, luego lo cercano que no cabe y por qué. */
  async rescheduleOptions(b: FullBooking, date: string, minutes: number, anySpace: boolean, wanted?: number) {
    const f = await this.cal.facility({ id: b.facilityId });
    const own = b.items.map((i) => i.spaceId), z = f.timezone;
    const typeIds = new Set(b.items.map((i) => i.space.spaceTypeId));
    const sets = anySpace && own.length === 1 ? f.spaces.filter((s) => s.active && typeIds.has(s.spaceTypeId)).map((s) => [s]) : [f.spaces.filter((s) => own.includes(s.id))];
    const ids = [...new Set(sets.flat().map((s) => s.id))];
    const busy = await this.cal.busy(ids, date, z, { ignoreBooking: b.id });
    const origin = minuteOf(b.startAt, z), sameDay = localDate(b.startAt, z) === date, from = this.cal.firstMinute(date, z), ref = wanted ?? origin; // se ordena por cercanía a la hora pedida
    const out: { spaceIds: string[]; name: string; start: number; end: number; free: boolean; hint: string; total: number }[] = [];
    for (const set of sets) {
      if (!set.length) continue;
      const opens = set.map((s) => this.cal.opening(f, s.id, date));
      if (opens.some((o) => !o)) continue;
      const open = { start: Math.max(...opens.map((o) => o!.start)), end: Math.min(...opens.map((o) => o!.end)) };
      const taken = set.flatMap((s) => busy.get(s.id)!);
      for (let s = Math.max(open.start, Math.ceil(from / 30) * 30); s + 60 <= open.end; s += 30) {
        const mine = set.length === own.length && set.every((x) => own.includes(x.id));
        if (sameDay && mine && s === origin && minutes === (b.endAt.getTime() - b.startAt.getTime()) / 60_000) continue;
        const slot = { start: s, end: s + minutes };
        const hit = taken.find((t) => overlaps(t, slot)), fits = slot.end <= open.end, free = !hit && fits;
        const room = Math.min(open.end, ...taken.filter((t) => t.end > s).map((t) => Math.max(t.start, s))) - s;
        if (!free && (room < 60 || s % 60)) { if (s % 60 || !hit || hit.start < s) continue; }
        out.push({
          spaceIds: set.map((x) => x.id), name: set.map((x) => x.name).join(', '), start: s, end: free ? slot.end : room >= 60 ? s + room : slot.end, free,
          hint: free ? (s === ref ? 'Misma hora' : `Empieza ${gapLabel(s - ref).toLowerCase()}`) : room >= 60 ? `Solo caben ${room} minutos` : hit ? `Choca con ${hit.name}` : 'Cierra antes',
          total: dollars(set.reduce((t, x) => t + this.cal.price(f, x, date, slot).cents, 0)),
        });
      }
    }
    const near = (o: (typeof out)[number]) => Math.abs(o.start - ref) + (own.includes(o.spaceIds[0]) ? 0 : 45);
    const sorted = out.sort((a, c) => near(a) - near(c));
    return [...sorted.filter((o) => o.free).slice(0, 8), ...sorted.filter((o) => !o.free).slice(0, 3)];
  }

  async reschedule(where: Prisma.BookingWhereInput, actor: AuthUser, o: { date: string; start: number; end: number; spaceIds: string[]; byTeam: boolean; notify?: boolean }) {
    const { id, facilityId } = await this.get(where);
    const f = await this.cal.facility({ id: facilityId });
    const priced = this.check(f, o.spaceIds, o.date, o, !o.byTeam);
    const startAt = toInstant(o.date, o.start, f.timezone), endAt = toInstant(o.date, o.end, f.timezone);
    return this.run(async (tx) => {
      await this.lock(tx, id);
      const b = await this.get({ id }, tx);
      if (!['PENDING', 'CONFIRMED'].includes(b.status) || (!o.byTeam && b.startAt <= new Date())) throw new BadRequestException('Esta reserva ya no se puede mover');
      if (!o.byTeam && b.freeCancelUntil < new Date()) throw new BadRequestException('El plazo para cambiar en línea ya pasó. Llama al complejo.');
      if (o.spaceIds.length !== b.items.length) throw new BadRequestException('La reserva debe conservar el número de canchas');
      const total = priced.reduce((t, p) => t + p.cents, 0);
      if (total < cents(b.paid)) throw new BadRequestException(`El horario nuevo cuesta ${usd(total)} y ya se pagó ${usd(cents(b.paid))}. Primero devuelve la diferencia.`);
      await queueSpaces(tx, o.spaceIds);
      await this.releaseExpired(tx, o.spaceIds);
      await tx.bookingItem.deleteMany({ where: { bookingId: id } }); // en cascada libera el calendario
      for (const p of priced) await tx.bookingItem.create({ data: { bookingId: id, spaceId: p.space.id, price: dollars(p.cents), breakdown: p.parts.map((x) => ({ ...x, rate: x.rate / 100 })), occupancy: { create: { spaceId: p.space.id, startAt, endAt } } } });
      await tx.booking.update({ where: { id }, data: { startAt, endAt, total: dollars(total), freeCancelUntil: freeCancelUntil(startAt, b.cancelPolicy), reminderSentAt: null } });
      if (b.commission?.status === 'PENDING') await tx.commission.update({ where: { id: b.commission.id }, data: { base: dollars(total), amount: dollars(percentOf(total, Number(b.commission.percent))) } });
      const was = bookingDto(b), text = `De ${shortDate(was.date)} ${hhmm(was.start)} a ${shortDate(o.date)} ${hhmm(o.start)}`;
      await this.event(tx, id, 'MOVED', 'Cambió el horario', text);
      if (o.byTeam) {
        await this.audit.log({ orgId: b.orgId, actor, category: 'BOOKINGS', icon: 'clock', title: `${actor.name} movió una reserva`, detail: `${code(b.number)}, ${text.toLowerCase()}` }, tx);
        if (o.notify && b.customer?.userId) await this.notify.user(b.customer.userId, { type: 'MOVED', title: 'Cambió la hora de tu reserva', body: `${b.facility.name} movió tu turno. ${text}.`, link: `/reservas/${id}` }, 'notifyChanges', tx);
      } else await this.notify.team(b.orgId, b.facilityId, 'notifyNewBooking', { type: 'MOVED', title: 'Cambio de horario', body: `${b.customer?.name}. ${text}.`, link: `/panel/reservas/${id}` }, tx);
      return id;
    });
  }

  async arrive(where: Prisma.BookingWhereInput, actor: AuthUser, came: boolean) {
    const b = await this.get(where), st = liveStatus(b);
    if (!['CONFIRMED', 'IN_PLAY', 'COMPLETED'].includes(st)) throw new BadRequestException('Primero confirma la reserva');
    if (!came && b.startAt > new Date()) throw new BadRequestException('El partido aún no empieza');
    await this.db.booking.update({ where: { id: b.id }, data: came ? { arrivedAt: new Date() } : { status: 'NO_SHOW', arrivedAt: null } });
    await this.event(this.db, b.id, came ? 'ARRIVED' : 'NO_SHOW', came ? 'Llegó el equipo' : 'No asistió', actor.name);
  }
}

@Global()
@Module({ providers: [Calendar, Bookings, { provide: PaymentGateway, useClass: SandboxGateway }], exports: [Calendar, Bookings, PaymentGateway] })
export class EngineModule {}
export { isFree };
