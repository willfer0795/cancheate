/** Reportes del complejo e indicadores clave de la plataforma (sección 16 del documento). */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Db } from '../core/core';
import { addDays, cents, dateRange, localDate, minuteOf, openingFor, toInstant, weekdayOf } from '../core/domain';

const TZ = 'America/Guayaquil';
const ACTIVE = ['PENDING', 'CONFIRMED', 'IN_PLAY', 'COMPLETED', 'NO_SHOW'];
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
export const LATENCY_BUCKETS = [25, 50, 100, 200, 400, 800, 1600, 5000];

@Injectable()
export class Reports {
  constructor(private db: Db) {}

  async facility(facilityId: string, from: string, to: string, orgId: string) {
    const f = await this.db.facility.findUniqueOrThrow({ where: { id: facilityId }, include: { hours: true, specialHours: true, spaces: { orderBy: { sort: 'asc' }, include: { type: true } } } });
    const z = f.timezone, days = dateRange(from, to), today = localDate(new Date(), z);
    const load = (a: string, b: string) => this.db.booking.findMany({
      where: { facilityId, status: { notIn: ['HOLD', 'EXPIRED'] }, startAt: { gte: toInstant(a, 0, z), lt: toInstant(addDays(b, 1), 0, z) } },
      select: { status: true, channel: true, startAt: true, endAt: true, total: true, paid: true, customerId: true, items: { select: { spaceId: true, price: true } } },
    });
    // Si el periodo es un mes en curso se compara con los mismos días del mes anterior.
    const byMonth = from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7);
    const prevFrom = byMonth ? `${addDays(from, -1).slice(0, 7)}-01` : addDays(from, -days.length), prevEnd = addDays(from, -1);
    const prevTo = byMonth ? [addDays(prevFrom, days.length - 1), prevEnd].sort()[0] : prevEnd;
    const [rows, prev, blocks, prevBlocks, conflicts] = await Promise.all([
      load(from, to), load(prevFrom, prevTo), this.blocks(facilityId, from, to, z), this.blocks(facilityId, prevFrom, prevTo, z),
      this.db.analyticsEvent.count({ where: { type: 'CONFLICT', facilityId, createdAt: { gte: toInstant(from, 0, z), lt: toInstant(addDays(to, 1), 0, z) } } }),
    ]);
    type B = (typeof rows)[number];
    const spaces = f.spaces.filter((s) => !s.archived && s.active);
    const sum = (list: B[], blk: typeof blocks, range: string[]) => {
      const act = list.filter((b) => ACTIVE.includes(b.status)), cancelled = list.length - act.length;
      const booked = new Map<string, number>(), open = new Map<string, number>();
      for (const b of act) for (const i of b.items) booked.set(i.spaceId, (booked.get(i.spaceId) ?? 0) + (b.endAt.getTime() - b.startAt.getTime()) / 60_000);
      for (const s of spaces) for (const d of range) { const o = openingFor(s.id, d, f.hours, f.specialHours); open.set(s.id, (open.get(s.id) ?? 0) + (o ? o.end - o.start : 0)); }
      for (const b of blk) if (open.has(b.spaceId)) open.set(b.spaceId, Math.max(0, open.get(b.spaceId)! - (b.endAt.getTime() - b.startAt.getTime()) / 60_000));
      const tot = (m: Map<string, number>) => [...m.values()].reduce((t, x) => t + x, 0);
      return { act, cancelled, booked, open, income: act.reduce((t, b) => t + cents(b.paid), 0), occupancy: pct(tot(booked), tot(open)) ?? 0 };
    };
    const cur = sum(rows, blocks, days), old = sum(prev, prevBlocks, dateRange(prevFrom, prevTo));

