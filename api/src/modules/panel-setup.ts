/** Panel del complejo, configuración: instalaciones, canchas, horarios, tarifas, equipo, liquidaciones y suscripción. */
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Module, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Facility, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Audit, AuthUser, config, Db, Fac, found, isOverlapError, LoggedIn, Me, Need, Org, OrgAccess, OrgCtx, Permission, PERMISSIONS, queueSpaces, ROLE_PERMISSIONS, Settings, Tx, Z, ZPatch, zDate, zEmail, zMinute, zMoney, zName, zPhone } from '../core/core';
import { addDays, cents, dateRange, dollars, hhmm, localDate, minuteOf, NIGHT, rateAt, SOLD, toInstant, usd, weekdayOf } from '../core/domain';
import { Calendar, FullFacility, spaceDto } from './engine';
import { Notifier } from './notifications';
import { Reports } from './reports';

export const AMENITIES = ['parqueo', 'duchas', 'bar', 'wifi', 'petos', 'tribuna'] as const;
const zWeekdays = z.array(z.number().int().min(1).max(7)).min(1, 'Elige al menos un día').max(7);

const facilitySchema = z.object({
  name: zName, description: z.string().trim().max(600).default(''), address: z.string().trim().min(4, 'Escribe la dirección').max(160), reference: z.string().trim().max(120).nullable().optional().transform((v) => (v === '' ? null : v)),
  city: z.string().trim().min(2, 'Elige la ciudad').max(60), sector: z.string().trim().min(2, 'Elige el sector').max(60),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), phone: zPhone.optional(), amenities: z.array(z.enum(AMENITIES)).max(20).default([]),
  timezone: z.string().refine((t) => { try { new Intl.DateTimeFormat('es', { timeZone: t }); return true; } catch { return false; } }, 'Zona horaria no válida').default('America/Guayaquil'),
});
const spaceSchema = z.object({
  name: z.string().trim().min(1, 'Escribe el nombre').max(40), typeId: z.uuid('Elige el tipo de cancha'), maxPlayers: z.number().int().min(2).max(60).optional(),
  basePrice: zMoney.optional(), active: z.boolean().default(true), surface: z.string().max(40).default('Sintético'), length: z.number().min(5).max(200).nullable().optional(), width: z.number().min(5).max(200).nullable().optional(),
  lighting: z.boolean().default(true), covered: z.boolean().default(false), bibs: z.boolean().default(false),
});
type SpaceInput = Partial<z.infer<typeof spaceSchema>>;
const hourSchema = z.object({ spaceId: z.uuid().nullable().default(null), weekdays: zWeekdays, open: z.boolean(), openMin: zMinute, closeMin: zMinute }).refine((h) => !h.open || h.closeMin > h.openMin, 'La hora de cierre debe ser posterior a la de apertura');
const specialSchema = z.object({ date: zDate, name: zName, closed: z.boolean(), openMin: zMinute.nullable().default(null), closeMin: zMinute.nullable().default(null) });
const blockSchema = z.object({ spaceIds: z.array(z.uuid()).min(1, 'Elige la cancha').max(50), fromDate: zDate, fromMin: zMinute, toDate: zDate, toMin: zMinute, reason: z.string().trim().min(2, 'Escribe el motivo').max(80), weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]), until: zDate.nullable().default(null) });
type BlockInput = z.infer<typeof blockSchema>;
const ruleSchema = z.object({ name: zName, weekdays: zWeekdays, startMin: zMinute, endMin: zMinute, spaceIds: z.array(z.uuid()).min(1, 'Elige al menos una cancha').max(100), price: zMoney.refine((c) => c > 0, 'Escribe el precio') }).refine((r) => r.endMin > r.startMin, 'La hora final debe ser posterior al inicio');
const inviteSchema = z.object({ email: zEmail, role: z.enum(['MANAGER', 'STAFF']), facilityIds: z.array(z.uuid()).min(1, 'Elige a qué instalación puede entrar') });
/** Porcentaje que se paga en línea para asegurar la reserva. */
const zDeposit = z.number().int('Escribe un valor sin decimales').min(10, 'El mínimo es 10 %. Escribe un valor entre 10 y 100.').max(100, 'El máximo es 100 %. Escribe un valor entre 10 y 100.');
const settingsSchema = z.object({
  autoConfirm: z.boolean(), depositPercent: zDeposit, maxAdvanceDays: z.number().int().min(1).max(180), cancelPolicy: z.enum(['FLEXIBLE', 'MODERATE', 'STRICT']), collectMode: z.enum(['PLATFORM', 'DIRECT']),
  notifyNewBooking: z.boolean(), notifyCancellation: z.boolean(), notifyTransfer: z.boolean(), notifyDailySummary: z.boolean(),
});
const accountSchema = z.object({ bank: zName, last4: z.string().regex(/^\d{4}$/, 'Escribe solo los últimos 4 dígitos'), holder: zName, type: z.enum(['corriente', 'ahorros']) });
const orgSchema = z.object({ name: zName, ruc: z.string().trim().regex(/^\d{13}$/, 'El RUC tiene 13 dígitos'), ownerName: zName, phone: zPhone, channels: z.array(z.string().max(20)).max(6).default([]) });
const zDayNight = z.object({ day: zMoney.refine((c) => c > 0, 'Escribe el precio de día'), night: zMoney.refine((c) => c > 0, 'Escribe el precio de noche') });
/** Los cuatro precios estándar por hora de un tipo de cancha, en centavos. */
const standardSchema = z.object({ typeId: z.uuid(), weekday: zDayNight, weekend: zDayNight });
type Standard = z.infer<typeof standardSchema>;
const onboardPricesSchema = z.object({
  hours: z.array(z.object({ weekdays: zWeekdays, openMin: zMinute, closeMin: zMinute })).min(1).max(7),
  prices: z.array(standardSchema), depositPercent: zDeposit,
});

@Injectable()
export class SetupService {
  constructor(private db: Db, private cal: Calendar, private audit: Audit) {}

