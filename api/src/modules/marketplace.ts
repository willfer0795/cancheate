/** Marketplace: catálogo, búsqueda, ficha, disponibilidad y reservas del jugador. */
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthUser, config, Db, found, LoggedIn, Me, Settings, SlotTakenError, Track, visitor, Z, zDate, zMinute, zName, zPhone } from '../core/core';
import { addDays, cents, dollars, freeStarts, haversineKm, isFree, localDate, priceBands, MIN_MINUTES, rateAt, toInstant, weekdayOf } from '../core/domain';
import { bookingDto, bookingInclude, Bookings, Calendar, facilityInclude, FullFacility, paymentsDto, spaceDto } from './engine';
import { Notifier } from './notifications';

const csv = z.string().default('').transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20));
const searchSchema = z.object({
  city: z.string().max(60).optional(), sector: z.string().max(60).optional(), sport: z.string().max(40).optional(), lat: z.coerce.number().min(-90).max(90).optional(), lng: z.coerce.number().min(-180).max(180).optional(),
  date: zDate.optional(), types: csv, amenities: csv,
  priceMin: z.coerce.number().min(0).optional(), priceMax: z.coerce.number().min(0).optional(), distance: z.coerce.number().min(0).optional(),
  openNow: z.enum(['1', '0']).optional(), sort: z.enum(['distance', 'price', 'rating']).default('distance'),
});
type Search = z.infer<typeof searchSchema>;

const LIVE = { status: 'PUBLISHED', searchable: true, org: { suspendedAt: null } } satisfies Prisma.FacilityWhereInput;
const SPACE_FLAGS: Record<string, 'covered' | 'lighting'> = { techo: 'covered', iluminacion: 'lighting' };

@Injectable()
export class Marketplace {
  constructor(private db: Db, private cal: Calendar) {}

  private async ratings(ids?: string[]) {
    const rows = await this.db.review.groupBy({ by: ['facilityId'], where: ids && { facilityId: { in: ids } }, _avg: { rating: true }, _count: true });
    return new Map(rows.map((r) => [r.facilityId, { rating: Math.round((r._avg.rating ?? 0) * 10) / 10, reviews: r._count }]));
  }
  /** Solo se ofrecen canchas activas de tipos y deportes habilitados en el catálogo. */
  private async offered(f: FullFacility) {
    const on = await this.activeTypes();
    return f.spaces.filter((s) => s.active && on.has(s.spaceTypeId));
  }
  private typesCache?: { at: number; ids: Set<string> };
  private async activeTypes() {
    if (!this.typesCache || Date.now() - this.typesCache.at > 5000) {
      const t = await this.db.spaceType.findMany({ where: { active: true, sport: { active: true } }, select: { id: true } });
      this.typesCache = { at: Date.now(), ids: new Set(t.map((x) => x.id)) };
    }
    return this.typesCache.ids;
  }

