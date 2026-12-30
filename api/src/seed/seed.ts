/**
 * Datos iniciales.
 *   node dist/seed/seed.js            catálogo + datos de demostración (solo desarrollo)
 *   node dist/seed/seed.js --base     solo catálogo; crea la primera cuenta con ADMIN_EMAIL y ADMIN_PASSWORD
 *   node dist/seed/seed.js --reset    borra todo y vuelve a cargar la demostración (solo desarrollo)
 * La demostración es relativa al día de hoy e imita los datos de los diseños.
 */
process.env.JOBS = 'off';
process.env.QUIET = '1';
import { Channel, Prisma, PrismaClient, RoleCode } from '@prisma/client';
import { NestFactory } from '@nestjs/core';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { config, PERMISSIONS, ROLE_PERMISSIONS, ROOT } from '../core/core';
import { addDays, cents, dateRange, freeCancelUntil, Interval, isFree, localDate, NIGHT, openingFor, percentOf, quote, Rule, toInstant, weekdayOf } from '../core/domain';

const db = new PrismaClient();
const Z = 'America/Guayaquil', DAY = 86400_000;
const now = new Date(), today = localDate(now, Z);

// Aleatorio con semilla: la demostración sale igual cada vez.
let seed = 20261223;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const at = (date: string, h: number) => toInstant(date, Math.round(h * 60), Z);

const SECTORS: Record<string, [string, number, number][]> = {
  Guayaquil: [['Samanes', -2.103, -79.903], ['Alborada', -2.133, -79.904], ['Urdesa', -2.168, -79.909], ['Los Ceibos', -2.166, -79.939], ['Sauces', -2.124, -79.89], ['Garzota', -2.142, -79.888], ['Vía a la costa', -2.176, -80.0], ['Centro', -2.193, -79.882], ['Kennedy', -2.17, -79.898], ['Mucho Lote', -2.09, -79.893], ['Sur', -2.225, -79.892]],
  Samborondón: [['La Puntilla', -2.143, -79.866], ['Entre Ríos', -2.137, -79.863], ['Ciudad Celeste', -2.107, -79.868]],
  Durán: [['El Recreo', -2.18, -79.812], ['Centro', -2.171, -79.836]],
  Daule: [['La Aurora', -2.06, -79.897], ['Centro', -1.862, -79.978]],
  Quito: [['La Carolina', -0.183, -78.484], ['Cumbayá', -0.201, -78.43], ['La Mariscal', -0.203, -78.491], ['Quitumbe', -0.296, -78.551], ['Carcelén', -0.09, -78.472], ['Valle de los Chillos', -0.3, -78.448]],
  Cuenca: [['Centro histórico', -2.897, -79.004], ['El Ejido', -2.907, -79.006], ['Totoracocha', -2.892, -78.978], ['Challuabamba', -2.856, -78.926]],
};

export async function base() {
  const roleNames: Record<RoleCode, string> = { SUPER_ADMIN: 'Superadministración', SUPPORT: 'Soporte', OWNER: 'Propietario', MANAGER: 'Administrador', STAFF: 'Recepción', CUSTOMER: 'Jugador' };
  await db.role.createMany({ data: Object.entries(roleNames).map(([code, name]) => ({ code: code as RoleCode, name })), skipDuplicates: true });
  await db.permission.createMany({ data: Object.entries(PERMISSIONS).map(([code, name]) => ({ code, name })), skipDuplicates: true });
  await db.rolePermission.createMany({ data: Object.entries(ROLE_PERMISSIONS).flatMap(([r, ps]) => ps.map((permissionCode) => ({ roleCode: r as RoleCode, permissionCode }))), skipDuplicates: true });
  await db.sector.createMany({ data: Object.entries(SECTORS).flatMap(([city, list]) => list.map(([name, lat, lng], sort) => ({ name, lat, lng, sort, city }))), skipDuplicates: true });
  await db.sport.createMany({ data: [['futbol', 'Fútbol', 'Fútbol 5, 7, 9 y 11', 'soccer-ball', true], ['tenis', 'Tenis', 'Individual y dobles', 'tennis-ball', false], ['padel', 'Pádel', 'Individual y dobles', 'racquet', false], ['basquet', 'Básquet', 'Completa y media cancha', 'basketball', false], ['voley', 'Vóley y ecuavóley', 'Por configurar', 'volleyball', false]].map(([id, name, subtitle, icon, active], sort) => ({ id, name, subtitle, icon, active, sort }) as Prisma.SportCreateManyInput), skipDuplicates: true });
  const types: [string, string, number, boolean][] = [['futbol', 'Fútbol 5', 10, true], ['futbol', 'Fútbol 7', 14, true], ['futbol', 'Fútbol 9', 18, true], ['futbol', 'Fútbol 11', 22, false], ['padel', 'Individual', 2, true], ['padel', 'Dobles', 4, true], ['tenis', 'Individual', 2, true], ['tenis', 'Dobles', 4, true], ['basquet', 'Media cancha', 6, true], ['basquet', 'Completa', 10, true]];
  await db.spaceType.createMany({ data: types.map(([sportId, name, players, active], sort) => ({ sportId, name, players, active, sort })), skipDuplicates: true });
  const attrs: [string, string, string, string[], string | null, boolean, boolean][] = [['superficie', 'Superficie', 'OPTION', ['Sintético', 'Césped natural', 'Cemento'], null, true, false], ['techada', 'Techada', 'BOOL', [], null, true, true], ['iluminacion', 'Iluminación', 'BOOL', [], null, true, true], ['largo', 'Largo', 'NUMBER', [], 'm', false, false], ['ancho', 'Ancho', 'NUMBER', [], 'm', false, false], ['petos', 'Incluye petos', 'BOOL', [], null, false, false]];
  await db.attributeDef.createMany({ data: attrs.map(([key, name, dataType, options, unit, required, filterable], sort) => ({ sportId: 'futbol', key, name, dataType, options, unit, required, filterable, sort })), skipDuplicates: true });
  await db.plan.createMany({ data: [{ name: 'Básico', price: 29, maxFacilities: 1, maxSpaces: 3, maxMembers: 2, feature: 'Reportes del mes', sort: 0 }, { name: 'Pro', price: 59, maxFacilities: 3, maxSpaces: 10, maxMembers: 10, feature: 'Todos los reportes', sort: 1 }, { name: 'Cadena', price: 119, feature: 'Soporte prioritario', sort: 2 }], skipDuplicates: true });
}

// ───── Demostración ─────

interface Court { id: string; name: string; five: boolean; base: number; rules: Rule[] }
interface Fac { id: string; orgId: string; name: string; courts: Court[]; hours: any[]; specials: any[]; density: number; since: string }
interface Cust { id: string; name: string; userId: string | null }
type PayMode = 'FULL' | 'DEPOSIT' | 'DUE' | 'VALIDATING';

