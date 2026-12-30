/** Tareas periódicas, medición de calidad del servicio y webhooks de pago. */
import { BadRequestException, CallHandler, Controller, ExecutionContext, HttpCode, Injectable, Logger, Module, NestInterceptor, OnModuleDestroy, OnModuleInit, Post, Req, UnauthorizedException } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { finalize, Observable } from 'rxjs';
import { config, Db, isOverlapError, Settings } from '../core/core';
import { addDays, cents, dollars, hhmm, localDate, minuteOf, toInstant, usd, weekdayOf } from '../core/domain';
import { Bookings } from './engine';
import { Notifier } from './notifications';
import { LATENCY_BUCKETS } from './reports';

const TZ = 'America/Guayaquil';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  count = 0; errors = 0; totalMs = 0; buckets = LATENCY_BUCKETS.map(() => 0);
  intercept(c: ExecutionContext, next: CallHandler): Observable<unknown> {
    const t = performance.now(), res = c.switchToHttp().getResponse();
    res.once('finish', () => {
      const ms = performance.now() - t;
      this.count++; this.totalMs += ms;
      if (res.statusCode >= 500) this.errors++;
      const i = LATENCY_BUCKETS.findIndex((b) => ms <= b);
      this.buckets[i < 0 ? this.buckets.length - 1 : i]++;
    });
    return next.handle().pipe(finalize(() => {}));
  }
  take() {
    const r = { count: this.count, errors: this.errors, totalMs: Math.round(this.totalMs), buckets: this.buckets };
    this.count = this.errors = this.totalMs = 0; this.buckets = LATENCY_BUCKETS.map(() => 0);
    return r;
  }
}