  async limits(orgId: string) {
    const [sub, facilities, spaces, members] = await Promise.all([
      this.db.subscription.findUnique({ where: { orgId }, include: { plan: true } }), this.db.facility.count({ where: { orgId } }),
      this.db.bookableSpace.count({ where: { facility: { orgId }, archived: false } }), this.db.organizationMember.count({ where: { orgId, status: { not: 'DISABLED' } } }),
    ]);
    return { sub, plan: sub?.plan ?? null, facilities, spaces, members };
  }
  async assertRoom(orgId: string, what: 'facilities' | 'spaces' | 'members') {
    const l = await this.limits(orgId), max = { facilities: l.plan?.maxFacilities, spaces: l.plan?.maxSpaces, members: l.plan?.maxMembers }[what];
    if (max != null && l[what] >= max) throw new ForbiddenException({ message: `Tu plan ${l.plan!.name} permite hasta ${max} ${{ facilities: 'instalaciones', spaces: 'canchas', members: 'personas' }[what]}. Cambia de plan en Suscripción.`, code: 'PLAN_LIMIT' });
  }
  async slug(name: string) {
    const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'complejo';
    for (let i = 0; ; i++) { const s = i ? `${base}-${i + 1}` : base; if (!(await this.db.facility.findUnique({ where: { slug: s } }))) return s; }
  }
  async createFacility(orgId: string, b: z.infer<typeof facilitySchema>) {
    const scenes = ['night', 'dusk', 'roof', 'day'], n = await this.db.facility.count({ where: { orgId } });
    return this.db.facility.create({
      data: {
        ...b, orgId, slug: await this.slug(b.name), sports: { create: { sportId: 'futbol' } }, images: { create: { url: `scene:${scenes[n % 4]}` } },
        hours: { create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, openMin: 480, closeMin: 1380 })) },
      },
    });
  }

  async saveSpace(f: Facility, id: string | null, b: SpaceInput) {
    const type = b.typeId ? await this.db.spaceType.findFirst({ where: { id: b.typeId, active: true, sport: { active: true } } }) : null;
    if (b.typeId && !type) {
      const same = id && (await this.db.bookableSpace.findFirst({ where: { id, spaceTypeId: b.typeId } }));
      if (!same) throw new BadRequestException('Ese tipo de cancha no está habilitado');
    }
    const sibling = type && !id ? await this.db.bookableSpace.findFirst({ where: { facilityId: f.id, spaceTypeId: type.id, archived: false }, include: { priceRules: true } }) : null;
    const base = { name: b.name, spaceTypeId: b.typeId, maxPlayers: b.maxPlayers ?? (type && !id ? type.players + 2 : undefined), active: b.active, basePrice: b.basePrice != null ? dollars(b.basePrice) : undefined };
    const space = id
      ? await this.db.bookableSpace.update({ where: { id }, data: base })
      : await this.db.bookableSpace.create({ data: { ...base, facilityId: f.id, name: b.name!, spaceTypeId: b.typeId!, maxPlayers: base.maxPlayers!, basePrice: base.basePrice ?? sibling?.basePrice ?? 20, sort: await this.db.bookableSpace.count({ where: { facilityId: f.id } }), priceRules: { create: sibling?.priceRules.map((r) => ({ ruleId: r.ruleId })) ?? [] } } });
    const defs = await this.db.attributeDef.findMany({ where: { sport: { types: { some: { id: space.spaceTypeId } } } } });
    const values: Record<string, { boolValue?: boolean; numberValue?: number | null; textValue?: string } | undefined> = {
      superficie: b.surface != null ? { textValue: b.surface } : undefined, iluminacion: b.lighting != null ? { boolValue: b.lighting } : undefined, techada: b.covered != null ? { boolValue: b.covered } : undefined,
      petos: b.bibs != null ? { boolValue: b.bibs } : undefined, largo: b.length !== undefined ? { numberValue: b.length } : undefined, ancho: b.width !== undefined ? { numberValue: b.width } : undefined,
    };
    for (const d of defs) {
      const v = values[d.key];
      if (!v) continue;
      if (d.dataType === 'OPTION' && d.options.length && !d.options.includes(v.textValue!)) throw new BadRequestException(`${d.name}: elige una opción de la lista`);
      await this.db.spaceAttribute.upsert({ where: { spaceId_attributeId: { spaceId: space.id, attributeId: d.id } }, create: { spaceId: space.id, attributeId: d.id, ...v }, update: v });
    }
    return space;
  }

  /** Guarda los cuatro precios estándar. El de día entre semana es el precio base; el resto son reglas que ceden ante las especiales. */
  async setStandard(tx: Tx, facilityId: string, p: Standard) {
    const ids = (await tx.bookableSpace.findMany({ where: { facilityId, spaceTypeId: p.typeId, archived: false }, select: { id: true } })).map((s) => s.id);
    if (!ids.length) return;
    await tx.bookableSpace.updateMany({ where: { id: { in: ids } }, data: { basePrice: dollars(p.weekday.day) } });
    await tx.priceRuleSpace.deleteMany({ where: { spaceId: { in: ids }, rule: { standard: true } } });
    await tx.priceRule.deleteMany({ where: { facilityId, standard: true, spaces: { none: {} } } });
    const week = [1, 2, 3, 4, 5], end = [6, 7];
    for (const [name, weekdays, startMin, endMin, c] of [['Noche', week, NIGHT, 1440, p.weekday.night], ['Fin de semana', end, 0, NIGHT, p.weekend.day], ['Noche de fin de semana', end, NIGHT, 1440, p.weekend.night]] as const) {
      await tx.priceRule.create({ data: { facilityId, name, weekdays: [...weekdays], startMin, endMin, price: dollars(c), standard: true, sort: 1000, spaces: { create: ids.map((spaceId) => ({ spaceId })) } } });
    }
  }

  /** Expande un bloqueo en sus ocurrencias concretas. */
  occurrences(b: BlockInput, zone: string): { startAt: Date; endAt: Date }[] {
    if (!b.weekdays.length) {
      const o = { startAt: toInstant(b.fromDate, b.fromMin, zone), endAt: toInstant(b.toDate, b.toMin, zone) };
      if (o.endAt <= o.startAt) throw new BadRequestException('La hora final debe ser posterior al inicio');
      if (o.endAt.getTime() - o.startAt.getTime() > 90 * 86400_000) throw new BadRequestException('Un bloqueo puede durar hasta 90 días. Para más tiempo, desactiva la cancha.');
      return [o];
    }
    if (b.toMin <= b.fromMin) throw new BadRequestException('La hora final debe ser posterior al inicio');
    const until = b.until ?? addDays(b.fromDate, 84);
    if (until < b.fromDate || until > addDays(b.fromDate, 366)) throw new BadRequestException('La repetición puede durar hasta un año');
    const out = dateRange(b.fromDate, until).filter((d) => b.weekdays.includes(weekdayOf(d))).map((d) => ({ startAt: toInstant(d, b.fromMin, zone), endAt: toInstant(d, b.toMin, zone) }));
    if (!out.length) throw new BadRequestException('Ese rango no incluye los días elegidos');
    return out;
  }
  async blockConflicts(f: Facility, b: BlockInput, tx: Tx = this.db) {
    const occ = this.occurrences(b, f.timezone);
    const rows = await tx.spaceOccupancy.findMany({ where: { spaceId: { in: b.spaceIds }, startAt: { lt: occ[occ.length - 1].endAt }, endAt: { gt: occ[0].startAt } }, include: { blockout: true, space: true, bookingItem: { include: { booking: { include: { customer: true } } } } }, orderBy: { startAt: 'asc' } });
    const now = new Date();
    return rows.filter((r) => occ.some((o) => r.startAt < o.endAt && o.startAt < r.endAt) && !(r.bookingItem?.booking.status === 'HOLD' && r.bookingItem.booking.holdExpiresAt! < now)).map((r) => ({
      bookingId: r.bookingItem?.bookingId ?? null, name: r.blockout?.reason ?? r.bookingItem?.booking.customer?.name ?? 'Reserva en curso', space: r.space.name, date: localDate(r.startAt, f.timezone), start: minuteOf(r.startAt, f.timezone), end: minuteOf(r.endAt, f.timezone, localDate(r.startAt, f.timezone)),
    }));
  }
}