const rows = {
  bookings: [] as Prisma.BookingCreateManyInput[], items: [] as Prisma.BookingItemCreateManyInput[], occ: [] as Prisma.SpaceOccupancyCreateManyInput[], events: [] as Prisma.BookingEventCreateManyInput[],
  payments: [] as Prisma.PaymentCreateManyInput[], refunds: [] as Prisma.RefundCreateManyInput[], commissions: [] as Prisma.CommissionCreateManyInput[],
};
const busy = new Map<string, (Interval & { date: string })[]>();
const ruleOf = new Map<string, (at: Date) => number>();

function add(f: Fac, c: Court, cust: Cust, o: { date: string; start: number; minutes: number; channel: Channel; pay: PayMode; status?: 'PENDING' | 'CANCELLED' | 'NO_SHOW'; created?: Date; number?: number; method?: 'CARD' | 'TRANSFER' | 'CASH'; refund?: boolean }): string | null {
  const slot = { start: o.start * 60, end: o.start * 60 + o.minutes }, open = openingFor(c.id, o.date, f.hours, f.specials);
  if (!open || slot.start < open.start || slot.end > open.end) return null;
  const list = busy.get(c.id) ?? busy.set(c.id, []).get(c.id)!;
  if (o.status !== 'CANCELLED' && !isFree(list.filter((b) => b.date === o.date), slot)) return null;
  const id = randomUUID(), itemId = randomUUID(), startAt = toInstant(o.date, slot.start, Z), endAt = toInstant(o.date, slot.end, Z);
  const createdAt = o.created ?? new Date(Math.min(now.getTime() - 60_000, startAt.getTime() - (o.channel === 'WALK_IN' ? 0.1 : 0.4 + rnd() * 3) * DAY));
  const q = quote(c.base, c.rules, weekdayOf(o.date), slot), online = o.channel === 'WEB' || o.channel === 'MOBILE';
  const over = endAt <= now, status = o.status === 'CANCELLED' || o.status === 'NO_SHOW' ? o.status : over ? 'COMPLETED' : o.status === 'PENDING' ? 'PENDING' : startAt <= now ? 'IN_PLAY' : 'CONFIRMED';
  const method = o.method ?? (online ? 'CARD' : pick(['CASH', 'CASH', 'TRANSFER'] as const)), deposit = percentOf(q.cents, 50);
  let paid = 0;
  const pay = (amount: number, m: 'CARD' | 'TRANSFER' | 'CASH', when: Date, wait = false) => {
    const pid = randomUUID(), card = m === 'CARD' && online;
    rows.payments.push({ id: pid, bookingId: id, amount: amount / 100, method: m, status: wait ? 'PENDING_VALIDATION' : 'PAID', collectedBy: card ? 'PLATFORM' : 'DIRECT', cardLast4: card ? '4242' : null, providerRef: card ? `demo_${pid}` : null, createdAt: when });
    if (!wait) paid += amount;
    return pid;
  };
  const first = online ? new Date(createdAt.getTime() + 60_000) : over ? startAt : createdAt;
  let pid = '';
  if (o.pay === 'FULL' || (o.pay === 'DEPOSIT' && over && status === 'COMPLETED')) {
    if (o.pay === 'DEPOSIT') { pid = pay(deposit, method, first); pay(q.cents - deposit, 'CASH', startAt); } else pid = pay(q.cents, method, first);
  } else if (o.pay === 'DEPOSIT') pid = pay(deposit, method, first);
  else if (o.pay === 'VALIDATING') pay(deposit, 'TRANSFER', first, true);
  if (o.refund && pid) { rows.refunds.push({ bookingId: id, paymentId: pid, amount: paid / 100, reason: 'Lluvia o cancha en mal estado', createdAt: new Date(Math.min(now.getTime(), startAt.getTime() - 14 * 3600_000)) }); paid = 0; }

  rows.bookings.push({ id, number: o.number, orgId: f.orgId, facilityId: f.id, customerId: cust.id, channel: o.channel, status, startAt, endAt, total: q.cents / 100, paid: paid / 100, depositPercent: 50, cancelPolicy: 'MODERATE', freeCancelUntil: freeCancelUntil(startAt, 'MODERATE'), createdAt, createdById: online ? cust.userId : null, reminderSentAt: startAt <= now ? new Date(startAt.getTime() - 3 * 3600_000) : null, ...(status === 'CANCELLED' ? { cancelledAt: new Date(Math.min(now.getTime(), startAt.getTime() - 14 * 3600_000)), cancelReason: 'No completamos el equipo' } : {}) });
  rows.items.push({ id: itemId, bookingId: id, spaceId: c.id, price: q.cents / 100, breakdown: q.parts.map((p) => ({ ...p, rate: p.rate / 100 })) });
  if (status !== 'CANCELLED') { list.push({ ...slot, date: o.date }); rows.occ.push({ spaceId: c.id, startAt, endAt, bookingItemId: itemId }); }
  const where = { WEB: 'la web', MOBILE: 'la app', WHATSAPP: 'WhatsApp', PHONE: 'teléfono', WALK_IN: 'el complejo', ADMIN: 'el panel', OTHER: 'otro canal' }[o.channel], ev = (type: string, title: string, detail: string, m: number) => rows.events.push({ bookingId: id, type, title, detail, createdAt: new Date(createdAt.getTime() + m * 60_000) });
  ev('CREATED', `Reserva creada desde ${where}`, cust.name, 0);
  if (online && o.pay === 'DEPOSIT') ev('PAYMENT', `Anticipo recibido, $${(deposit / 100).toFixed(2).replace('.', ',')}`, 'Tarjeta', 1);
  if (online && o.pay === 'FULL') ev('PAYMENT', `Pago total recibido, $${(q.cents / 100).toFixed(2).replace('.', ',')}`, 'Tarjeta', 1);
  if (o.pay === 'VALIDATING') ev('PAYMENT_PENDING', `Transferencia por validar, $${(deposit / 100).toFixed(2).replace('.', ',')}`, 'El complejo confirma cuando recibe el pago', 1);
  if (status !== 'PENDING' && status !== 'CANCELLED') ev('CONFIRMED', 'Reserva confirmada', 'Automático', 1.2);
  if (online) {
    const percent = ruleOf.get(f.orgId)!(createdAt), none = status === 'CANCELLED' && !paid;
    rows.commissions.push({ bookingId: id, orgId: f.orgId, base: q.cents / 100, percent, amount: percentOf(q.cents, percent) / 100, status: none ? 'CANCELLED' : 'PENDING', createdAt });
  }
  return id;
}