@Injectable()
export class Jobs implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Tareas');
  private timers: NodeJS.Timeout[] = [];
  constructor(private db: Db, private bookings: Bookings, private notify: Notifier, private settings: Settings, private metrics: MetricsInterceptor) {}

  onModuleInit() {
    if (process.env.JOBS === 'off') return;
    const every = (s: number, name: string, fn: () => Promise<unknown>) => {
      let running = false;
      const run = async () => { if (running) return; running = true; try { await fn(); } catch (e) { this.log.error(`${name}: ${(e as Error).message}`); } finally { running = false; } };
      this.timers.push(setInterval(run, s * 1000)); void run();
    };
    every(5, 'avisos', () => this.notify.flush());
    every(30, 'estados', () => this.sweep());
    every(60, 'recordatorios', () => this.reminders());
    every(60, 'calidad', () => this.saveMetrics());
    every(3600, 'liquidaciones', () => this.payouts());
    every(3600, 'suscripciones', () => this.renewals());
    every(1800, 'resumen diario', () => this.dailySummary());
  }
  onModuleDestroy() { this.timers.forEach(clearInterval); }

  /** Vence reservas temporales y avanza estados según la hora. */
  async sweep() {
    const now = new Date();
    await this.bookings.releaseExpired();
    await this.db.booking.updateMany({ where: { status: 'CONFIRMED', startAt: { lte: now }, endAt: { gt: now } }, data: { status: 'IN_PLAY' } });
    const done = await this.db.booking.findMany({ where: { status: { in: ['CONFIRMED', 'IN_PLAY'] }, endAt: { lte: now } }, select: { id: true, customer: { select: { userId: true } }, facility: { select: { name: true } } }, take: 200 });
    for (const b of done) {
      const { count } = await this.db.booking.updateMany({ where: { id: b.id, status: { in: ['CONFIRMED', 'IN_PLAY'] } }, data: { status: 'COMPLETED' } });
      if (count && b.customer?.userId) await this.notify.user(b.customer.userId, { type: 'REVIEW', title: '¿Cómo estuvo el partido?', body: `Deja una reseña de ${b.facility.name}.`, link: `/reservas?resena=${b.id}` }, 'notifyChanges');
    }
    // Lo que nadie confirmó antes del partido deja de ocupar el calendario; el dinero recibido queda para revisión del complejo.
    const stale = await this.db.booking.findMany({ where: { status: 'PENDING', paid: 0, endAt: { lte: now } }, select: { id: true } });
    for (const b of stale) {
      await this.db.$transaction([this.db.booking.update({ where: { id: b.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelReason: 'Sin confirmar a tiempo' } }), this.db.spaceOccupancy.deleteMany({ where: { bookingItem: { bookingId: b.id } } }), this.db.payment.updateMany({ where: { bookingId: b.id, status: 'PENDING_VALIDATION' }, data: { status: 'REJECTED' } }), this.db.commission.updateMany({ where: { bookingId: b.id, status: 'PENDING' }, data: { status: 'CANCELLED' } }), this.db.bookingEvent.create({ data: { bookingId: b.id, type: 'CANCELLED', title: 'Reserva cancelada', detail: 'Nadie la confirmó a tiempo' } })]);
    }
  }

  async reminders() {
    const hours = Number((await this.settings.all()).reminderHours), now = new Date();
    const rows = await this.db.booking.findMany({ where: { status: 'CONFIRMED', reminderSentAt: null, startAt: { gt: now, lte: new Date(now.getTime() + hours * 3600_000) }, customer: { userId: { not: null } } }, include: { customer: true, facility: true, items: { include: { space: true } } }, take: 200 });
    for (const b of rows) {
      const { count } = await this.db.booking.updateMany({ where: { id: b.id, reminderSentAt: null }, data: { reminderSentAt: now } });
      if (!count) continue;
      const due = cents(b.total) - cents(b.paid);
      await this.notify.user(b.customer!.userId!, { type: 'REMINDER', title: `Juegas a las ${hhmm(minuteOf(b.startAt, b.facility.timezone))}`, body: `${b.facility.name}, ${b.items.map((i) => i.space.name).join(', ')}.${due > 0 ? ` Falta pagar ${usd(due)}.` : ''}`, link: `/reservas/${b.id}` }, 'notifyReminder');
      await this.db.bookingEvent.create({ data: { bookingId: b.id, type: 'REMINDER', title: 'Recordatorio enviado', detail: 'Notificación' } });
    }
  }

  async saveMetrics() {
    const m = this.metrics.take(), hour = new Date(Math.floor(Date.now() / 3600_000) * 3600_000);
    const up = await this.db.$queryRaw`select 1`.then(() => 1, () => 0);
    const cur = await this.db.requestMetric.findUnique({ where: { hour } });
    const buckets = m.buckets.map((v, i) => v + (cur?.buckets[i] ?? 0));
    await this.db.requestMetric.upsert({ where: { hour }, create: { hour, ...m, checks: 1, upChecks: up }, update: { count: { increment: m.count }, errors: { increment: m.errors }, totalMs: { increment: m.totalMs }, buckets, checks: { increment: 1 }, upChecks: { increment: up } } });
  }

  /** Liquidación semanal (lunes a domingo): lo cobrado por Canchea menos comisiones y devoluciones. Se paga el lunes de la semana siguiente. */
  async payouts(today = localDate(new Date(), TZ)) {
    const monday = addDays(today, 1 - weekdayOf(today)), periodStart = addDays(monday, -7), periodEnd = addDays(monday, -1), payDate = addDays(monday, 7), end = toInstant(monday, 0, TZ);
    const orgs = await this.db.organization.findMany({ where: { payouts: { none: { periodStart } } }, select: { id: true } });
    for (const { id: orgId } of orgs) {
      const scope = { orgId, status: { notIn: ['HOLD', 'EXPIRED'] as ('HOLD' | 'EXPIRED')[] } };
      const [payments, refunds] = await Promise.all([
        this.db.payment.findMany({ where: { status: 'PAID', collectedBy: 'PLATFORM', createdAt: { lt: end }, payoutItem: null, booking: scope }, include: { booking: { include: { commission: { include: { payoutItem: true } } } } } }),
        this.db.refund.findMany({ where: { payment: { collectedBy: 'PLATFORM' }, createdAt: { lt: end }, payoutItem: null, booking: scope } }),
      ]);
      if (!payments.length && !refunds.length) continue;
      const comms = [...new Map(payments.map((p) => p.booking.commission).filter((c) => c != null && c.status === 'PENDING' && !c.payoutItem).map((c) => [c!.id, c!])).values()];
      const gross = payments.reduce((t, p) => t + cents(p.amount), 0) - refunds.reduce((t, r) => t + cents(r.amount), 0), commission = comms.reduce((t, c) => t + cents(c.amount), 0), net = gross - commission;
      if (net <= 0) continue; // queda pendiente para compensarse en la siguiente semana
      await this.db.$transaction(async (tx) => {
        await tx.payout.create({ data: { orgId, periodStart, periodEnd, payDate, gross: dollars(gross), commission: dollars(commission), net: dollars(net), items: { create: [...payments.map((p) => ({ paymentId: p.id, amount: p.amount })), ...refunds.map((r) => ({ refundId: r.id, amount: dollars(-cents(r.amount)) })), ...comms.map((c) => ({ commissionId: c.id, amount: dollars(-cents(c.amount)) }))] } } });
        await tx.commission.updateMany({ where: { id: { in: comms.map((c) => c.id) } }, data: { status: 'SETTLED' } });
      }).catch((e) => { if (!/P2002|Unique/.test(String(e.code ?? e.message))) throw e; });
    }
  }

  /** Emite la factura al renovar. El cobro recurrente depende de la pasarela que se elija, así que queda por cobrar. */
  async renewals() {
    const due = await this.db.subscription.findMany({ where: { status: { in: ['TRIAL', 'ACTIVE'] }, renewsAt: { lte: new Date() } }, include: { plan: true } });
    for (const s of due) {
      const next = new Date(s.renewsAt); next.setUTCMonth(next.getUTCMonth() + 1);
      await this.db.$transaction([this.db.subscriptionInvoice.create({ data: { subscriptionId: s.id, planName: s.plan.name, amount: s.plan.price, status: 'OPEN', issuedAt: s.renewsAt } }), this.db.subscription.update({ where: { id: s.id }, data: { renewsAt: next, status: 'ACTIVE' } })]);
    }
    const late = await this.db.subscriptionInvoice.findMany({ where: { status: 'OPEN', issuedAt: { lt: new Date(Date.now() - 3 * 86400_000) } } });
    for (const i of late) await this.db.$transaction([this.db.subscriptionInvoice.update({ where: { id: i.id }, data: { status: 'OVERDUE' } }), this.db.subscription.updateMany({ where: { id: i.subscriptionId, status: { not: 'CANCELLED' } }, data: { status: 'PAST_DUE' } })]);
  }

  /** A partir de las 21:00, una vez al día, a los negocios que lo activaron. */
  async dailySummary() {
    const now = new Date(), today = localDate(now, TZ), key = `summary:${today}`;
    if (minuteOf(now, TZ) < 1260 || (await this.db.platformSetting.findUnique({ where: { key } }))) return;
    await this.db.platformSetting.create({ data: { key, value: '1' } });
    await this.db.platformSetting.deleteMany({ where: { key: { startsWith: 'summary:', lt: key } } });
    for (const o of await this.db.organization.findMany({ where: { notifyDailySummary: true, suspendedAt: null }, include: { members: { where: { role: 'OWNER', status: 'ACTIVE' } } } })) {
      const r = await this.db.booking.aggregate({ where: { orgId: o.id, status: { notIn: ['HOLD', 'EXPIRED', 'CANCELLED'] }, startAt: { gte: toInstant(today, 0, TZ), lt: toInstant(today, 1440, TZ) } }, _count: true, _sum: { total: true, paid: true } });
      for (const m of o.members) await this.notify.email(m.email, `Resumen de hoy en ${o.name}`, `Reservas: ${r._count}\nCobrado: ${usd(cents(r._sum.paid))}\nPor cobrar: ${usd(cents(r._sum.total) - cents(r._sum.paid))}`);
    }
  }
}