@Controller('orgs/:orgId/facilities/:facilityId')
@OrgAccess('schedule.manage')
export class FacilitySetupController {
  constructor(private db: Db, private cal: Calendar, private setup: SetupService, private audit: Audit, private reports: Reports, private settings: Settings) {}

  /** Precios por hora estándar: martes representa entre semana y sábado, el fin de semana. */
  private standard(f: FullFacility, s: FullFacility['spaces'][number]) {
    const rules = this.cal.rules(f, s.id, true), at = (d: number, m: number) => rateAt(cents(s.basePrice), rules, d, m).rate / 100;
    return { weekday: { day: at(2, 600), night: at(2, 1200) }, weekend: { day: at(6, 600), night: at(6, 1200) } };
  }
  private spaceRow(f: FullFacility, s: FullFacility['spaces'][number]) {
    const attr = (k: string) => s.attributes.find((a) => a.attribute.key === k);
    return {
      ...spaceDto(s), active: s.active, maxPlayers: s.maxPlayers, basePrice: Number(s.basePrice), ...this.standard(f, s),
      surface: attr('superficie')?.textValue ?? 'Sintético', length: attr('largo')?.numberValue ? Number(attr('largo')!.numberValue) : null, width: attr('ancho')?.numberValue ? Number(attr('ancho')!.numberValue) : null,
      images: f.images.filter((i) => i.spaceId === s.id).map((i) => ({ id: i.id, url: i.url })), customHours: f.hours.some((h) => h.spaceId === s.id),
    };
  }

  @Get() @Need('bookings.manage')
  async detail(@Fac() fac: Facility) {
    const f = await this.cal.facility({ id: fac.id });
    const { org: _o, spaces, hours: _h, specialHours: _s, priceRules: _p, images, ...rest } = f;
    return { ...rest, images: images.filter((i) => !i.spaceId).map((i) => ({ id: i.id, url: i.url })), spaces: spaces.map((s) => this.spaceRow(f, s)) };
  }
  @Patch()
  async update(@Fac() f: Facility, @Body(new ZPatch(facilitySchema.partial().extend({ searchable: z.boolean().optional() }))) b: any) {
    await this.db.facility.update({ where: { id: f.id }, data: b });
    return { id: f.id };
  }
  /** Envía la instalación a publicación; pasa por revisión si la plataforma lo exige. */
  @Post('publish') @HttpCode(200)
  async publish(@Fac() f: Facility) {
    if (f.status !== 'DRAFT') return { status: f.status };
    if (!(await this.db.bookableSpace.count({ where: { facilityId: f.id, active: true, archived: false } }))) throw new BadRequestException('Agrega al menos una cancha antes de publicar');
    const status = (await this.settings.all()).reviewNewFacilities === 'true' ? 'PENDING_REVIEW' : 'PUBLISHED';
    await this.db.facility.update({ where: { id: f.id }, data: { status } });
    return { status };
  }