  async search(q: Search) {
    // Un deporte apagado o desconocido no tiene canchas: la búsqueda sale vacía.
    if (q.sport && !(await this.db.sport.findFirst({ where: { id: q.sport, active: true } }))) return { date: q.date ?? localDate(new Date(), 'America/Guayaquil'), count: 0, results: [] };
    const where = { ...LIVE, ...(q.city && { city: q.city }), ...(q.sector && { sector: q.sector }), ...(q.sport && { sports: { some: { sportId: q.sport } } }) };
    const [facilities, ratings, on, sector] = await Promise.all([
      this.db.facility.findMany({ where, include: facilityInclude }), this.ratings(), this.activeTypes(),
      q.sector ? this.db.sector.findFirst({ where: { name: q.sector, city: q.city } }) : null,
    ]);
    const origin = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : sector ? { lat: sector.lat, lng: sector.lng } : null;
    const date = q.date ?? localDate(new Date(), 'America/Guayaquil'), wd = weekdayOf(date);
    const flags = q.amenities.filter((a) => a in SPACE_FLAGS), services = q.amenities.filter((a) => !(a in SPACE_FLAGS));
    const near = facilities.map((f) => ({ f, km: origin ? haversineKm(origin, f) : null })).filter((x) => !q.distance || x.km == null || x.km <= q.distance);
    const nearby = near.map((x) => x.f);
    const busy = await this.busyAll(nearby, date);

    const card = (f: FullFacility, km: number | null) => {
      const spaces = f.spaces.filter((s) => {
        if (!s.active || !on.has(s.spaceTypeId)) return false;
        const d = spaceDto(s);
        return (!q.types.length || q.types.includes(s.spaceTypeId)) && flags.every((k) => d[SPACE_FLAGS[k]]);
      });
      if (!spaces.length || !services.every((a) => f.amenities.includes(a))) return null;
      const first = this.cal.firstMinute(date, f.timezone);
      const times = new Map<number, number>();
      let free = 0;
      for (const s of spaces) {
        const rules = this.cal.rules(f, s.id), base = cents(s.basePrice);
        const starts = freeStarts(this.cal.opening(f, s.id, date), busy.get(s.id) ?? [], MIN_MINUTES, first).filter((m) => {
          const r = rateAt(base, rules, wd, m).rate / 100;
          if ((q.priceMax != null && r > q.priceMax) || (q.priceMin != null && r < q.priceMin)) return false;
          times.set(m, Math.min(times.get(m) ?? Infinity, r));
          return true;
        });
        if (starts.length) free++;
      }
      const from = Math.min(...spaces.map((s) => Math.min(cents(s.basePrice), ...this.cal.rules(f, s.id).filter((r) => r.weekdays.includes(wd)).map((r) => r.cents))));
      const t = [...new Set(spaces.map((s) => s.type.name))].sort();
      return {
        id: f.id, slug: f.slug, name: f.name, sector: f.sector, city: f.city, lat: f.lat, lng: f.lng, km: km == null ? null : Math.round(km * 10) / 10,
        image: f.images[0]?.url ?? 'scene:night', types: t, covered: spaces.every((s) => spaceDto(s).covered), from: from / 100, free,
        times: [...times.entries()].sort((a, b) => a[0] - b[0]).map(([start, price]) => ({ start, price })), ...(ratings.get(f.id) ?? { rating: null, reviews: 0 }),
      };
    };

    let results = near.map((x) => card(x.f, x.km)).filter((r) => r != null).filter((r) => r.free > 0);
    if (q.openNow === '1') {
      results = results.filter((r) => {
        const f = facilities.find((x) => x.id === r.id)!, today = localDate(new Date(), f.timezone), o = this.cal.opening(f, null, today), m = this.cal.firstMinute(today, f.timezone);
        return !!o && m >= o.start && m < o.end;
      });
    }
    results.sort((a, b) => (q.sort === 'price' ? a.from - b.from : q.sort === 'rating' ? (b.rating ?? 0) - (a.rating ?? 0) : (a.km ?? 0) - (b.km ?? 0) || (b.rating ?? 0) - (a.rating ?? 0)));

    return { date, count: results.reduce((t, r) => t + r.free, 0), results };
  }

  /** Agrupa por zona horaria: la fecha pedida es local a cada instalación. */
  private async busyAll(list: FullFacility[], date: string) {
    const zones = [...new Set(list.map((f) => f.timezone))];
    const maps = await Promise.all(zones.map((z) => this.cal.busy(list.filter((f) => f.timezone === z).flatMap((f) => f.spaces.map((s) => s.id)), date, z)));
    return new Map(maps.flatMap((m) => [...m]));
  }