    const weeks: { from: string; to: string; income: number }[] = [];
    for (const d of days) { const w = weeks[weeks.length - 1]; if (w && weekdayOf(d) !== 1) w.to = d; else weeks.push({ from: d, to: d, income: 0 }); }
    const channels: Record<string, number> = {}, heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0)), heatOpen = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    const income = new Map<string, number>(), perCustomer = new Map<string, number>();
    for (const b of cur.act) {
      const date = localDate(b.startAt, z), start = minuteOf(b.startAt, z), end = minuteOf(b.endAt, z, date), wd = weekdayOf(date) - 1;
      const w = weeks.find((x) => date >= x.from && date <= x.to); if (w) w.income += cents(b.paid);
      channels[b.channel] = (channels[b.channel] ?? 0) + 1;
      if (b.customerId) perCustomer.set(b.customerId, (perCustomer.get(b.customerId) ?? 0) + 1);
      for (let m = start; m < Math.min(end, 1440); m += 30) heat[wd][Math.floor(m / 60)] += b.items.length * 30;
      for (const i of b.items) income.set(i.spaceId, (income.get(i.spaceId) ?? 0) + (cents(b.total) ? (cents(b.paid) * cents(i.price)) / cents(b.total) : 0));
    }
    for (const s of spaces) for (const d of days) { const o = openingFor(s.id, d, f.hours, f.specialHours); if (o) for (let m = o.start; m < o.end; m += 30) heatOpen[weekdayOf(d) - 1][Math.floor(m / 60)] += 30; }
    const base = f.hours.filter((h) => !h.spaceId && h.open), online = (channels.WEB ?? 0) + (channels.MOBILE ?? 0), repeat = [...perCustomer.values()].filter((n) => n > 1).length;
    return {
      from, to, previous: { from: prevFrom, to: prevTo, income: old.income / 100, bookings: old.act.length, occupancy: old.occupancy }, partial: to >= today,
      income: cur.income / 100, bookings: cur.act.length, occupancy: cur.occupancy, cancelled: cur.cancelled, cancelledPct: pct(cur.cancelled, rows.length) ?? 0,
      weeks: weeks.map((w) => ({ ...w, income: w.income / 100 })), channels, online,
      heat: heat.map((r, i) => r.map((v, h) => (heatOpen[i][h] ? v / heatOpen[i][h] : null))), openHour: Math.floor(Math.min(...base.map((h) => h.openMin), 480) / 60), closeHour: Math.ceil(Math.max(...base.map((h) => h.closeMin), 1380) / 60),
      spaces: spaces.map((s) => ({ id: s.id, name: s.name, income: Math.round(income.get(s.id) ?? 0) / 100, occupancy: pct(cur.booked.get(s.id) ?? 0, cur.open.get(s.id) ?? 0) ?? 0 })).sort((a, b) => b.income - a.income),
      operation: { conflicts, noShows: cur.act.filter((b) => b.status === 'NO_SHOW').length, customers: perCustomer.size, repeatPct: pct(repeat, perCustomer.size), collectedPct: pct(cur.income, cur.act.filter((b) => b.status !== 'PENDING').reduce((t, b) => t + cents(b.total), 0)) },
    };
  }

  private blocks(facilityId: string, from: string, to: string, z: string) {
    return this.db.spaceOccupancy.findMany({ where: { blockoutId: { not: null }, space: { facilityId }, startAt: { gte: toInstant(from, 0, z), lt: toInstant(addDays(to, 1), 0, z) } }, select: { spaceId: true, startAt: true, endAt: true } });
  }

  // ───── Indicadores clave de la plataforma ─────

  /** Periodo [from, to] en fecha local. */
  async kpis(from: string, to: string) {
    const a = toInstant(from, 0, TZ), b = toInstant(addDays(to, 1), 0, TZ), n = dateRange(from, to).length;
    const pa = toInstant(addDays(from, -n), 0, TZ);
    const one = async <T>(q: Prisma.Sql) => (await this.db.$queryRaw<T[]>(q))[0];
    const [offer, funnel, repeat, ops, prevOps, channels, conflicts, money, saas, churn, freq, quality, support, courts] = await Promise.all([
      one<any>(Prisma.sql`select (select count(*) from organizations o join subscriptions s on s."orgId"=o.id where o."suspendedAt" is null and s.status<>'CANCELLED')::int orgs,
        (select count(*) from facilities f join organizations o on o.id=f."orgId" where f.status='PUBLISHED' and o."suspendedAt" is null)::int facilities,
        (select count(*) from bookable_spaces s join facilities f on f.id=s."facilityId" join organizations o on o.id=f."orgId" where s.active and not s.archived and f.status='PUBLISHED' and o."suspendedAt" is null)::int spaces,
        (select count(*) from organizations where "createdAt" >= ${a} and "createdAt" < ${b})::int "newOrgs"`),
      this.funnel(a, b),
      one<any>(Prisma.sql`with p as (select c."userId" u, count(*) n from bookings bk join customers c on c.id=bk."customerId" where c."userId" is not null and bk.channel in ('WEB','MOBILE') and bk.status in ('PENDING','CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW') and bk."createdAt">=${a} and bk."createdAt"<${b} group by 1)
        select count(*)::int players, count(*) filter (where n>1)::int again, coalesce(avg(n),0)::float freq from p`),
      this.ops(a, b), this.ops(pa, a),
      this.db.booking.groupBy({ by: ['channel'], where: { status: { notIn: ['HOLD', 'EXPIRED', 'CANCELLED'] }, startAt: { gte: a, lt: b } }, _count: true }),
      this.db.analyticsEvent.count({ where: { type: 'CONFLICT', createdAt: { gte: a, lt: b } } }),
      one<any>(Prisma.sql`select (select coalesce(sum(amount),0) from commissions c join bookings bk on bk.id=c."bookingId" where c.status<>'CANCELLED' and bk."startAt">=${a} and bk."startAt"<${b})::float commissions,
        (select coalesce(sum(amount),0) from subscription_invoices where status='PAID' and "issuedAt">=${a} and "issuedAt"<${b})::float "saasIncome",
        (select coalesce(sum(net),0) from payouts where status='PENDING')::float "payoutsPending", (select count(*) from payouts where status='PENDING')::int "payoutsCount",
        (select coalesce(sum(amount),0) from refunds where "createdAt">=${a} and "createdAt"<${b})::float refunds`),
      this.saas(),
      one<any>(Prisma.sql`select count(*) filter (where "startedAt"<${a} and ("cancelledAt" is null or "cancelledAt">=${a}))::int base, count(*) filter (where "cancelledAt">=${a} and "cancelledAt"<${b})::int lost,
        (select count(*) from subscription_invoices where "issuedAt">=${a} and "issuedAt"<${b})::int billed, (select count(*) from subscription_invoices where status='PAID' and "issuedAt">=${a} and "issuedAt"<${b})::int renewed from subscriptions`),
      one<any>(Prisma.sql`select coalesce(avg(n),0)::float n from (select c."userId", count(*) n from bookings bk join customers c on c.id=bk."customerId" where c."userId" is not null and bk.status in ('CONFIRMED','IN_PLAY','COMPLETED') and bk."startAt">=now()-interval '30 days' and bk."startAt"<now() group by 1) x`),
      this.quality(a, b),
      one<any>(Prisma.sql`select count(*)::int total, count(*) filter (where "resolvedAt" is null)::int open, (avg(extract(epoch from "resolvedAt"-"createdAt"))/3600)::float hours from support_tickets where "createdAt">=${a} and "createdAt"<${b}`),
      this.courts(from, to, a, b),
    ]);
    return {
      from, to, offer,
      market: { ...funnel, conversion: pct(funnel.booked, funnel.searched), players: repeat.players, repeatPct: pct(repeat.again, repeat.players) },
      operation: { bookings: ops.bookings, previousBookings: prevOps.bookings, cancelled: ops.cancelled, cancelledPct: pct(ops.cancelled, ops.bookings + ops.cancelled), conflicts, noShows: ops.noShows, channels: Object.fromEntries(channels.map((c) => [c.channel, c._count])), occupancy: courts.occupancy, courts: courts.rows },
      finance: { gmv: ops.gmv, previousGmv: prevOps.gmv, collected: ops.collected, collectedPct: pct(ops.collected, ops.gmv), ...money, mrr: saas.mrr },
      retention: { renewalPct: pct(churn.renewed, churn.billed), renewed: churn.renewed, billed: churn.billed, churnPct: pct(churn.lost, churn.base), lost: churn.lost, frequency: Math.round(freq.n * 10) / 10 },
      quality: { ...quality, tickets: support.total, openTickets: support.open, resolutionHours: support.hours == null ? null : Math.round(support.hours * 10) / 10 },
    };
  }

  private async ops(a: Date, b: Date) {
    const [r] = await this.db.$queryRaw<any[]>`select count(*) filter (where status in ('PENDING','CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW'))::int bookings, count(*) filter (where status='CANCELLED')::int cancelled, count(*) filter (where status='NO_SHOW')::int "noShows",
      coalesce(sum(total) filter (where status in ('CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW')),0)::float gmv, coalesce(sum(paid) filter (where status in ('CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW')),0)::float collected from bookings where "startAt">=${a} and "startAt"<${b}`;
    return r as { bookings: number; cancelled: number; noShows: number; gmv: number; collected: number };
  }

  /** Personas distintas que llegaron a cada paso del embudo. */
  async funnel(a: Date, b: Date) {
    const rows = await this.db.$queryRaw<{ type: string; n: number; total: number }[]>`select type, count(distinct "visitorId")::int n, count(*)::int total from analytics_events where "createdAt">=${a} and "createdAt"<${b} group by 1`;
    const g = (t: string) => rows.find((r) => r.type === t)?.n ?? 0, all = (t: string) => rows.find((r) => r.type === t)?.total ?? 0;
    return { searches: all('SEARCH'), checks: all('CHECK_AVAILABILITY'), searched: g('SEARCH'), viewed: g('VIEW_FACILITY'), selected: g('SELECT_TIME'), booked: g('BOOKED') };
  }

  /** MRR: solo suscripciones que pagan; las de prueba no suman. */
  async saas() {
    const plans = await this.db.plan.findMany({ orderBy: { sort: 'asc' }, include: { subscriptions: { where: { status: { in: ['ACTIVE', 'PAST_DUE'] } }, select: { id: true } } } });
    const rows = plans.map((p) => ({ name: p.name, price: Number(p.price), count: p.subscriptions.length, total: Number(p.price) * p.subscriptions.length }));
    return { mrr: rows.reduce((t, r) => t + r.total, 0), rows };
  }

  private async quality(a: Date, b: Date) {
    const rows = await this.db.requestMetric.findMany({ where: { hour: { gte: a, lt: b } } });
    const count = rows.reduce((t, r) => t + r.count, 0), errors = rows.reduce((t, r) => t + r.errors, 0), ms = rows.reduce((t, r) => t + Number(r.totalMs), 0);
    const buckets = LATENCY_BUCKETS.map((_, i) => rows.reduce((t, r) => t + (r.buckets[i] ?? 0), 0)), checks = rows.reduce((t, r) => t + r.checks, 0), up = rows.reduce((t, r) => t + r.upChecks, 0);
    let acc = 0, p95: number | null = null;
    for (let i = 0; i < buckets.length && p95 == null; i++) { acc += buckets[i]; if (count && acc >= count * 0.95) p95 = LATENCY_BUCKETS[i]; }
    return { requests: count, errors, errorPct: pct(errors, count), avgMs: count ? Math.round(ms / count) : null, p95Ms: p95, uptimePct: checks ? Math.round((up / checks) * 10000) / 100 : null };
  }

  private async courts(from: string, to: string, a: Date, b: Date) {
    const [spaces, used] = await Promise.all([
      this.db.bookableSpace.findMany({ where: { active: true, archived: false, facility: { status: 'PUBLISHED', org: { suspendedAt: null } } }, include: { facility: { include: { hours: true, specialHours: true } } } }),
      this.db.$queryRaw<{ id: string; booked: number; blocked: number }[]>`select "spaceId" id, coalesce(sum(extract(epoch from "endAt"-"startAt")/60) filter (where "bookingItemId" is not null),0)::float booked, coalesce(sum(extract(epoch from "endAt"-"startAt")/60) filter (where "blockoutId" is not null),0)::float blocked from space_occupancies where "startAt">=${a} and "startAt"<${b} group by 1`,
    ]);
    const map = new Map(used.map((u) => [u.id, u])), days = dateRange(from, to);
    let tb = 0, to_ = 0;
    const rows = spaces.map((s) => {
      const u = map.get(s.id), open = Math.max(0, days.reduce((t, d) => { const o = openingFor(s.id, d, s.facility.hours, s.facility.specialHours); return t + (o ? o.end - o.start : 0); }, 0) - (u?.blocked ?? 0));
      tb += u?.booked ?? 0; to_ += open;
      return { name: s.name, facility: s.facility.name, occupancy: pct(u?.booked ?? 0, open) ?? 0 };
    }).sort((x, y) => y.occupancy - x.occupancy);
    return { occupancy: pct(tb, to_) ?? 0, rows };
  }

  async gmvByMonth(months: number) {
    return this.db.$queryRaw<{ month: string; total: number }[]>`select to_char(date_trunc('month', "startAt" at time zone ${TZ}),'YYYY-MM') as month, sum(total)::float total from bookings
      where status in ('CONFIRMED','IN_PLAY','COMPLETED','NO_SHOW') and "startAt" >= date_trunc('month', now() at time zone ${TZ}) - make_interval(months => ${months - 1}::int) and "startAt" < now() group by 1 order by 1`;
  }
}