  @Post('images') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024, files: 1 } }))
  async upload(@Fac() f: Facility, @UploadedFile() file: Express.Multer.File | undefined, @Query('spaceId') spaceId?: string) {
    if (!file) throw new BadRequestException('Elige una foto de hasta 6 MB');
    // Se decide el tipo por el contenido, no por el nombre ni por lo que diga el navegador.
    const h = file.buffer, ext = h.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg' : h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : h.subarray(0, 4).toString() === 'RIFF' && h.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!ext) throw new BadRequestException('Usa una foto JPG, PNG o WebP');
    if (spaceId) found(await this.db.bookableSpace.findFirst({ where: { id: spaceId, facilityId: f.id } }), 'No encontramos esa cancha');
    if ((await this.db.spaceImage.count({ where: { facilityId: f.id } })) >= 40) throw new BadRequestException('Llegaste al máximo de 40 fotos');
    await mkdir(config.uploads, { recursive: true });
    const name = `${randomUUID()}.${ext}`;
    await writeFile(path.join(config.uploads, name), h);
    const min = await this.db.spaceImage.aggregate({ where: { facilityId: f.id }, _min: { sort: true } });
    const img = await this.db.spaceImage.create({ data: { facilityId: f.id, spaceId: spaceId || null, url: `/uploads/${name}`, sort: (min._min.sort ?? 0) - 1 } });
    return { id: img.id, url: img.url };
  }
  @Delete('images/:id') @HttpCode(204)
  async removeImage(@Fac() f: Facility, @Param('id') id: string) {
    const i = found(await this.db.spaceImage.findFirst({ where: { id, facilityId: f.id } }));
    await this.db.spaceImage.delete({ where: { id } });
    if (i.url.startsWith('/uploads/')) await unlink(path.join(config.uploads, path.basename(i.url))).catch(() => {});
  }

  // Canchas
  @Post('spaces')
  async addSpace(@Fac() f: Facility, @Org() o: OrgCtx, @Body(new Z(spaceSchema)) b: z.infer<typeof spaceSchema>) { await this.setup.assertRoom(o.orgId, 'spaces'); return { id: (await this.setup.saveSpace(f, null, b)).id }; }
  @Patch('spaces/:id')
  async editSpace(@Fac() f: Facility, @Param('id') id: string, @Body(new ZPatch(spaceSchema.partial())) b: SpaceInput) {
    found(await this.db.bookableSpace.findFirst({ where: { id, facilityId: f.id } }), 'No encontramos esa cancha');
    await this.setup.saveSpace(f, id, b);
    return { id };
  }
  @Delete('spaces/:id') @HttpCode(204)
  async removeSpace(@Fac() f: Facility, @Param('id') id: string) {
    found(await this.db.bookableSpace.findFirst({ where: { id, facilityId: f.id } }), 'No encontramos esa cancha');
    if (await this.db.bookingItem.count({ where: { spaceId: id, booking: { status: { in: ['PENDING', 'CONFIRMED'] }, endAt: { gt: new Date() } } } })) throw new ConflictException('Esta cancha tiene reservas futuras. Muévelas o cancélalas primero.');
    if (await this.db.bookingItem.count({ where: { spaceId: id } })) await this.db.bookableSpace.update({ where: { id }, data: { archived: true, active: false } });
    else await this.db.bookableSpace.delete({ where: { id } });
  }

  // Horarios
  @Get('schedule')
  async schedule(@Fac() fac: Facility) {
    const f = await this.cal.facility({ id: fac.id }), today = localDate(new Date(), f.timezone);
    const blocks = await this.db.blockout.findMany({ where: { facilityId: f.id }, include: { occupancies: { select: { spaceId: true, endAt: true } } }, orderBy: { startAt: 'asc' } });
    const active = f.spaces.length, now = new Date(), old = new Date(Date.now() - 30 * 86400_000);
    return {
      today, spaces: f.spaces.map((s) => ({ id: s.id, name: s.name })), hours: f.hours.map(({ id: _i, facilityId: _f, ...h }) => h).sort((a, b) => a.weekday - b.weekday),
      specials: f.specialHours.filter((s) => s.date >= today).sort((a, b) => a.date.localeCompare(b.date)),
      blockouts: blocks.map((b) => {
        const ids = [...new Set(b.occupancies.map((o) => o.spaceId))], last = Math.max(...b.occupancies.map((o) => o.endAt.getTime()), b.endAt.getTime()), date = localDate(b.startAt, f.timezone);
        return { id: b.id, reason: b.reason, fromDate: date, fromMin: minuteOf(b.startAt, f.timezone), toDate: localDate(b.endAt, f.timezone), toMin: minuteOf(b.endAt, f.timezone), weekdays: b.weekdays, until: b.untilDate, spaces: b.allSpaces || ids.length === active ? 'Todas' : ids.map((i) => f.spaces.find((s) => s.id === i)?.name).filter(Boolean).join(', '), status: last < now.getTime() ? 'DONE' : b.startAt <= now && b.endAt > now ? 'NOW' : 'PLANNED', last };
      }).filter((b) => b.last > old.getTime()),
    };
  }
  @Put('hours') @HttpCode(204)
  async hours(@Fac() f: Facility, @Me() me: AuthUser, @Body(new Z(hourSchema)) b: z.infer<typeof hourSchema>) {
    if (b.spaceId) found(await this.db.bookableSpace.findFirst({ where: { id: b.spaceId, facilityId: f.id } }), 'No encontramos esa cancha');
    await this.db.$transaction([
      this.db.operatingHour.deleteMany({ where: { facilityId: f.id, spaceId: b.spaceId, weekday: { in: b.weekdays } } }),
      this.db.operatingHour.createMany({ data: b.weekdays.map((weekday) => ({ facilityId: f.id, spaceId: b.spaceId, weekday, open: b.open, openMin: b.openMin, closeMin: b.closeMin })) }),
    ]);
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PRICES', icon: 'clock', title: `${me.name} cambió el horario`, detail: `${b.open ? `${hhmm(b.openMin)} a ${hhmm(b.closeMin)}` : 'Cerrado'}, ${f.name}` });
  }
  @Delete('hours/:spaceId') @HttpCode(204)
  async resetHours(@Fac() f: Facility, @Param('spaceId') spaceId: string) { await this.db.operatingHour.deleteMany({ where: { facilityId: f.id, spaceId } }); }
  @Post('specials')
  async special(@Fac() f: Facility, @Body(new Z(specialSchema)) b: z.infer<typeof specialSchema>) {
    if (!b.closed && b.openMin == null && b.closeMin == null) throw new BadRequestException('Indica la apertura o el cierre de ese día');
    const data = b.closed ? { ...b, openMin: null, closeMin: null } : b;
    await this.db.specialHour.upsert({ where: { facilityId_date: { facilityId: f.id, date: b.date } }, create: { facilityId: f.id, ...data }, update: data });
    const affected = await this.db.booking.count({ where: { facilityId: f.id, status: { in: ['PENDING', 'CONFIRMED'] }, OR: b.closed ? [{ startAt: { gte: toInstant(b.date, 0, f.timezone), lt: toInstant(b.date, 1440, f.timezone) } }] : [{ startAt: { gte: toInstant(b.date, 0, f.timezone), lt: toInstant(b.date, b.openMin ?? 0, f.timezone) } }, { startAt: { lt: toInstant(b.date, 1440, f.timezone) }, endAt: { gt: toInstant(b.date, b.closeMin ?? 1440, f.timezone) } }] } });
    return { affected };
  }
  @Delete('specials/:id') @HttpCode(204)
  async removeSpecial(@Fac() f: Facility, @Param('id') id: string) { await this.db.specialHour.deleteMany({ where: { id, facilityId: f.id } }); }

  // Bloqueos
  private async blockSpaces(f: Facility, b: BlockInput) {
    const n = await this.db.bookableSpace.count({ where: { id: { in: b.spaceIds }, facilityId: f.id } });
    if (n !== new Set(b.spaceIds).size) throw new BadRequestException('Esa cancha no pertenece a la instalación');
  }
  @Post('blockouts/preview') @HttpCode(200)
  async preview(@Fac() f: Facility, @Body(new Z(blockSchema)) b: BlockInput) { await this.blockSpaces(f, b); return { conflicts: await this.setup.blockConflicts(f, b) }; }
  @Post('blockouts')
  async block(@Fac() f: Facility, @Me() me: AuthUser, @Body(new Z(blockSchema)) b: BlockInput) {
    await this.blockSpaces(f, b);
    const occ = this.setup.occurrences(b, f.timezone);
    try {
      return await this.db.$transaction(async (tx) => {
        await queueSpaces(tx, b.spaceIds);
        const conflicts = await this.setup.blockConflicts(f, b, tx);
        if (conflicts.length) throw new ConflictException({ message: 'Hay reservas en ese horario. Muévelas o cancélalas antes de bloquear.', code: 'SLOT_TAKEN', conflicts });
        await tx.spaceOccupancy.deleteMany({ where: { spaceId: { in: b.spaceIds }, bookingItem: { booking: { status: 'HOLD', holdExpiresAt: { lt: new Date() } } } } });
        const all = (await tx.bookableSpace.count({ where: { facilityId: f.id, archived: false } })) === b.spaceIds.length;
        const x = await tx.blockout.create({ data: { facilityId: f.id, reason: b.reason, ...occ[0], weekdays: b.weekdays, untilDate: b.weekdays.length ? (b.until ?? addDays(b.fromDate, 84)) : null, allSpaces: all, createdBy: me.id } });
        await tx.spaceOccupancy.createMany({ data: [...b.spaceIds].sort().flatMap((spaceId) => occ.map((o) => ({ spaceId, blockoutId: x.id, ...o }))) });
        await this.audit.log({ orgId: f.orgId, actor: me, category: 'BOOKINGS', icon: 'prohibit', title: `${me.name} bloqueó un horario`, detail: `${b.reason}, ${f.name}` }, tx);
        return { id: x.id };
      });
    } catch (e) {
      if (isOverlapError(e)) throw new ConflictException({ message: 'Alguien acaba de reservar en ese horario', code: 'SLOT_TAKEN' });
      throw e;
    }
  }
  @Delete('blockouts/:id') @HttpCode(204)
  async unblock(@Fac() f: Facility, @Me() me: AuthUser, @Param('id') id: string) {
    const b = found(await this.db.blockout.findFirst({ where: { id, facilityId: f.id } }));
    await this.db.blockout.delete({ where: { id } });
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'BOOKINGS', icon: 'lock-open', title: `${me.name} quitó un bloqueo`, detail: `${b.reason}, ${f.name}` });
  }

  // Tarifas
  @Get('prices')
  async prices(@Fac() fac: Facility) {
    const f = await this.cal.facility({ id: fac.id }), o = f.hours.filter((h) => !h.spaceId && h.open);
    const types = [...new Map(f.spaces.map((s) => [s.type.id, s.type])).values()].sort((a, b) => a.players - b.players);
    return {
      open: Math.min(...o.map((h) => h.openMin), 1440), close: Math.max(...o.map((h) => h.closeMin), 0), spaces: f.spaces.map((s) => ({ id: s.id, name: s.name, typeId: s.type.id, base: Number(s.basePrice) })),
      types: types.map((t) => {
        const s = f.spaces.find((x) => x.type.id === t.id)!, rules = this.cal.rules(f, s.id);
        return { id: t.id, name: t.name, ...this.standard(f, s), grid: Array.from({ length: 24 }, (_, h) => [1, 2, 3, 4, 5, 6, 7].map((d) => rateAt(cents(s.basePrice), rules, d, h * 60).rate / 100)) };
      }),
      rules: f.priceRules.filter((r) => !r.standard).map((r) => ({ id: r.id, name: r.name, weekdays: r.weekdays, startMin: r.startMin, endMin: r.endMin, price: Number(r.price), spaceIds: r.spaces.map((s) => s.spaceId) })),
    };
  }
  private async ruleSpaces(f: Facility, ids: string[]) {
    if ((await this.db.bookableSpace.count({ where: { id: { in: ids }, facilityId: f.id } })) !== new Set(ids).size) throw new BadRequestException('Esa cancha no pertenece a la instalación');
  }
  @Post('prices')
  async addRule(@Fac() f: Facility, @Me() me: AuthUser, @Body(new Z(ruleSchema)) b: z.infer<typeof ruleSchema>) {
    await this.ruleSpaces(f, b.spaceIds);
    const { spaceIds, price, ...data } = b, min = await this.db.priceRule.aggregate({ where: { facilityId: f.id, standard: false }, _min: { sort: true } });
    const r = await this.db.priceRule.create({ data: { ...data, price: dollars(price), facilityId: f.id, sort: (min._min.sort ?? 0) - 1, spaces: { create: spaceIds.map((spaceId) => ({ spaceId })) } } });
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PRICES', icon: 'tag', title: `${me.name} creó la tarifa ${b.name}`, detail: `${usd(price)} la hora, ${f.name}` });
    return { id: r.id };
  }
  @Put('prices/order') @HttpCode(204)
  async order(@Fac() f: Facility, @Body(new Z(z.object({ ids: z.array(z.uuid()).max(100) }))) b: { ids: string[] }) {
    await this.db.$transaction(b.ids.map((id, sort) => this.db.priceRule.updateMany({ where: { id, facilityId: f.id, standard: false }, data: { sort } })));
  }
  @Put('prices/standard') @HttpCode(204)
  async saveStandard(@Fac() f: Facility, @Me() me: AuthUser, @Body(new Z(standardSchema)) b: Standard) {
    const s = found(await this.db.bookableSpace.findFirst({ where: { facilityId: f.id, spaceTypeId: b.typeId, archived: false }, include: { type: true } }));
    await this.db.$transaction((tx) => this.setup.setStandard(tx, f.id, b));
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PRICES', icon: 'tag', title: `${me.name} cambió los precios de ${s.type.name.toLowerCase()}`, detail: `Entre semana ${usd(b.weekday.day)} y ${usd(b.weekday.night)}, fin de semana ${usd(b.weekend.day)} y ${usd(b.weekend.night)}, ${f.name}` });
  }
  @Patch('prices/:id')
  async editRule(@Fac() f: Facility, @Me() me: AuthUser, @Param('id') id: string, @Body(new Z(ruleSchema)) b: z.infer<typeof ruleSchema>) {
    const old = found(await this.db.priceRule.findFirst({ where: { id, facilityId: f.id, standard: false } }));
    await this.ruleSpaces(f, b.spaceIds);
    const { spaceIds, price, ...data } = b;
    await this.db.priceRule.update({ where: { id }, data: { ...data, price: dollars(price), spaces: { deleteMany: {}, create: spaceIds.map((spaceId) => ({ spaceId })) } } });
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PRICES', icon: 'tag', title: `${me.name} cambió la tarifa ${b.name}`, detail: `De ${usd(cents(old.price))} a ${usd(price)}, ${f.name}` });
    return { id };
  }
  @Delete('prices/:id') @HttpCode(204)
  async removeRule(@Fac() f: Facility, @Me() me: AuthUser, @Param('id') id: string) {
    const old = found(await this.db.priceRule.findFirst({ where: { id, facilityId: f.id, standard: false } }));
    await this.db.priceRule.delete({ where: { id } });
    await this.audit.log({ orgId: f.orgId, actor: me, category: 'PRICES', icon: 'tag', title: `${me.name} eliminó la tarifa ${old.name}`, detail: f.name });
  }

  @Get('reports') @Need('reports.view')
  async report(@Fac() f: Facility, @Org() o: OrgCtx, @Query('from', new Z(zDate)) from: string, @Query('to', new Z(zDate)) to: string) {
    if (to < from || to > addDays(from, 186)) throw new BadRequestException('Elige un rango de hasta 6 meses');
    return this.reports.facility(f.id, from, to, o.orgId);
  }
}