  async detail(slug: string) {
    const f = await this.cal.facility({ slug });
    if (f.status !== 'PUBLISHED' || f.org.suspendedAt) found(null, 'Este complejo no está disponible');
    const spaces = await this.offered(f);
    const [rating, reviews] = await Promise.all([this.ratings([f.id]), this.db.review.findMany({ where: { facilityId: f.id, comment: { not: '' } }, include: { user: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 12 })]);
    const today = localDate(new Date(), f.timezone);
    return {
      id: f.id, slug: f.slug, name: f.name, description: f.description, address: f.address, reference: f.reference, sector: f.sector, city: f.city, lat: f.lat, lng: f.lng, phone: f.phone, timezone: f.timezone,
      images: f.images.filter((i) => !i.spaceId).map((i) => i.url), amenities: f.amenities, hours: f.hours.filter((h) => !h.spaceId).sort((a, b) => a.weekday - b.weekday), today,
      depositPercent: f.org.depositPercent, cancelPolicy: f.org.cancelPolicy, maxAdvanceDays: f.org.maxAdvanceDays, cardEnabled: !!config.paymentProvider,
      spaces: spaces.map((s) => { const r = this.cal.rules(f, s.id, true), b = cents(s.basePrice); const at = (d: number, m: number) => rateAt(b, r, d, m).rate / 100; return { ...spaceDto(s), weekday: { day: at(2, 600), night: at(2, 1200) }, weekend: { day: at(6, 600), night: at(6, 1200) } }; }),
      ...(rating.get(f.id) ?? { rating: null, reviews: 0 }),
      reviewList: reviews.map((r) => ({ id: r.id, name: r.user.name, rating: r.rating, comment: r.comment, tags: r.tags, createdAt: r.createdAt })),
    };
  }

  async days(slug: string, from: string, count: number) {
    const f = await this.cal.facility({ slug });
    return Array.from({ length: count }, (_, i) => {
      const date = addDays(from, i), s = f.specialHours.find((x) => x.date === date), o = this.cal.opening(f, null, date);
      return { date, closed: !o, label: s?.name ?? null, open: o?.start ?? 0, close: o?.end ?? 1440 };
    });
  }

  async availability(slug: string, date: string, ignore?: string) {
    const f = await this.cal.facility({ slug }), spaces = await this.offered(f), wd = weekdayOf(date);
    const busy = await this.cal.busy(spaces.map((s) => s.id), date, f.timezone, { ignoreBooking: ignore });
    const past = this.cal.firstMinute(date, f.timezone);
    const opens = spaces.map((s) => this.cal.opening(f, s.id, date)).filter((o) => o != null);
    const limit = addDays(localDate(new Date(), f.timezone), f.org.maxAdvanceDays);
    if (!opens.length || past > 1440 || date > limit) return { date, closed: true, open: 0, close: 0, past, spaces: [] };
    return {
      date, closed: false, open: Math.min(...opens.map((o) => o.start)), close: Math.max(...opens.map((o) => o.end)), past,
      spaces: spaces.map((s) => {
        const o = this.cal.opening(f, s.id, date);
        return { ...spaceDto(s), minMinutes: MIN_MINUTES, open: o?.start ?? 0, close: o?.end ?? 0, busy: busy.get(s.id)!.map(({ start, end }) => ({ start, end })), prices: o ? priceBands(cents(s.basePrice), this.cal.rules(f, s.id), wd, o).map((p) => ({ ...p, rate: p.rate / 100 })) : [] };
      }),
    };
  }
}

@Controller()
export class PublicController {
  constructor(private db: Db, private market: Marketplace, private track: Track) {}

  @Get('health')
  async health() { await this.db.$queryRaw`select 1`; return { ok: true }; }

  @Get('catalog')
  async catalog() {
    const [sports, sectors, plans] = await Promise.all([
      this.db.sport.findMany({ orderBy: { sort: 'asc' }, include: { types: { where: { active: true }, orderBy: { sort: 'asc' } }, attributes: { orderBy: { sort: 'asc' } } } }),
      this.db.sector.findMany({ orderBy: [{ city: 'asc' }, { name: 'asc' }] }),
      this.db.plan.findMany({ where: { active: true }, orderBy: { sort: 'asc' } }),
    ]);
    return {
      sports: sports.map((s) => ({ id: s.id, name: s.name, icon: s.icon, active: s.active, types: s.active ? s.types.map((t) => ({ id: t.id, name: t.name, players: t.players })) : [] })),
      sectors, plans: plans.map((p) => ({ ...p, price: Number(p.price) })), paymentProvider: config.paymentProvider,
    };
  }

  @Get('search')
  async search(@Query(new Z(searchSchema)) q: Search, @Me() me: AuthUser | null, @Req() req: Request) {
    const r = await this.market.search(q);
    if (req.query.track !== '0') void this.track.event('SEARCH', visitor(req), me?.id);
    return r;
  }
  @Get('facilities/:slug')
  async detail(@Param('slug') slug: string, @Me() me: AuthUser | null, @Req() req: Request) {
    const f = await this.market.detail(slug);
    void this.track.event('VIEW_FACILITY', visitor(req), me?.id, f.id);
    return f;
  }
  @Get('facilities/:slug/days')
  days(@Param('slug') slug: string, @Query('from', new Z(zDate)) from: string, @Query('count') count?: string) { return this.market.days(slug, from, Math.min(31, Math.max(1, Number(count) || 14))); }
  @Get('facilities/:slug/availability')
  async availability(@Param('slug') slug: string, @Query('date', new Z(zDate)) date: string, @Me() me: AuthUser | null, @Req() req: Request) {
    const r = await this.market.availability(slug, date);
    void this.track.event('CHECK_AVAILABILITY', visitor(req), me?.id);
    return r;
  }