@Controller('webhooks')
export class WebhookController {
  constructor(private db: Db) {}
  /** Idempotente: el identificador del evento es clave primaria, así que un reenvío no se aplica dos veces. */
  @Post('payments') @HttpCode(200)
  async payment(@Req() req: Request & { rawBody?: Buffer }) {
    if (!config.webhookSecret) throw new UnauthorizedException('Webhook no configurado');
    const mine = createHmac('sha256', config.webhookSecret).update(req.rawBody ?? Buffer.alloc(0)).digest(), theirs = Buffer.from(String(req.headers['x-signature'] ?? ''), 'hex');
    if (mine.length !== theirs.length || !timingSafeEqual(mine, theirs)) throw new UnauthorizedException('Firma no válida');
    const e = req.body as { id?: string; type?: string; ref?: string };
    if (!e?.id || !e.type) throw new BadRequestException('Evento incompleto');
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.paymentWebhookEvent.createMany({ data: { id: String(e.id), provider: config.paymentProvider, payload: e as object }, skipDuplicates: true });
      if (!count) return { ok: true, duplicate: true };
      if (e.ref && e.type === 'payment.succeeded') {
        const p = await tx.payment.findUnique({ where: { providerRef: String(e.ref) } });
        if (p?.status === 'PENDING_VALIDATION') {
          await tx.payment.update({ where: { id: p.id }, data: { status: 'PAID' } });
          await tx.booking.update({ where: { id: p.bookingId }, data: { paid: { increment: p.amount } } });
        }
      }
      await tx.paymentWebhookEvent.update({ where: { id: String(e.id) }, data: { processedAt: new Date() } });
      return { ok: true };
    });
  }
}

@Module({ providers: [MetricsInterceptor, { provide: APP_INTERCEPTOR, useExisting: MetricsInterceptor }, Jobs], controllers: [WebhookController], exports: [Jobs] })
export class OperationsModule {}
export { isOverlapError };