@Controller('orgs/:orgId')
@OrgAccess('bookings.manage')
export class OrgController {
  constructor(private db: Db, private setup: SetupService, private audit: Audit, private notify: Notifier) {}

  @Get()
  async context(@Org() o: OrgCtx) {
    const org = found(await this.db.organization.findUnique({ where: { id: o.orgId }, include: { facilities: { where: o.facilityIds ? { id: { in: o.facilityIds } } : {}, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, slug: true, sector: true, city: true, status: true, timezone: true } } } }));
    return { id: org.id, name: org.name, role: o.role, permissions: o.permissions, support: o.support, onboardingStep: org.onboardingStep, suspended: !!org.suspendedAt, facilities: org.facilities };
  }
  @Get('facilities')
  async facilities(@Org() o: OrgCtx) {
    const rows = await this.db.facility.findMany({ where: { orgId: o.orgId, ...(o.facilityIds ? { id: { in: o.facilityIds } } : {}) }, orderBy: { createdAt: 'asc' }, include: { images: { where: { spaceId: null }, orderBy: { sort: 'asc' }, take: 1 }, spaces: { where: { archived: false }, select: { id: true } }, access: { select: { memberId: true } } } });
    const owners = await this.db.organizationMember.count({ where: { orgId: o.orgId, role: 'OWNER', status: 'ACTIVE' } });
    // Lo que se ve al elegir dónde entrar: cuántas reservas hay hoy y cuántas esperan confirmación.
    const today = await Promise.all(rows.map((f) => { const d = localDate(new Date(), f.timezone); return this.db.booking.count({ where: { facilityId: f.id, status: { in: [...SOLD, 'PENDING'] }, startAt: { gte: toInstant(d, 0, f.timezone), lt: toInstant(d, 1440, f.timezone) } } }); }));
    const pending = new Map((await this.db.booking.groupBy({ by: ['facilityId'], where: { facilityId: { in: rows.map((f) => f.id) }, status: 'PENDING', endAt: { gt: new Date() } }, _count: true })).map((g) => [g.facilityId, g._count]));
    return rows.map((f, i) => ({ id: f.id, name: f.name, slug: f.slug, sector: f.sector, city: f.city, today: today[i], pending: pending.get(f.id) ?? 0, status: f.status, searchable: f.searchable, image: f.images[0]?.url ?? 'scene:night', spaces: f.spaces.length, people: f.access.length + owners }));
  }
  @Post('facilities') @Need('team.manage')
  async addFacility(@Org() o: OrgCtx, @Body(new Z(facilitySchema)) b: z.infer<typeof facilitySchema>) { await this.setup.assertRoom(o.orgId, 'facilities'); return { id: (await this.setup.createFacility(o.orgId, b)).id }; }

  // Equipo
  @Get('team') @Need('team.manage')
  async team(@Org() o: OrgCtx) {
    const [members, facilities, rows] = await Promise.all([
      this.db.organizationMember.findMany({ where: { orgId: o.orgId }, include: { user: { select: { name: true } }, access: true }, orderBy: { createdAt: 'asc' } }),
      this.db.facility.findMany({ where: { orgId: o.orgId }, select: { id: true, name: true } }), this.db.rolePermission.findMany(),
    ]);
    return { facilities, members: members.map((m) => ({ id: m.id, name: m.user?.name ?? m.name ?? m.email.split('@')[0], email: m.email, role: m.role, status: m.status, me: m.userId === o.user.id, facilityIds: m.access.map((a) => a.facilityId) })), matrix: Object.entries(PERMISSIONS).map(([code, name]) => ({ name, roles: ['OWNER', 'MANAGER', 'STAFF'].map((r) => rows.some((x) => x.roleCode === r && x.permissionCode === code)) })) };
  }
  private async ownFacilities(orgId: string, ids: string[]) { if ((await this.db.facility.count({ where: { orgId, id: { in: ids } } })) !== new Set(ids).size) throw new BadRequestException('Esa instalación no es de tu negocio'); }
  @Post('team') @Need('team.manage')
  async invite(@Org() o: OrgCtx, @Me() me: AuthUser, @Body(new Z(inviteSchema)) b: z.infer<typeof inviteSchema>) {
    await this.setup.assertRoom(o.orgId, 'members');
    await this.ownFacilities(o.orgId, b.facilityIds);
    if (await this.db.organizationMember.findUnique({ where: { orgId_email: { orgId: o.orgId, email: b.email } } })) throw new BadRequestException({ message: 'Esa persona ya está en tu equipo', field: 'email' });
    const org = found(await this.db.organization.findUnique({ where: { id: o.orgId } }));
    const m = await this.db.organizationMember.create({ data: { orgId: o.orgId, email: b.email, role: b.role, access: { create: b.facilityIds.map((facilityId) => ({ facilityId })) } } });
    await this.notify.email(b.email, `${me.name} te invitó a ${org.name} en Canchea`, `Entra o crea tu cuenta con este correo (${b.email}) y verás el panel de ${org.name}.\n${config.appUrl}/crear-cuenta?correo=${encodeURIComponent(b.email)}`);
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PERMISSIONS', icon: 'user-plus', title: `${me.name} invitó a ${b.email}`, detail: `${b.role === 'MANAGER' ? 'Administrador' : 'Recepción'} en ${org.name}` });
    return { id: m.id };
  }
  @Patch('team/:id') @Need('team.manage')
  async editMember(@Org() o: OrgCtx, @Me() me: AuthUser, @Param('id') id: string, @Body(new Z(inviteSchema.omit({ email: true }).extend({ active: z.boolean() }))) b: { role: 'MANAGER' | 'STAFF'; facilityIds: string[]; active: boolean }) {
    const m = found(await this.db.organizationMember.findFirst({ where: { id, orgId: o.orgId } }));
    if (m.role === 'OWNER') throw new BadRequestException('No se puede cambiar a la persona propietaria');
    await this.ownFacilities(o.orgId, b.facilityIds);
    await this.db.organizationMember.update({ where: { id }, data: { role: b.role, status: !b.active ? 'DISABLED' : m.userId ? 'ACTIVE' : 'INVITED', access: { deleteMany: {}, create: b.facilityIds.map((facilityId) => ({ facilityId })) } } });
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PERMISSIONS', icon: 'user-gear', title: `${me.name} cambió el acceso de ${m.name ?? m.email}`, detail: !b.active ? 'Sin acceso' : b.role === 'MANAGER' ? 'Administrador' : 'Recepción' });
    return { id };
  }
  @Delete('team/:id') @HttpCode(204) @Need('team.manage')
  async removeMember(@Org() o: OrgCtx, @Me() me: AuthUser, @Param('id') id: string) {
    const m = found(await this.db.organizationMember.findFirst({ where: { id, orgId: o.orgId } }));
    if (m.role === 'OWNER') throw new BadRequestException('No se puede quitar a la persona propietaria');
    await this.db.organizationMember.delete({ where: { id } });
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PERMISSIONS', icon: 'user-minus', title: `${me.name} quitó a ${m.name ?? m.email} del equipo`, detail: m.email });
  }

  // Liquidaciones y suscripción
  @Get('payouts') @Need('billing.manage')
  async payouts(@Org() o: OrgCtx) {
    const [rows, account, rule] = await Promise.all([
      this.db.payout.findMany({ where: { orgId: o.orgId }, orderBy: { periodStart: 'desc' }, take: 30 }), this.db.organizationPaymentAccount.findUnique({ where: { orgId: o.orgId } }),
      this.db.commissionRule.findFirst({ where: { orgId: o.orgId, active: true, validFrom: { lte: new Date() }, OR: [{ validTo: null }, { validTo: { gt: new Date() } }] }, orderBy: [{ priority: 'desc' }, { validFrom: 'desc' }] }),
    ]);
    return { account, percent: rule ? Number(rule.percent) : null, rows: rows.map((p) => ({ ...p, gross: Number(p.gross), commission: Number(p.commission), net: Number(p.net) })) };
  }
  @Put('payout-account') @Need('billing.manage')
  async account(@Org() o: OrgCtx, @Me() me: AuthUser, @Body(new Z(accountSchema)) b: z.infer<typeof accountSchema>) {
    const r = await this.db.organizationPaymentAccount.upsert({ where: { orgId: o.orgId }, create: { orgId: o.orgId, ...b }, update: b });
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PAYMENTS', icon: 'bank', title: `${me.name} cambió la cuenta de cobro`, detail: `Termina en ${b.last4}` });
    return r;
  }
  @Get('subscription') @Need('billing.manage')
  async subscription(@Org() o: OrgCtx) {
    const l = await this.setup.limits(o.orgId), plans = await this.db.plan.findMany({ where: { OR: [{ active: true }, { id: l.plan?.id }] }, orderBy: { sort: 'asc' } });
    const invoices = l.sub ? await this.db.subscriptionInvoice.findMany({ where: { subscriptionId: l.sub.id }, orderBy: { issuedAt: 'desc' }, take: 24 }) : [];
    return { status: l.sub?.status, renewsAt: l.sub?.renewsAt, cardLast4: l.sub?.cardLast4, planId: l.plan?.id, usage: { facilities: l.facilities, spaces: l.spaces, members: l.members }, plans: plans.map((p) => ({ ...p, price: Number(p.price) })), invoices: invoices.map((i) => ({ ...i, amount: Number(i.amount) })) };
  }
  @Post('subscription/plan') @HttpCode(200) @Need('billing.manage')
  async changePlan(@Org() o: OrgCtx, @Me() me: AuthUser, @Body(new Z(z.object({ planId: z.uuid() }))) b: { planId: string }) {
    const p = found(await this.db.plan.findFirst({ where: { id: b.planId, active: true } }), 'Ese plan ya no está disponible'), l = await this.setup.limits(o.orgId);
    const over = [p.maxFacilities != null && l.facilities > p.maxFacilities && `${p.maxFacilities} instalaciones`, p.maxSpaces != null && l.spaces > p.maxSpaces && `${p.maxSpaces} canchas`, p.maxMembers != null && l.members > p.maxMembers && `${p.maxMembers} personas`].filter(Boolean);
    if (over.length) throw new BadRequestException(`El plan ${p.name} permite hasta ${over.join(', ')}. Reduce tu uso antes de cambiar.`);
    await this.db.subscription.update({ where: { orgId: o.orgId }, data: { planId: p.id } });
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PLATFORM', icon: 'crown', title: `${me.name} cambió al plan ${p.name}`, detail: `${usd(cents(p.price))} al mes desde la próxima renovación` });
    return { planId: p.id };
  }

  // Configuración
  @Get('settings') @Need('team.manage')
  async settings(@Org() o: OrgCtx) { return this.db.organization.findUnique({ where: { id: o.orgId }, select: { autoConfirm: true, depositPercent: true, maxAdvanceDays: true, cancelPolicy: true, collectMode: true, notifyNewBooking: true, notifyCancellation: true, notifyTransfer: true, notifyDailySummary: true } }); }
  @Put('settings') @HttpCode(204) @Need('team.manage')
  async saveSettings(@Org() o: OrgCtx, @Me() me: AuthUser, @Body(new Z(settingsSchema)) b: z.infer<typeof settingsSchema>) {
    await this.db.organization.update({ where: { id: o.orgId }, data: b });
    await this.audit.log({ orgId: o.orgId, actor: me, category: 'PERMISSIONS', icon: 'gear', title: `${me.name} cambió la configuración`, detail: `Anticipo ${b.depositPercent} %, reservas hasta ${b.maxAdvanceDays} días antes` });
  }

  // Alta del complejo (pasos 2 a 5)
  @Get('onboarding') @Need('team.manage')
  async onboarding(@Org() o: OrgCtx) {
    const org = found(await this.db.organization.findUnique({ where: { id: o.orgId }, include: { facilities: { orderBy: { createdAt: 'asc' }, take: 1 }, members: { where: { role: 'OWNER' }, include: { user: true }, take: 1 } } }));
    return { step: org.onboardingStep, org: { name: org.name, ruc: org.ruc, phone: org.phone, channels: org.intakeChannels, ownerName: org.members[0]?.user?.name }, depositPercent: org.depositPercent, facility: org.facilities[0] ?? null };
  }
  @Post('onboarding/step') @HttpCode(204) @Need('team.manage')
  async step(@Org() o: OrgCtx, @Body(new Z(z.object({ step: z.number().int().min(1).max(6) }))) b: { step: number }) { await this.db.organization.updateMany({ where: { id: o.orgId, onboardingStep: { lt: b.step } }, data: { onboardingStep: b.step } }); }
  @Put('onboarding/prices') @HttpCode(204) @Need('team.manage')
  async onboardPrices(@Org() o: OrgCtx, @Body(new Z(onboardPricesSchema)) b: z.infer<typeof onboardPricesSchema>) {
    const f = found(await this.db.facility.findFirst({ where: { orgId: o.orgId }, orderBy: { createdAt: 'asc' }, include: { spaces: { where: { archived: false } } } }), 'Primero registra tu instalación');
    if (b.hours.some((h) => h.closeMin <= h.openMin)) throw new BadRequestException('La hora de cierre debe ser posterior a la de apertura');
    await this.db.$transaction(async (tx) => {
      for (const h of b.hours) {
        await tx.operatingHour.deleteMany({ where: { facilityId: f.id, spaceId: null, weekday: { in: h.weekdays } } });
        await tx.operatingHour.createMany({ data: h.weekdays.map((weekday) => ({ facilityId: f.id, weekday, openMin: h.openMin, closeMin: h.closeMin })) });
      }
      for (const p of b.prices) await this.setup.setStandard(tx, f.id, p);
      await tx.organization.update({ where: { id: o.orgId }, data: { depositPercent: b.depositPercent } });
    });
  }
}