  /** Vista previa mínima de una reserva compartida: no expone cliente ni pagos. */
  @Get('shared/:token')
  async shared(@Param('token') token: string) {
    const d = bookingDto(found(await this.db.booking.findUnique({ where: { shareToken: token }, include: bookingInclude }), 'El enlace no es válido'));
    return { date: d.date, start: d.start, end: d.end, facility: d.facility.name, image: d.facility.image };
  }
  @Post('shared/:token/join') @HttpCode(200) @LoggedIn()
  async join(@Param('token') token: string, @Me() me: AuthUser) {
    const b = found(await this.db.booking.findUnique({ where: { shareToken: token }, include: { customer: true } }), 'El enlace no es válido');
    if (b.customer?.userId !== me.id) await this.db.bookingParticipant.upsert({ where: { bookingId_userId: { bookingId: b.id, userId: me.id } }, create: { bookingId: b.id, userId: me.id }, update: {} });
    return { id: b.id };
  }
}

// ───── Reservas del jugador ─────

const holdSchema = z.object({ facilityId: z.uuid(), date: zDate, start: zMinute, end: zMinute, spaceIds: z.array(z.uuid()).min(1, 'Elige al menos una cancha').max(12) });
const checkoutSchema = z.object({ option: z.enum(['DEPOSIT', 'FULL']), method: z.enum(['CARD', 'TRANSFER']), token: z.string().max(200).optional(), name: zName, phone: zPhone, message: z.string().trim().max(300).optional(), terms: z.literal(true, 'Acepta las condiciones del complejo') });
const cancelSchema = z.object({ reason: z.string().trim().max(120).optional() });
const moveSchema = z.object({ date: zDate, start: zMinute, end: zMinute, spaceIds: z.array(z.uuid()).min(1).max(12) });
const reviewSchema = z.object({ rating: z.number().int().min(1, 'Elige de 1 a 5 estrellas').max(5), tags: z.array(z.string().max(30)).max(10), comment: z.string().trim().max(600) });

@Controller('bookings')
@LoggedIn()
export class PlayerController {
  constructor(private db: Db, private bookings: Bookings, private cal: Calendar, private settings: Settings, private track: Track, private notify: Notifier) {}
  private mine = (me: AuthUser): Prisma.BookingWhereInput => ({ customer: { userId: me.id } });

  @Get()
  async list(@Me() me: AuthUser) {
    const rows = await this.db.booking.findMany({ where: { OR: [this.mine(me), { participants: { some: { userId: me.id } } }], status: { notIn: ['HOLD', 'EXPIRED'] } }, include: { ...bookingInclude, review: { select: { id: true } } }, orderBy: { startAt: 'desc' }, take: 200 });
    return rows.map((b) => {
      const guest = b.customer?.userId !== me.id, d = bookingDto(b);
      return { ...d, reviewed: !!b.review, guest, ...(guest ? { total: 0, paid: 0, due: 0, deposit: 0, customer: null, message: null } : {}) };
    });
  }

  @Post('hold')
  async hold(@Body(new Z(holdSchema)) b: z.infer<typeof holdSchema>, @Me() me: AuthUser, @Req() req: Request) {
    const f = await this.cal.facility({ id: b.facilityId });
    if (f.status !== 'PUBLISHED' || !f.searchable || f.org.suspendedAt) throw new BadRequestException('Este complejo no recibe reservas en línea');
    void this.track.event('SELECT_TIME', visitor(req), me.id, f.id);
    const old = await this.db.booking.findMany({ where: { createdById: me.id, status: 'HOLD' }, select: { id: true } });
    for (const o of old) await this.bookings.dropHold(o.id, me.id);
    try {
      const id = await this.bookings.create({ ...b, facility: f, channel: req.headers['x-client'] === 'app' ? 'MOBILE' : 'WEB', status: 'HOLD', actor: me, holdMinutes: Number((await this.settings.all()).holdMinutes), online: true });
      return { id };
    } catch (e) {
      if (e instanceof SlotTakenError) void this.track.event('CONFLICT', visitor(req), me.id, f.id);
      throw e;
    }
  }