export async function demo() {
  const password = process.env.SEED_PASSWORD || /^SEED_PASSWORD=(.+)$/m.exec(readFileSync(path.join(ROOT, '.env.example'), 'utf8'))?.[1]?.trim();
  if (!password) throw new Error('Define SEED_PASSWORD para las cuentas de demostración.');
  const passwordHash = await bcrypt.hash(password, 10);
  const month0 = `${today.slice(0, 7)}-01`, back = (n: number) => { let d = month0; for (let i = 0; i < n; i++) d = `${addDays(d, -1).slice(0, 7)}-01`; return d; };
  const begin = back(4), prevMonth = back(1);

  // Personas
  const users = new Map<string, string>();
  const user = async (name: string, email: string, extra: Partial<Prisma.UserCreateManyInput> = {}) => {
    const u = await db.user.create({ data: { name, email, phone: null, passwordHash, emailVerifiedAt: at(begin, 9), createdAt: new Date(at(begin, 9).getTime() + users.size * 1000), ...extra } });
    users.set(name, u.id); return u.id;
  };
  const andres = await user('Andrés Vera', 'andres.vera@correo.com', { phone: '+593985550142', sector: 'Samanes' });
  const carla = await user('Carla Mendoza', 'carla@gruposamanes.ec', { phone: '+593985550100' });
  const jorge = await user('Jorge Paredes', 'jorge@gruposamanes.ec'), lucia = await user('Lucía Bravo', 'lucia@gruposamanes.ec'), tito = await user('Tito Reyes', 'tito@gruposamanes.ec');
  const daniel = await user('Daniel Ponce', 'daniel@canchea.ec', { platformRole: 'SUPPORT' }), sofia = await user('Sofía Lara', 'sofia@canchea.ec', { platformRole: 'SUPER_ADMIN' });
  await user('Rubén Cobo', 'ruben.cobo@correo.com', { active: false });
  const owners: Record<string, string> = {};
  for (const [n, e] of [['Hugo Almeida', 'hugo@canchasnorte.ec'], ['Rosa Villacís', 'rosa@deporteskennedy.ec'], ['Óscar León', 'oscar@lapampita.ec'], ['Mónica Tapia', 'monica@redgol.ec'], ['Pablo Quimí', 'pablo@surfutbol.ec'], ['Gina Rosero', 'gina@arenadaule.ec']]) owners[n] = await user(n, e);
  const slugMail = (n: string) => `${n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ /g, '.')}@correo.com`;
  const linked = ['Marco Peña', 'Kevin Molina', 'Diego Ruiz', 'Ana Loor', 'Iván Mora', 'Luis Cedeño', 'Bryan Solís', 'Pedro Zambrano', 'Empleados Norte'];
  for (const n of linked) await user(n, slugMail(n));
  const FIRST = ['Elena', 'Julio', 'Rita', 'Mario', 'Diana', 'Pablo', 'Sara', 'Tomás', 'Irene', 'Nelson', 'Paola', 'Víctor', 'Gabriela', 'Edison', 'Carmen', 'Fausto', 'Lorena', 'Byron', 'Silvia', 'Ramiro'], LAST = ['Ríos', 'Cano', 'Salas', 'Vaca', 'Pozo', 'Medina', 'Chávez', 'Triviño', 'Espinoza', 'Macías', 'Burgos', 'Lucio', 'Arias', 'Cevallos', 'Holguín'];
  const names = [...new Set(Array.from({ length: 260 }, () => `${pick(FIRST)} ${pick(LAST)}`))];
  for (const n of names.slice(0, 150)) await user(n, slugMail(n), { createdAt: at(addDays(begin, Math.floor(rnd() * 120)), 12) });

  // Negocios
  const plans = Object.fromEntries((await db.plan.findMany()).map((p) => [p.name, p])), types = Object.fromEntries((await db.spaceType.findMany({ where: { sportId: 'futbol' } })).map((t) => [t.name, t])), attrs = Object.fromEntries((await db.attributeDef.findMany()).map((a) => [a.key, a.id]));
  const xmas = today <= `${today.slice(0, 4)}-12-31` ? today.slice(0, 4) : today.slice(0, 4), ny = String(Number(xmas) + 1);
  const specials = [{ date: `${xmas}-12-24`, name: 'Nochebuena', closed: false, openMin: null, closeMin: 1080 }, { date: `${xmas}-12-25`, name: 'Navidad', closed: true, openMin: null, closeMin: null }, { date: `${xmas}-12-31`, name: 'Fin de año', closed: false, openMin: null, closeMin: 1080 }, { date: `${ny}-01-01`, name: 'Año Nuevo', closed: true, openMin: null, closeMin: null }];
  const SCENES = ['scene:night', 'scene:dusk', 'scene:roof', 'scene:day'];
  const WEEK = [1, 2, 3, 4, 5, 6, 7];

  const org = async (o: { name: string; owner: string; plan: string; status: 'ACTIVE' | 'TRIAL' | 'PAST_DUE'; since: string; rules: [number, string, string | null, string][]; card?: string; account?: string; renewDay: number }) => {
    const ownerId = users.get(o.owner)!, u = await db.user.findUniqueOrThrow({ where: { id: ownerId } });
    const renew = addDays(today, ((o.renewDay - Number(today.slice(8)) + 31) % 31) || 31);
    const invoices = o.status === 'TRIAL' ? [] : [0, 1, 2, 3].map((i) => { let d = renew; for (let k = 0; k <= i; k++) d = `${addDays(`${d.slice(0, 7)}-01`, -1).slice(0, 7)}-${renew.slice(8)}`; return d; }).filter((d) => d >= o.since).map((d, i) => ({ planName: o.plan, amount: plans[o.plan].price, issuedAt: at(d, 9), ...(o.status === 'PAST_DUE' && i === 0 ? { status: 'OVERDUE' } : { status: 'PAID', paidAt: at(d, 9) }) }));
    const x = await db.organization.create({
      data: {
        name: o.name, ruc: '0999999999001', phone: u.phone ?? '+593985550200', createdAt: at(o.since, 9), onboardingStep: 6, intakeChannels: ['whatsapp', 'telefono'],
        members: { create: { userId: ownerId, email: u.email, name: o.owner, role: 'OWNER', status: 'ACTIVE', createdAt: at(o.since, 9) } },
        commissionRules: { create: o.rules.map(([percent, f, t, reason]) => ({ percent, validFrom: at(f, 0), validTo: t ? at(t, 0) : null, reason })) },
        subscription: { create: { planId: plans[o.plan].id, status: o.status, startedAt: at(o.since, 9), renewsAt: at(renew, 9), cardLast4: o.card, invoices: { create: invoices } } },
        ...(o.account ? { payoutAccount: { create: { bank: 'Banco de demostración', last4: o.account, holder: o.name, type: 'corriente' } } } : {}),
      },
    });
    const rs = o.rules.map(([p, f, t]) => ({ p, f: at(f, 0), t: t ? at(t, 0) : null }));
    ruleOf.set(x.id, (d) => (rs.find((r) => r.f <= d && (!r.t || d < r.t)) ?? rs[rs.length - 1]).p);
    return x.id;
  };
  const facility = async (o: { orgId: string; name: string; slug: string; address: string; reference?: string; sector: string; ll: [number, number]; description: string; scene: number; courts: [boolean, boolean][]; five?: [number, number, number]; seven?: [number, number, number]; since: string; density: number; status?: 'PENDING_REVIEW'; amenities?: string[] }): Promise<Fac> => {
    const id = randomUUID(), five = o.five ?? [2000, 2800, 2400], seven = o.seven ?? [2800, 3500, 3200];
    const hours = WEEK.map((weekday) => ({ facilityId: id, spaceId: null, weekday, open: true, openMin: 480, closeMin: 1380 }));
    await db.facility.create({ data: { id, orgId: o.orgId, name: o.name, slug: o.slug, address: o.address, reference: o.reference, sector: o.sector, lat: o.ll[0], lng: o.ll[1], description: o.description, phone: '+593985550100', status: o.status ?? 'PUBLISHED', amenities: o.amenities ?? ['parqueo', 'duchas', 'bar'], createdAt: at(o.since, 10), sports: { create: { sportId: 'futbol' } }, images: { create: [0, 1, 2, 3].map((i) => ({ url: SCENES[(o.scene + i) % 4], sort: i })) } } });
    await db.operatingHour.createMany({ data: hours });
    if (o.status !== 'PENDING_REVIEW') await db.specialHour.createMany({ data: specials.map((s) => ({ ...s, facilityId: id })) });
    const courts: Court[] = [];
    for (const [i, [isFive, covered]] of o.courts.entries()) {
      const p = isFive ? five : seven, t = types[isFive ? 'Fútbol 5' : 'Fútbol 7'], cid = randomUUID();
      await db.bookableSpace.create({ data: { id: cid, facilityId: id, spaceTypeId: t.id, name: `Cancha ${i + 1}`, sort: i, maxPlayers: t.players + 2, basePrice: p[0] / 100, attributes: { create: [{ attributeId: attrs.superficie, textValue: 'Sintético' }, { attributeId: attrs.techada, boolValue: covered }, { attributeId: attrs.iluminacion, boolValue: true }, { attributeId: attrs.petos, boolValue: !isFive }, { attributeId: attrs.largo, numberValue: isFive ? 40 : 55 }, { attributeId: attrs.ancho, numberValue: isFive ? 20 : 35 }] } } });
      courts.push({ id: cid, name: `Cancha ${i + 1}`, five: isFive, base: p[0], rules: [{ name: 'Noche', weekdays: [1, 2, 3, 4, 5], startMin: NIGHT, endMin: 1440, cents: p[1], sort: 1000 }, { name: 'Fin de semana', weekdays: [6, 7], startMin: 0, endMin: NIGHT, cents: p[2], sort: 1000 }, { name: 'Noche de fin de semana', weekdays: [6, 7], startMin: NIGHT, endMin: 1440, cents: Math.round((p[1] * 8) / 700) * 100, sort: 1000 }] });
    }
    for (const isFive of [true, false]) {
      const cs = courts.filter((c) => c.five === isFive);
      if (cs.length) for (const r of cs[0].rules) await db.priceRule.create({ data: { facilityId: id, name: r.name, weekdays: r.weekdays, startMin: r.startMin, endMin: r.endMin, price: r.cents / 100, sort: r.sort, standard: true, spaces: { create: cs.map((c) => ({ spaceId: c.id })) } } });
    }
    return { id, orgId: o.orgId, name: o.name, courts, hours, specials: o.status ? [] : specials, density: o.density, since: o.since };
  };

  const samanes = await org({ name: 'Grupo Samanes', owner: 'Carla Mendoza', plan: 'Pro', status: 'ACTIVE', since: begin, rules: [[15, begin, prevMonth, 'Tarifa inicial'], [10, prevMonth, null, 'Acuerdo por volumen']], card: '6411', account: '4417', renewDay: 5 });
  const norte = await org({ name: 'Canchas del Norte', owner: 'Hugo Almeida', plan: 'Pro', status: 'ACTIVE', since: back(3), rules: [[15, back(3), null, 'Tarifa inicial']], account: '2085', renewDay: 18 });
  const kennedy = await org({ name: 'Deportes Kennedy', owner: 'Rosa Villacís', plan: 'Básico', status: 'ACTIVE', since: back(3), rules: [[15, back(3), addDays(today, -2), 'Tarifa inicial'], [20, addDays(today, -2), null, 'Incluye promoción en portada']], account: '7730', renewDay: 12 });
  const pampita = await org({ name: 'La Pampita', owner: 'Óscar León', plan: 'Básico', status: 'ACTIVE', since: back(2), rules: [[15, back(2), null, 'Tarifa inicial']], account: '1164', renewDay: 10 });
  const redgol = await org({ name: 'Red Gol Sintético', owner: 'Mónica Tapia', plan: 'Cadena', status: 'ACTIVE', since: back(3), rules: [[10, back(3), null, 'Acuerdo de cadena']], account: '9021', renewDay: 22 });
  const sur = await org({ name: 'Sur Fútbol Club', owner: 'Pablo Quimí', plan: 'Básico', status: 'PAST_DUE', since: back(2), rules: [[20, back(2), null, 'Tarifa inicial']], account: '3348', renewDay: 19 });
  const daule = await org({ name: 'Arena Daule', owner: 'Gina Rosero', plan: 'Pro', status: 'TRIAL', since: addDays(today, -12), rules: [[15, addDays(today, -12), null, 'Tarifa inicial']], renewDay: 11 });

  const F: [boolean, boolean] = [true, false], S: [boolean, boolean] = [false, false], T: [boolean, boolean] = [true, true];
  const los = await facility({ orgId: samanes, name: 'Complejo Los Samanes', slug: 'complejo-los-samanes', address: 'Av. Principal y Calle 5, Samanes 5', reference: 'Junto al Banco Pichincha', sector: 'Samanes', ll: [-2.1105, -79.8955], description: 'Cuatro canchas de césped sintético, una de ellas techada para los días de lluvia. Abrimos todos los días de 08:00 a 23:00.', scene: 0, courts: [F, S, T, S], since: begin, density: 1, amenities: ['parqueo', 'duchas', 'bar', 'wifi', 'petos'] });
  const alborada = await facility({ orgId: samanes, name: 'Arena Alborada', slug: 'arena-alborada', address: 'Alborada, 10.ª etapa, mz. 1012', reference: 'Frente al parque de la 10.ª etapa', sector: 'Alborada', ll: [-2.1262, -79.9042], description: 'Tres canchas de fútbol 5 cerca de la avenida principal.', scene: 1, courts: [F, F, F], five: [2200, 2600, 2400], since: back(3), density: 0.34 });
  const potrero = await facility({ orgId: samanes, name: 'El Potrero Ceibos', slug: 'el-potrero-ceibos', address: 'Av. del Bombero, Los Ceibos', sector: 'Los Ceibos', ll: [-2.1615, -79.9355], description: 'Dos canchas techadas: aquí la lluvia no suspende el partido.', scene: 2, courts: [T, T], five: [2400, 3000, 2700], since: back(3), density: 0.34, amenities: ['parqueo', 'duchas', 'petos'] });
  const facs = [los, alborada, potrero,
    await facility({ orgId: norte, name: 'Canchas del Norte Sauces', slug: 'canchas-del-norte-sauces', address: 'Sauces 6, mz. 280', sector: 'Sauces', ll: [-2.1215, -79.8885], description: 'Cinco canchas de sintético con buena iluminación.', scene: 0, courts: [F, F, S, S, F], five: [2100, 2800, 2400], seven: [2600, 3200, 2900], since: back(3), density: 0.2 }),
    await facility({ orgId: norte, name: 'Canchas del Norte Garzota', slug: 'canchas-del-norte-garzota', address: 'La Garzota, 2.ª etapa', sector: 'Garzota', ll: [-2.1395, -79.8895], description: 'Tres canchas a pasos del centro comercial.', scene: 3, courts: [F, F, S], five: [1900, 2500, 2200], since: back(2), density: 0.2 }),
    await facility({ orgId: kennedy, name: 'Deportes Kennedy', slug: 'deportes-kennedy', address: 'Kennedy Norte, av. principal', sector: 'Urdesa', ll: [-2.1625, -79.8975], description: 'Tres canchas de fútbol 5.', scene: 1, courts: [F, F, T], five: [2000, 2500, 2300], since: back(3), density: 0.22 }),
    await facility({ orgId: pampita, name: 'La Pampita Urdesa', slug: 'la-pampita-urdesa', address: 'Urdesa Central, calle 3', sector: 'Urdesa', ll: [-2.1665, -79.9075], description: 'Dos canchas de fútbol 7 al aire libre.', scene: 3, courts: [S, S], seven: [1800, 2600, 2200], since: back(2), density: 0.28 }),
    ...(await Promise.all(([['Red Gol Centro', 'Centro', [-2.1905, -79.8835]], ['Red Gol Sauces', 'Sauces', [-2.1275, -79.8925]], ['Red Gol Alborada', 'Alborada', [-2.1365, -79.9085]], ['Red Gol Costa', 'Vía a la costa', [-2.1745, -79.998]], ['Red Gol Ceibos', 'Los Ceibos', [-2.1685, -79.9425]], ['Red Gol Garzota', 'Garzota', [-2.1455, -79.8865]]] as [string, string, [number, number]][]).map(([name, sector, ll], i) => facility({ orgId: redgol, name, slug: name.toLowerCase().replace(/ /g, '-'), address: `${sector}, Guayaquil`, sector, ll, description: 'Canchas de la red Red Gol Sintético.', scene: i % 4, courts: i < 4 ? [F, F, S, S] : [F, S, S], five: [2300, 3000, 2600], since: back(3), density: 0.15 })))),
    await facility({ orgId: sur, name: 'Sur Fútbol Club', slug: 'sur-futbol-club', address: 'Av. 25 de Julio', sector: 'Centro', ll: [-2.222, -79.8955], description: 'Tres canchas en el sur de la ciudad.', scene: 0, courts: [F, F, S], five: [1700, 2300, 2000], since: back(2), density: 0.17 })];
  await facility({ orgId: daule, name: 'Arena Daule', slug: 'arena-daule', address: 'Vía a Daule, km 10', sector: 'Samanes', ll: [-2.0955, -79.9325], description: 'Cuatro canchas nuevas junto a la vía a Daule.', scene: 1, courts: [F, F, S, S], since: addDays(today, -12), density: 0, status: 'PENDING_REVIEW' });

  const access = (ids: string[]) => ({ create: ids.map((facilityId) => ({ facilityId })) });
  for (const [i, [uid, name, email, role, ids]] of ([[jorge, 'Jorge Paredes', 'jorge@gruposamanes.ec', 'MANAGER', [los.id, alborada.id]], [lucia, 'Lucía Bravo', 'lucia@gruposamanes.ec', 'STAFF', [los.id]], [tito, 'Tito Reyes', 'tito@gruposamanes.ec', 'STAFF', [los.id]], [null, 'Nadia Cruz', 'nadia@gruposamanes.ec', 'STAFF', [alborada.id]]] as [string | null, string, string, RoleCode, string[]][]).entries()) {
    await db.organizationMember.create({ data: { orgId: samanes, userId: uid, name, email, role, status: uid ? 'ACTIVE' : 'INVITED', createdAt: uid ? at(addDays(begin, 1 + i), 9) : at(addDays(today, -1), 18.5), access: access(ids) } });
  }

  // Clientes
  const customers = new Map<string, Cust[]>();
  const customer = (orgId: string, name: string, phone: string, extra: Partial<Prisma.CustomerCreateManyInput> = {}) => {
    const c = { id: randomUUID(), name, userId: users.get(name) ?? null };
    custRows.push({ ...c, orgId, phone, email: c.userId ? slugMail(name) : null, linkedAt: c.userId ? at(addDays(prevMonth, 2), 12) : null, createdAt: at(begin, 12), ...extra });
    customers.set(orgId, [...(customers.get(orgId) ?? []), c]); return c;
  };
  const custRows: Prisma.CustomerCreateManyInput[] = [];
  const N: Record<string, Cust> = {};
  for (const [n, p] of [['Marco Peña', '0119'], ['Kevin Molina', '0163'], ['María Quinde', '0128'], ['Los Panas FC', '0190'], ['Escuela Samanes', '0104'], ['Diego Ruiz', '0171'], ['Ana Loor', '0135'], ['Iván Mora', '0182'], ['Luis Cedeño', '0147'], ['José Alvarado', '0156'], ['Pedro Zambrano', '0169'], ['Colegio Sauces', '0112'], ['Raúl Ortiz', '0177'], ['Bryan Solís', '0184'], ['Taller Vélez', '0193'], ['Empleados Norte', '0198']]) N[n] = customer(samanes, n, `+59398555${p}`, n === 'Marco Peña' ? { notes: 'Prefiere la Cancha 1. Siempre pide petos de dos colores.' } : {});
  const av = customer(samanes, 'Andrés Vera', '+593985550142');
  let phone = 5551000;
  names.forEach((n, i) => customer(i < 110 ? samanes : [norte, kennedy, pampita, redgol, sur][i % 5], n, `+59398${phone++}`));
  for (const o of [norte, kennedy, pampita, redgol, sur]) for (const n of names.slice(0, 18)) customer(o, n, `+59398${phone++}`);
  await db.customer.createMany({ data: custRows });

  // El día de los diseños: 16 reservas en Los Samanes
  const [c1, c2, c3, c4] = los.courts, d = (n: number) => addDays(today, n), P = (n: string) => N[n];
  const block = async (reason: string, courts: Court[], fromDate: string, h1: number, h2: number, weekdays: number[] = [], until: string | null = null) => {
    const days = weekdays.length ? dateRange(fromDate, until!).filter((x) => weekdays.includes(weekdayOf(x))) : [fromDate], id = randomUUID();
    await db.blockout.create({ data: { id, facilityId: los.id, reason, startAt: at(days[0], h1), endAt: at(days[0], h2), weekdays, untilDate: until, allSpaces: courts.length === 4, createdBy: carla } });
    for (const c of courts) for (const x of days) { (busy.get(c.id) ?? busy.set(c.id, []).get(c.id)!).push({ date: x, start: h1 * 60, end: h2 * 60 }); rows.occ.push({ spaceId: c.id, blockoutId: id, startAt: at(x, h1), endAt: at(x, h2) }); }
  };
  await block('Mantenimiento', [c2], today, 10, 12);
  await block('Cambio de luces', [c4], d(5), 8, 13);
  await block('Escuela de verano', [c1], d(13), 9, 11, [1, 2, 3, 4, 5], d(65));
  await block('Evento privado', los.courts, d(24), 14, 20);
  const day = (c: Court, who: string, start: number, minutes: number, channel: Channel, pay: PayMode, number: number, x: { status?: 'PENDING'; method?: 'CARD' | 'TRANSFER' | 'CASH'; created?: Date } = {}) => add(los, c, P(who), { date: today, start, minutes, channel, pay, number, created: x.created ?? new Date(Math.min(at(d(-1), 12 + (number - 4790) * 0.5).getTime(), now.getTime() - 60_000)), ...x });
  day(c1, 'Escuela Samanes', 9, 60, 'PHONE', 'FULL', 4790, { method: 'TRANSFER' }); day(c1, 'Marco Peña', 16, 60, 'WHATSAPP', 'FULL', 4791, { method: 'TRANSFER' });
  day(c1, 'Diego Ruiz', 18, 60, 'MOBILE', 'DEPOSIT', 4792); day(c1, 'Luis Cedeño', 19, 60, 'WEB', 'FULL', 4793); day(c1, 'Los Panas FC', 20, 120, 'PHONE', 'DUE', 4794);
  day(c2, 'José Alvarado', 17, 60, 'WHATSAPP', 'FULL', 4796, { method: 'TRANSFER' }); day(c2, 'Kevin Molina', 19, 90, 'MOBILE', 'DEPOSIT', 4797, { created: at(d(-1), 20.24) }); day(c2, 'Pedro Zambrano', 21, 60, 'WEB', 'VALIDATING', 4798, { status: 'PENDING' });
  day(c3, 'Ana Loor', 8, 60, 'WALK_IN', 'FULL', 4799, { method: 'CASH' }); day(c3, 'Colegio Sauces', 15, 60, 'PHONE', 'FULL', 4800, { method: 'CASH' }); day(c3, 'María Quinde', 18, 120, 'WHATSAPP', 'DUE', 4801, { status: 'PENDING' }); day(c3, 'Iván Mora', 21, 60, 'MOBILE', 'FULL', 4802);
  day(c4, 'Raúl Ortiz', 11, 60, 'WALK_IN', 'FULL', 4803, { method: 'CASH' }); day(c4, 'Bryan Solís', 17, 60, 'MOBILE', 'FULL', 4804); day(c4, 'Taller Vélez', 18, 60, 'WHATSAPP', 'DUE', 4805, { status: 'PENDING' }); day(c4, 'Empleados Norte', 20, 120, 'WEB', 'DEPOSIT', 4806);
  // Resto de la semana y la agenda de Andrés
  let next = 4807;
  const wk = (c: Court, who: string, date: string, start: number, minutes: number, channel: Channel, pay: PayMode, status?: 'PENDING') => add(los, c, P(who), { date, start, minutes, channel, pay, status, number: date > today ? next++ : undefined });
  wk(c1, 'Colegio Sauces', d(-2), 17, 60, 'PHONE', 'FULL'); wk(c1, 'Marco Peña', d(-2), 19, 60, 'WHATSAPP', 'FULL'); wk(c1, 'Iván Mora', d(-2), 20, 60, 'MOBILE', 'FULL'); wk(c1, 'Ana Loor', d(-1), 18, 60, 'WEB', 'FULL'); wk(c1, 'Los Panas FC', d(-1), 19, 120, 'PHONE', 'FULL');
  wk(c1, 'Luis Cedeño', d(1), 9, 60, 'MOBILE', 'FULL'); wk(c1, 'Raúl Ortiz', d(1), 15, 60, 'WHATSAPP', 'DUE'); wk(c1, 'Escuela Samanes', d(3), 9, 120, 'PHONE', 'DUE'); wk(c1, 'Bryan Solís', d(3), 16, 60, 'MOBILE', 'DEPOSIT'); wk(c1, 'Diego Ruiz', d(3), 18, 60, 'MOBILE', 'DEPOSIT'); wk(c1, 'Taller Vélez', d(3), 20, 60, 'WHATSAPP', 'DUE', 'PENDING'); wk(c1, 'María Quinde', d(4), 10, 60, 'WHATSAPP', 'DUE'); wk(c1, 'José Alvarado', d(4), 17, 60, 'WEB', 'DEPOSIT');
  const early = new Date(Math.min(at(today, 11.35).getTime(), now.getTime() - 120_000)), nine = new Date(Math.min(at(today, 9.08).getTime(), now.getTime() - 180_000));
  const mine = add(los, c2, av, { date: d(3), start: 19, minutes: 60, channel: 'WEB', pay: 'DEPOSIT', number: 4821, created: early });
  add(alborada, alborada.courts[0], av, { date: d(6), start: 20, minutes: 60, channel: 'WEB', pay: 'VALIDATING', status: 'PENDING', number: 4820, created: nine });
  const played = add(potrero, potrero.courts[0], av, { date: d(-7), start: 20, minutes: 60, channel: 'MOBILE', pay: 'DEPOSIT' });
  add(alborada, alborada.courts[1], av, { date: d(-8), start: 19, minutes: 60, channel: 'WEB', pay: 'DEPOSIT', status: 'CANCELLED', refund: true });
  for (let i = 0; i < 11; i++) add([los, alborada, potrero][i % 3], [los, alborada, potrero][i % 3].courts[1], av, { date: d(-17 - i * 11), start: 20, minutes: 60, channel: i % 2 ? 'WEB' : 'MOBILE', pay: 'DEPOSIT' });
  add(los, c1, P('Marco Peña'), { date: d(-80), start: 19, minutes: 60, channel: 'WHATSAPP', pay: 'DUE', status: 'NO_SHOW' });

  // Historia: más demanda en la noche y crecimiento mes a mes
  const curve = (h: number, wd: number) => (h >= 19 && h < 22 ? 0.72 : h === 18 || h === 22 ? 0.5 : h >= 16 ? 0.3 : 0.07) * (wd >= 6 ? 1.25 : 1), regular = Object.values(N);
  const total = (Date.parse(today) - Date.parse(begin)) / DAY;
  for (const f of facs) for (const date of dateRange(f.since, d(7))) {
    const age = (Date.parse(date) - Date.parse(begin)) / DAY, thin = f === los ? 1 : 0.7, growth = f === los ? 0.5 + 0.5 * Math.min(1, age / total) : 0.55 + 0.45 * Math.min(1, age / total), ahead = date > today ? 0.3 : 1;
    if (f === los && date === today) continue;
    for (const c of f.courts) {
      if (f === los && c === c1 && date >= d(-2) && date <= d(4)) continue;
      for (let h = 8; h < 23; ) {
        const minutes = rnd() < 0.7 ? 60 : rnd() < 0.5 ? 90 : 120;
        if (rnd() < curve(h, weekdayOf(date)) * f.density * thin * growth * ahead) {
          const channel = pick(['WEB', 'WEB', 'WEB', 'MOBILE', 'MOBILE', 'WHATSAPP', 'WHATSAPP', 'WHATSAPP', 'WALK_IN', 'PHONE'] as const), online = channel === 'WEB' || channel === 'MOBILE', all = customers.get(f.orgId)!;
          const pool = online ? all.filter((x) => x.userId && x.id !== av.id) : all, who = f === los && rnd() < 0.3 ? pick(regular.filter((x) => !online || x.userId)) : pick(pool), r = rnd();
          add(f, c, who, { date, start: h, minutes: h + minutes / 60 > 23 ? 60 : minutes, channel: date > today && channel === 'WALK_IN' ? 'PHONE' : channel, pay: online ? (r < 0.6 ? 'DEPOSIT' : 'FULL') : date > today || r < 0.004 ? 'DUE' : 'FULL', ...(rnd() < 0.045 ? { status: 'CANCELLED' as const, refund: true } : date < today && rnd() < 0.012 ? { status: 'NO_SHOW' as const, pay: online ? ('DEPOSIT' as const) : ('DUE' as const) } : {}) });
          h += Math.ceil(minutes / 60);
        } else h++;
      }
    }
  }
  const loose = rows.bookings.filter((b) => b.number == null).sort((a, b) => +new Date(a.createdAt!) - +new Date(b.createdAt!));
  const past = loose.filter((b) => new Date(b.createdAt!) < at(d(-1), 12)), late = loose.slice(past.length);
  if (past.length > 4700) throw new Error(`Demasiadas reservas de demostración: ${past.length}`);
  past.forEach((b, i) => { b.number = 4789 - past.length + 1 + i; });
  late.forEach((b, i) => { b.number = 4822 + i; });
  const chunk = async <T>(list: T[], fn: (x: T[]) => Promise<unknown>) => { for (let i = 0; i < list.length; i += 1000) await fn(list.slice(i, i + 1000)); };
  await chunk(rows.bookings, (data) => db.booking.createMany({ data })); await chunk(rows.items, (data) => db.bookingItem.createMany({ data })); await chunk(rows.occ, (data) => db.spaceOccupancy.createMany({ data }));
  await chunk(rows.events, (data) => db.bookingEvent.createMany({ data })); await chunk(rows.payments, (data) => db.payment.createMany({ data })); await chunk(rows.refunds, (data) => db.refund.createMany({ data })); await chunk(rows.commissions, (data) => db.commission.createMany({ data }));
  await db.$executeRaw`select setval(pg_get_serial_sequence('bookings','number'), (select max(number) from bookings))`;

  // Reseñas con los promedios de los diseños
  const reviewers = [...users.values()], tags = ['Césped', 'Iluminación', 'Atención', 'Puntualidad', 'Vestidores', 'Parqueo'], reviews: Prisma.ReviewCreateManyInput[] = [];
  const texts: [string, number, string][] = [['Kevin Molina', 5, 'El césped está como nuevo y las luces no fallan. Llegamos y la cancha estaba lista.'], ['Diego Ruiz', 4, 'Buena cancha techada. El parqueo se llena los viernes, mejor llegar temprano.'], ['Ana Loor', 5, 'Reservamos en un minuto y nos esperaban con los petos.']];
  for (const [slug, count, avg] of [['complejo-los-samanes', 126, 4.8], ['arena-alborada', 84, 4.6], ['el-potrero-ceibos', 58, 4.9], ['la-pampita-urdesa', 41, 4.4], ['canchas-del-norte-sauces', 33, 4.5], ['deportes-kennedy', 27, 4.3], ['red-gol-centro', 22, 4.2], ['red-gol-sauces', 19, 4.4]] as [string, number, number][]) {
    const fid = facs.find((f) => f.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ /g, '-') === slug)!.id, fours = Math.round(count * (5 - avg)), own = slug === 'complejo-los-samanes' ? texts : [];
    for (let i = 0; i < count - own.length; i++) reviews.push({ facilityId: fid, userId: pick(reviewers), rating: i < fours - own.filter((t) => t[1] === 4).length ? 4 : 5, tags: [pick(tags)], createdAt: at(d(-6 - Math.floor(rnd() * 100)), 12) });
    own.forEach(([n, rating, comment], i) => reviews.push({ facilityId: fid, userId: users.get(n)!, rating, comment, tags: ['Césped', 'Iluminación'], createdAt: at(d(-2 - i), 12) }));
  }
  await db.review.createMany({ data: reviews });

  await db.notification.createMany({ data: [
    { userId: andres, type: 'CONFIRMED', title: 'Tu reserva está confirmada', body: 'Tu turno en Complejo Los Samanes quedó asegurado.', link: `/reservas/${mine}`, createdAt: early }, { userId: andres, type: 'REVIEWING', title: 'Estamos revisando tu transferencia', body: 'Arena Alborada te confirmará el turno.', link: '/reservas', createdAt: nine },
    { userId: andres, type: 'REVIEW', title: '¿Cómo estuvo el partido?', body: 'Deja una reseña de El Potrero Ceibos.', link: `/reservas?resena=${played}`, createdAt: at(d(-6), 9), readAt: now }, { userId: andres, type: 'REFUND', title: 'Te devolvimos $13,00', body: 'Por la reserva cancelada en Arena Alborada.', link: '/reservas', createdAt: at(d(-9), 10), readAt: now },
    { userId: carla, type: 'NEW_BOOKING', title: 'Transferencia por validar', body: 'Pedro Zambrano, Cancha 2.', link: '/panel/pagos', createdAt: nine },
  ] });
  const log = (orgId: string | null, actorId: string, category: string, icon: string, title: string, detail: string, createdAt: Date) => ({ orgId, actorId, category, icon, title, detail, createdAt: createdAt > now ? new Date(now.getTime() - 300_000) : createdAt });
  await db.auditLog.createMany({ data: [
    log(samanes, carla, 'PRICES', 'tag', 'Carla Mendoza cambió la tarifa Noche', 'De $33,00 a $35,00, Complejo Los Samanes', at(today, 10.7)), log(samanes, jorge, 'PAYMENTS', 'arrow-u-up-left', 'Jorge Paredes devolvió $22,00', 'Reserva CN-4655, Arena Alborada', at(today, 9.3)),
    log(samanes, carla, 'PERMISSIONS', 'user-plus', 'Carla Mendoza invitó a Nadia Cruz', 'Recepción en Arena Alborada', at(d(-1), 18.5)), log(norte, daniel, 'PERMISSIONS', 'headset', 'Daniel Ponce entró como soporte', 'Panel de Canchas del Norte, 14 minutos', at(d(-1), 15.12)),
    log(kennedy, sofia, 'COMMISSIONS', 'percent', 'Sofía Lara cambió una comisión', 'Deportes Kennedy, de 15 % a 20 %', at(d(-2), 11.92)), log(samanes, lucia, 'BOOKINGS', 'x-circle', 'Lucía Bravo canceló una reserva', 'CN-4631, motivo: lluvia', at(d(-3), 17.33)),
  ] });
  await db.supportTicket.createMany({ data: [
    { userId: andres, subject: 'No encuentro mi comprobante', message: 'Pagué el anticipo y quiero descargar el comprobante.', createdAt: at(d(-9), 10), resolvedAt: at(d(-9), 13.5) }, { userId: users.get('Kevin Molina')!, subject: 'Cambiar mi celular', message: 'Cambié de número y quiero actualizarlo.', createdAt: at(d(-5), 16), resolvedAt: at(d(-4), 9) }, { userId: jorge, subject: 'Duda con una liquidación', message: '¿Por qué la comisión de octubre fue distinta a la de noviembre?', createdAt: at(d(-1), 9) },
  ] });

  // Embudo del marketplace
  const ev: Prisma.AnalyticsEventCreateManyInput[] = [];
  for (let day = 0; day < 92; day++) {
    const date = d(-day), visitors = Math.round(26 + 22 * (1 - day / 92) + rnd() * 8), limit = date === today ? now : at(date, 23);
    for (let v = 0; v < visitors; v++) {
      const visitorId = `demo-${rnd() < 0.35 ? Math.floor(rnd() * 200) : `${day}-${v}`}`, createdAt = new Date(Math.min(at(date, 9 + rnd() * 13).getTime(), limit.getTime())), f = pick(facs).id;
      ev.push({ type: 'SEARCH', visitorId, createdAt });
      if (rnd() < 0.55) { ev.push({ type: 'VIEW_FACILITY', visitorId, createdAt, facilityId: f }, { type: 'CHECK_AVAILABILITY', visitorId, createdAt, facilityId: f }); if (rnd() < 0.44) { ev.push({ type: 'SELECT_TIME', visitorId, createdAt, facilityId: f }); if (rnd() < 0.7) ev.push({ type: 'BOOKED', visitorId, createdAt, facilityId: f }); } }
      if (rnd() < 0.012) ev.push({ type: 'CONFLICT', visitorId, createdAt, facilityId: rnd() < 0.5 ? los.id : f });
    }
  }
  await chunk(ev, (data) => db.analyticsEvent.createMany({ data }));

  // Las liquidaciones se calculan con la misma tarea que corre cada semana.
  const { AppModule } = await import('../main'), { Jobs } = await import('../modules/operations');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] }), jobs = app.get(Jobs);
  for (let m = addDays(begin, 8 - weekdayOf(begin)); m <= today; m = addDays(m, 7)) await jobs.payouts(m);
  for (const p of await db.payout.findMany({ where: { payDate: { lte: today } } })) await db.payout.update({ where: { id: p.id }, data: { status: 'PAID', sentAt: at(p.payDate, 9), paidAt: at(p.payDate, 11) } });
  await app.close();
  console.log(`Demostración lista: ${rows.bookings.length} reservas. Las cuentas y la contraseña de prueba están en el README y en api/.env.example.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--reset')) {
    if (config.prod) throw new Error('--reset no está permitido en producción.');
    const t = await db.$queryRaw<{ n: string }[]>`select quote_ident(tablename) n from pg_tables where schemaname='public' and tablename <> '_prisma_migrations'`;
    await db.$executeRawUnsafe(`truncate ${t.map((x) => x.n).join(',')} restart identity cascade`);
  }
  await base();
  if (args.includes('--base')) {
    const email = process.env.ADMIN_EMAIL?.toLowerCase(), pass = process.env.ADMIN_PASSWORD;
    if (email && pass && pass.length >= 12 && !(await db.user.findUnique({ where: { email } }))) await db.user.create({ data: { email, name: 'Administración', passwordHash: await bcrypt.hash(pass, 12), platformRole: 'SUPER_ADMIN', emailVerifiedAt: new Date() } });
    return console.log('Catálogo listo.');
  }
  if (config.prod) throw new Error('Los datos de demostración no se cargan en producción. Usa --base.');
  if (await db.user.count()) return console.log('Ya hay datos; no se cambió nada. Usa --reset para empezar de cero.');
  await demo();
}
if (require.main === module) main().then(() => db.$disconnect(), async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
export { cents };