@Controller('onboarding')
@LoggedIn()
export class OnboardingController {
  constructor(private db: Db, private settings: Settings) {}
  /** Paso 1: crea el negocio con la persona como propietaria, plan de prueba y comisión inicial. */
  @Post()
  async create(@Me() me: AuthUser, @Body(new Z(orgSchema)) b: z.infer<typeof orgSchema>) {
    if ((await this.db.organizationMember.count({ where: { userId: me.id, role: 'OWNER' } })) >= 5) throw new BadRequestException('Llegaste al máximo de negocios por cuenta');
    const s = await this.settings.all(), plan = found(await this.db.plan.findFirst({ where: { active: true, name: 'Pro' } }) ?? await this.db.plan.findFirst({ where: { active: true }, orderBy: { sort: 'asc' } }), 'No hay planes disponibles');
    const org = await this.db.organization.create({
      data: {
        name: b.name, ruc: b.ruc, phone: b.phone, intakeChannels: b.channels, onboardingStep: 2,
        members: { create: { userId: me.id, email: me.email, name: b.ownerName, role: 'OWNER', status: 'ACTIVE' } },
        subscription: { create: { planId: plan.id, status: 'TRIAL', renewsAt: new Date(Date.now() + Number(s.trialDays) * 86400_000) } },
        commissionRules: { create: { percent: Number(s.defaultCommission), validFrom: new Date(), reason: 'Tarifa inicial' } },
      },
    });
    return { id: org.id };
  }
  @Put(':orgId') @HttpCode(204) @OrgAccess('team.manage')
  async update(@Param('orgId') orgId: string, @Body(new Z(orgSchema)) b: z.infer<typeof orgSchema>) { await this.db.organization.update({ where: { id: orgId }, data: { name: b.name, ruc: b.ruc, phone: b.phone, intakeChannels: b.channels } }); }
}

@Module({ providers: [SetupService, Reports], controllers: [FacilitySetupController, OrgController, OnboardingController], exports: [Reports] })
export class PanelSetupModule {}
export type { Permission, Prisma };
export { ROLE_PERMISSIONS };