  @Get(':id')
  async one(@Param('id') id: string, @Me() me: AuthUser) {
    const b = found(await this.db.booking.findFirst({ where: { id, OR: [this.mine(me), { createdById: me.id, status: 'HOLD' }, { participants: { some: { userId: me.id } } }] }, include: { ...bookingInclude, events: { orderBy: { createdAt: 'asc' } }, org: true, review: true } }), 'No encontramos esa reserva');
    const d = bookingDto(b), owner = b.status === 'HOLD' || b.customer?.userId === me.id;
    if (!owner) return { ...d, guest: true, total: 0, paid: 0, due: 0, deposit: 0, message: null, customer: null, events: [], payments: [], refunds: [] };
    const { commission: _c, ...money } = paymentsDto(b);
    return { ...d, ...money, guest: false, reviewed: !!b.review, now: new Date(), events: b.events.filter((e) => e.type !== 'REMINDER').map((e) => ({ id: e.id, type: e.type, title: e.title, createdAt: e.createdAt })), reminderAt: new Date(b.startAt.getTime() - Number((await this.settings.all()).reminderHours) * 3600_000), cancelPolicy: b.cancelPolicy };
  }

  @Post(':id/checkout') @HttpCode(200)
  async checkout(@Param('id') id: string, @Body(new Z(checkoutSchema)) b: z.infer<typeof checkoutSchema>, @Me() me: AuthUser, @Req() req: Request) {
    await this.bookings.checkout(id, me, b);
    void this.track.event('BOOKED', visitor(req), me.id);
    return { id };
  }
  @Delete(':id/hold') @HttpCode(204)
  drop(@Param('id') id: string, @Me() me: AuthUser) { return this.bookings.dropHold(id, me.id); }

  @Post(':id/pay') @HttpCode(200)
  async pay(@Param('id') id: string, @Body(new Z(z.object({ token: z.string().max(200) }))) b: { token: string }, @Me() me: AuthUser) {
    await this.bookings.pay({ id, ...this.mine(me) }, me, { method: 'CARD', token: b.token, online: true });
    return { id };
  }
  @Post(':id/cancel') @HttpCode(200)
  cancel(@Param('id') id: string, @Body(new Z(cancelSchema)) b: z.infer<typeof cancelSchema>, @Me() me: AuthUser) {
    return this.bookings.cancel({ id, ...this.mine(me) }, me, { reason: b.reason, refund: 'POLICY', byTeam: false });
  }
  @Get(':id/options')
  async options(@Param('id') id: string, @Query('date', new Z(zDate)) date: string, @Query('minutes') minutes: string, @Me() me: AuthUser, @Query('start') start?: string) {
    const len = Number(minutes);
    if (!(len >= MIN_MINUTES && len <= 900 && len % 30 === 0)) throw new BadRequestException('Duración no válida');
    return (await this.bookings.rescheduleOptions(await this.bookings.get({ id, ...this.mine(me) }), date, len, true, start ? Number(start) || 0 : undefined)).filter((o) => o.free).map(({ free, ...o }) => ({ ...o, free }));
  }
  @Patch(':id/schedule')
  async move(@Param('id') id: string, @Body(new Z(moveSchema)) b: z.infer<typeof moveSchema>, @Me() me: AuthUser) {
    await this.bookings.reschedule({ id, ...this.mine(me) }, me, { ...b, byTeam: false });
    return { id };
  }
  @Post(':id/review')
  async review(@Param('id') id: string, @Body(new Z(reviewSchema)) b: z.infer<typeof reviewSchema>, @Me() me: AuthUser) {
    const bk = await this.bookings.get({ id, ...this.mine(me) });
    if (bookingDto(bk).status !== 'COMPLETED') throw new BadRequestException('Podrás dejar tu reseña después del partido');
    if (await this.db.review.findUnique({ where: { bookingId: id } })) throw new BadRequestException('Ya dejaste tu reseña');
    await this.db.review.create({ data: { bookingId: id, facilityId: bk.facilityId, userId: me.id, ...b } });
    return { id };
  }
}

const ticketSchema = z.object({ subject: z.string().trim().min(3, 'Escribe el asunto').max(120), message: z.string().trim().min(10, 'Cuéntanos un poco más').max(2000) });
@Controller('support')
@LoggedIn()
export class SupportController {
  constructor(private db: Db) {}
  @Get() mine(@Me() me: AuthUser) { return this.db.supportTicket.findMany({ where: { userId: me.id }, orderBy: { createdAt: 'desc' }, take: 20 }); }
  @Post() create(@Me() me: AuthUser, @Body(new Z(ticketSchema)) b: z.infer<typeof ticketSchema>) { return this.db.supportTicket.create({ data: { userId: me.id, ...b } }); }
}

@Module({ providers: [Marketplace], controllers: [PublicController, PlayerController, SupportController] })
export class MarketplaceModule {}
export { isFree, dollars, toInstant };
