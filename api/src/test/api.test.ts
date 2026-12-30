/** Pruebas de extremo a extremo de la API contra PostgreSQL real. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import bcrypt from 'bcryptjs';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Db } from '../core/core';
import { addDays, localDate, weekdayOf } from '../core/domain';
import { createApp } from '../main';
import { Jobs } from '../modules/operations';
import { base } from '../seed/seed';

let app: NestExpressApplication, db: Db, url = '';
const day = addDays(localDate(new Date(), 'America/Guayaquil'), 7);
const PASS = 'Prueba-de-api-1';
const tokens: Record<string, string> = {};
interface Biz { org: string; fac: string; c1: string; c2: string; slug: string }
let A: Biz, B: Biz;

async function call(who: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
}
async function person(name: string, platformRole: 'CUSTOMER' | 'SUPER_ADMIN' | 'SUPPORT' = 'CUSTOMER') {
  const email = `${name}@prueba.test`;
  await db.user.create({ data: { name, email, phone: '+593980000000', platformRole, emailVerifiedAt: new Date(), passwordHash: await bcrypt.hash(PASS, 4) } });
  const r = await call(null, 'POST', '/auth/login', { email, password: PASS });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  tokens[name] = r.body.accessToken;
}
async function business(owner: string, name: string): Promise<Biz> {
  const org = (await call(owner, 'POST', '/onboarding', { name, ruc: '0999999999001', ownerName: owner, phone: '0980000001' })).body.id;
  const fac = (await call(owner, 'POST', `/orgs/${org}/facilities`, { name, address: 'Calle 1', city: 'Guayaquil', sector: 'Samanes', reference: ' Junto al banco ', lat: -2.1, lng: -79.9 })).body.id;
  const type = (await db.spaceType.findFirstOrThrow({ where: { name: 'Fútbol 7' } })).id, ids: string[] = [];
  for (const n of ['Cancha 1', 'Cancha 2']) { const r = await call(owner, 'POST', `/orgs/${org}/facilities/${fac}/spaces`, { name: n, typeId: type, basePrice: 28 }); assert.equal(r.status, 201, JSON.stringify(r.body)); ids.push(r.body.id); }
  await db.facility.update({ where: { id: fac }, data: { status: 'PUBLISHED' } });
  return { org, fac, c1: ids[0], c2: ids[1], slug: (await db.facility.findUniqueOrThrow({ where: { id: fac } })).slug };
}
const hold = (who: string, b: Biz, start: number, spaceIds = [b.c1], minutes = 60) => call(who, 'POST', '/bookings/hold', { facilityId: b.fac, date: day, start, end: start + minutes, spaceIds });
const checkout = (who: string, id: string, extra = {}) => call(who, 'POST', `/bookings/${id}/checkout`, { option: 'DEPOSIT', method: 'CARD', token: 'tok_test_ok_4242', name: 'Jugadora', phone: '0980000002', terms: true, ...extra });

before(async () => {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  url = `${(await app.getUrl()).replace('[::1]', '127.0.0.1')}/api`;
  db = app.get(Db);
  await base();
  await Promise.all([person('ana'), person('beto'), person('duena'), person('otra')]);
  await person('jefa', 'SUPER_ADMIN'); await person('apoyo', 'SUPPORT');
  A = await business('duena', 'Complejo Uno'); B = await business('otra', 'Complejo Dos');
});
after(() => app.close());

test('20 reservas simultáneas del mismo turno: solo una entra', async () => {
  await db.booking.deleteMany();
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => hold(i % 2 ? 'ana' : 'beto', A, 1140)));
  const live = await db.spaceOccupancy.count({ where: { spaceId: A.c1 } });
  assert.equal(live, 1);
  assert.ok(rs.every((r) => r.status === 201 || r.status === 409), rs.map((r) => r.status).join());
});

test('reserva con anticipo: confirma, cobra 50 % y guarda la comisión vigente', async () => {
  const h = await hold('ana', A, 600); assert.equal(h.status, 201, JSON.stringify(h.body));
  const declined = await checkout('ana', h.body.id, { token: 'tok_test_declined_0002' });
  assert.equal(declined.status, 422); assert.equal(declined.body.code, 'CARD_DECLINED');
  assert.equal((await checkout('ana', h.body.id)).status, 200);
  const b = (await call('ana', 'GET', `/bookings/${h.body.id}`)).body;
  assert.deepEqual([b.status, b.total, b.paid, b.due], ['CONFIRMED', 28, 14, 14]);
  const change = await call('jefa', 'POST', `/admin/orgs/${A.org}/commission`, { percent: 20, from: localDate(new Date(), 'America/Guayaquil'), reason: 'Prueba' });
  assert.equal(change.status, 201, JSON.stringify(change.body));
  const c = await db.commission.findUniqueOrThrow({ where: { bookingId: b.id } });
  assert.deepEqual([Number(c.percent), Number(c.amount)], [15, 4.2]);
  const h2 = await hold('ana', A, 660); await checkout('ana', h2.body.id);
  assert.equal(Number((await db.commission.findUniqueOrThrow({ where: { bookingId: h2.body.id } })).percent), 20);
});

test('el panel y la web comparten calendario: ocupado, contiguo y bloqueos', async () => {
  const cust = (await call('duena', 'POST', `/orgs/${A.org}/customers`, { name: 'Cliente de WhatsApp', phone: '0980000003' })).body.id;
  const make = (start: number, minutes = 60, spaceId = A.c2) => call('duena', 'POST', `/orgs/${A.org}/facilities/${A.fac}/bookings`, { channel: 'WHATSAPP', customerId: cust, spaceId, date: day, start, minutes });
  assert.equal((await make(1140)).status, 201);
  const clash = await hold('ana', A, 1110, [A.c2]); assert.equal(clash.status, 409); assert.equal(clash.body.code, 'SLOT_TAKEN');
  assert.equal((await make(1200)).status, 201);
  const block = (from: number, to: number) => call('duena', 'POST', `/orgs/${A.org}/facilities/${A.fac}/blockouts`, { spaceIds: [A.c2], fromDate: day, fromMin: from, toDate: day, toMin: to, reason: 'Mantenimiento' });
  const bad = await block(1170, 1290); assert.equal(bad.status, 409); assert.equal(bad.body.conflicts.length, 2);
  assert.equal((await block(840, 960)).status, 201);
  assert.equal((await hold('ana', A, 900, [A.c2])).status, 409);
  const multi = await hold('ana', A, 900, [A.c1, A.c2]); assert.equal(multi.status, 409);
  assert.equal(await db.spaceOccupancy.count({ where: { spaceId: A.c1, startAt: { gte: new Date(`${day}T20:00:00Z`), lt: new Date(`${day}T21:00:00Z`) } } }), 0);
  assert.equal((await db.commission.count({ where: { booking: { channel: 'WHATSAPP' } } })), 0);
});

test('la reserva temporal vence y libera la cancha', async () => {
  const h = await hold('ana', A, 480); assert.equal(h.status, 201);
  await db.booking.update({ where: { id: h.body.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
  const late = await checkout('ana', h.body.id); assert.equal(late.status, 409); assert.equal(late.body.code, 'HOLD_EXPIRED');
  assert.equal((await hold('beto', A, 480)).status, 201);
});

test('transferencia: queda pendiente hasta que el complejo la valida', async () => {
  const h = await hold('beto', A, 720); await checkout('beto', h.body.id, { method: 'TRANSFER', token: undefined });
  const p = await db.payment.findFirstOrThrow({ where: { bookingId: h.body.id } });
  assert.equal((await call('beto', 'GET', `/bookings/${h.body.id}`)).body.status, 'PENDING');
  assert.equal((await call('duena', 'POST', `/orgs/${A.org}/payments/${p.id}/validate`, { ok: true })).status, 200);
  const b = (await call('beto', 'GET', `/bookings/${h.body.id}`)).body; assert.deepEqual([b.status, b.paid], ['CONFIRMED', 14]);
  assert.equal((await call('duena', 'POST', `/orgs/${A.org}/payments/${p.id}/validate`, { ok: true })).status, 400);
});

test('cancelación: devuelve dentro del plazo y no después; libera el turno', async () => {
  const one = await hold('ana', A, 780); await checkout('ana', one.body.id);
  assert.equal((await call('ana', 'POST', `/bookings/${one.body.id}/cancel`, {})).body.refunded, 14);
  assert.equal((await db.commission.findUniqueOrThrow({ where: { bookingId: one.body.id } })).status, 'CANCELLED');
  const two = await hold('ana', A, 780); assert.equal(two.status, 201); await checkout('ana', two.body.id);
  await db.booking.update({ where: { id: two.body.id }, data: { freeCancelUntil: new Date(Date.now() - 1000) } });
  assert.equal((await call('ana', 'POST', `/bookings/${two.body.id}/cancel`, {})).body.refunded, 0);
});

test('cambiar horario conserva la reserva si el destino está ocupado', async () => {
  const h = await hold('ana', A, 960); await checkout('ana', h.body.id);
  const move = (start: number) => call('duena', 'PATCH', `/orgs/${A.org}/bookings/${h.body.id}/schedule`, { date: day, start, end: start + 60, spaceIds: [A.c1] });
  assert.equal((await move(600)).status, 409);
  assert.equal((await call('ana', 'GET', `/bookings/${h.body.id}`)).body.start, 960);
  assert.equal((await move(1020)).status, 200);
});

test('nadie ve ni toca datos de otro negocio ni de otra persona', async () => {
  const h = await hold('ana', A, 1260); await checkout('ana', h.body.id);
  assert.equal((await call('otra', 'GET', `/orgs/${A.org}/bookings/${h.body.id}`)).status, 403);
  assert.equal((await call('otra', 'GET', `/orgs/${B.org}/bookings/${h.body.id}`)).status, 404);
  assert.equal((await call('otra', 'GET', `/orgs/${B.org}/facilities/${A.fac}/calendar?from=${day}`)).status, 404);
  assert.equal((await call('beto', 'GET', `/bookings/${h.body.id}`)).status, 404);
  assert.equal((await call('duena', 'GET', '/admin/overview')).status, 403);
  assert.equal((await call(null, 'GET', '/bookings')).status, 401);
  assert.equal((await call('apoyo', 'GET', `/orgs/${A.org}`)).status, 403);
  assert.equal((await call('apoyo', 'POST', `/admin/orgs/${A.org}/support`)).status, 201);
  assert.equal((await call('apoyo', 'GET', `/orgs/${A.org}`)).status, 200);
  assert.equal((await call('apoyo', 'GET', `/orgs/${A.org}/payouts`)).status, 403);
  assert.equal((await call('apoyo', 'POST', `/admin/orgs/${A.org}/commission`, { percent: 1, from: day, reason: 'No debería' })).status, 403);
  const guest = await call(null, 'GET', `/shared/${(await db.booking.findUniqueOrThrow({ where: { id: h.body.id } })).shareToken}`);
  assert.deepEqual(Object.keys(guest.body).sort(), ['date', 'end', 'facility', 'image', 'start']);
});

test('recepción trabaja solo en su instalación y sin permisos de dinero', async () => {
  await person('recepcion');
  const inv = await call('duena', 'POST', `/orgs/${A.org}/team`, { email: 'recepcion@prueba.test', role: 'STAFF', facilityIds: [A.fac] }); assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const r = await call(null, 'POST', '/auth/login', { email: 'recepcion@prueba.test', password: PASS }); tokens.recepcion = r.body.accessToken;
  assert.equal(r.body.user.orgs[0].role, 'STAFF');
  assert.equal((await call('recepcion', 'GET', `/orgs/${A.org}/facilities/${A.fac}/dashboard`)).status, 200);
  assert.equal((await call('recepcion', 'GET', `/orgs/${A.org}/facilities/${A.fac}/reports?from=${day}&to=${day}`)).status, 403);
  const b = await db.booking.findFirstOrThrow({ where: { orgId: A.org, status: 'CONFIRMED' } });
  assert.equal((await call('recepcion', 'POST', `/orgs/${A.org}/bookings/${b.id}/cancel`, {})).status, 403);
});

test('liquidación semanal: cobrado menos comisión, sin duplicar', async () => {
  const today = localDate(new Date(), 'America/Guayaquil'), monday = addDays(today, 1 - weekdayOf(today)), when = new Date(Date.parse(`${addDays(monday, -3)}T15:00:00Z`));
  await db.payment.updateMany({ where: { collectedBy: 'PLATFORM' }, data: { createdAt: when } }); await db.refund.updateMany({ data: { createdAt: when } });
  const jobs = app.get(Jobs); await jobs.payouts(); await jobs.payouts();
  const ps = await db.payout.findMany({ where: { orgId: A.org }, include: { items: true } });
  assert.equal(ps.length, 1);
  assert.equal(Number(ps[0].net), Number(ps[0].gross) - Number(ps[0].commission));
  assert.ok(Math.abs(ps[0].items.reduce((t, i) => t + Number(i.amount), 0) - Number(ps[0].net)) < 0.001);
  assert.equal(ps[0].payDate, addDays(monday, 7));
});

test('indicadores del documento calculados sobre datos reales', async () => {
  const today = localDate(new Date(), 'America/Guayaquil');
  await call(null, 'GET', `/search?date=${day}`, undefined, { 'x-visitor': 'v1' });
  await new Promise((r) => setTimeout(r, 100));
  await app.get(Jobs).saveMetrics();
  const r = await call('jefa', 'GET', `/admin/kpis?from=${addDays(today, -1)}&to=${addDays(today, 8)}`); assert.equal(r.status, 200, JSON.stringify(r.body));
  const k = r.body;
  assert.equal(k.offer.orgs, 2); assert.equal(k.offer.spaces, 4);
  assert.ok(k.market.searches >= 1 && k.market.conversion > 0 && k.operation.conflicts > 0 && k.operation.channels.WHATSAPP === 2);
  assert.ok(k.finance.gmv > 0 && k.finance.collectedPct > 0 && k.operation.occupancy > 0 && k.operation.courts.length === 4);
  assert.ok(k.quality.requests > 20 && k.quality.uptimePct === 100 && k.quality.errors === 0, JSON.stringify(k.quality));
  for (const p of ['overview', 'orgs', `orgs/${A.org}`, 'sports', 'users', 'commissions', 'payouts', 'plans', 'audit', 'settings', 'tickets']) assert.equal((await call('jefa', 'GET', `/admin/${p}`)).status, 200, p);
  for (const p of ['', '/schedule', '/prices', '/payments', '/pending-count', `/bookings?date=${day}`, `/calendar?from=${day}&days=7`, `/reports?from=${today}&to=${addDays(today, 8)}`, `/check?spaceId=${A.c1}&date=${day}&start=600&minutes=60`]) { const x = await call('duena', 'GET', `/orgs/${A.org}/facilities/${A.fac}${p}`); assert.equal(x.status, 200, p + JSON.stringify(x.body)); }
  for (const p of ['facilities', 'customers', 'team', 'payouts', 'subscription', 'settings', 'onboarding']) assert.equal((await call('duena', 'GET', `/orgs/${A.org}/${p}`)).status, 200, p);
});

test('búsqueda por ciudad, sector y deporte', async () => {
  const find = async (q: string) => (await call(null, 'GET', `/search?date=${day}&${q}`)).body.results.length;
  await db.facility.update({ where: { id: B.fac }, data: { sector: 'Alborada' } });
  assert.equal(await find('city=Guayaquil&sport=futbol'), 2);
  assert.equal(await find('city=Guayaquil&sector=Alborada&sport=futbol'), 1);
  assert.equal(await find('city=Quito&sport=futbol'), 0);
  assert.equal(await find('city=Guayaquil&sport=tenis'), 0, 'un deporte inactivo no devuelve canchas');
  const c = (await call(null, 'GET', '/catalog')).body;
  assert.ok(c.sectors.some((s: any) => s.city === 'Quito') && c.sectors.filter((s: any) => s.name === 'Centro').length > 1);
  assert.equal((await call(null, 'GET', `/facilities/${A.slug}`)).body.reference, 'Junto al banco');
});

test('mínimo de una hora y media hora proporcional en línea y en el panel', async () => {
  const path = `/orgs/${A.org}/facilities/${A.fac}`, far = addDays(day, 1);
  const r = await call('beto', 'POST', '/bookings/hold', { facilityId: A.fac, date: far, start: 600, end: 630, spaceIds: [A.c1] });
  assert.equal(r.status, 400); assert.match(r.body.message, /1 hora/);
  assert.equal((await call('duena', 'GET', `${path}/check?spaceId=${A.c1}&date=${far}&start=600&minutes=30`)).status, 400);
  const h = await call('beto', 'POST', '/bookings/hold', { facilityId: A.fac, date: far, start: 600, end: 690, spaceIds: [A.c1, A.c2] });
  assert.equal(h.status, 201, JSON.stringify(h.body));
  const b = (await call('beto', 'GET', `/bookings/${h.body.id}`)).body;
  assert.deepEqual(b.spaces.map((s: any) => s.price), [42, 42]); assert.equal(b.total, 84);
  await call('beto', 'DELETE', `/bookings/${h.body.id}/hold`);
});

test('precios estándar de semana y fin de semana, con las especiales por encima', async () => {
  const path = `/orgs/${B.org}/facilities/${B.fac}`, typeId = (await call('otra', 'GET', `${path}/prices`)).body.types[0].id;
  const prices = [{ typeId, weekday: { day: 20, night: 28 }, weekend: { day: 24, night: 32 } }], hours = [{ weekdays: [1, 2, 3, 4, 5, 6, 7], openMin: 480, closeMin: 1380 }];
  const low = await call('otra', 'PUT', `/orgs/${B.org}/onboarding/prices`, { hours, prices, depositPercent: 5 });
  assert.equal(low.status, 400); assert.match(JSON.stringify(low.body), /mínimo es 10 %/);
  assert.equal((await call('otra', 'PUT', `/orgs/${B.org}/onboarding/prices`, { hours, prices, depositPercent: 30 })).status, 204);
  const cell = (p: any, wd: number, h: number) => p.types[0].grid[h][wd - 1];
  let p = (await call('otra', 'GET', `${path}/prices`)).body;
  assert.deepEqual([cell(p, 1, 10), cell(p, 5, 18), cell(p, 6, 17), cell(p, 7, 20)], [20, 28, 24, 32]); assert.equal(p.rules.length, 0);
  assert.equal((await call('otra', 'POST', `${path}/prices`, { name: 'Clásico', weekdays: [6], startMin: 1080, endMin: 1200, spaceIds: [B.c1, B.c2], price: 40 })).status, 201);
  assert.equal((await call('otra', 'PUT', `${path}/prices/standard`, { typeId, weekday: { day: 21, night: 29 }, weekend: { day: 25, night: 33 } })).status, 204);
  p = (await call('otra', 'GET', `${path}/prices`)).body;
  assert.deepEqual([cell(p, 2, 10), cell(p, 6, 19), cell(p, 6, 21)], [21, 40, 33]);
  assert.deepEqual([p.rules.length, p.types[0].weekend], [1, { day: 25, night: 33 }]);
  assert.equal(await db.priceRule.count({ where: { facilityId: B.fac, standard: true } }), 3, 'guardar de nuevo no acumula reglas');
});

test('elegir instalación: resumen de hoy y solo las asignadas', async () => {
  const extra = (await call('duena', 'POST', `/orgs/${A.org}/facilities`, { name: 'Complejo Uno Norte', address: 'Calle 9', city: 'Guayaquil', sector: 'Sauces', lat: -2.12, lng: -79.89 })).body.id;
  const all = (await call('duena', 'GET', `/orgs/${A.org}/facilities`)).body;
  assert.equal(all.length, 2); assert.deepEqual([all[1].city, all[1].today, all[1].pending], ['Guayaquil', 0, 0]);
  const u = await db.user.findUniqueOrThrow({ where: { email: 'ana@prueba.test' } });
  const m = await db.organizationMember.create({ data: { orgId: A.org, userId: u.id, email: u.email, name: 'Ana', role: 'STAFF', status: 'ACTIVE', access: { create: { facilityId: A.fac } } } });
  assert.deepEqual((await call('ana', 'GET', `/orgs/${A.org}/facilities`)).body.map((f: any) => f.id), [A.fac]);
  assert.equal((await call('ana', 'POST', `/orgs/${A.org}/facilities`, { name: 'No debe', address: 'Calle 9', city: 'Guayaquil', sector: 'Sauces', lat: -2, lng: -79 })).status, 403);
  await db.organizationMember.delete({ where: { id: m.id } }); await db.facility.delete({ where: { id: extra } });
});

test('auditoría inmutable y webhook firmado e idempotente', async () => {
  await assert.rejects(db.auditLog.updateMany({ data: { title: 'x' } }));
  const body = JSON.stringify({ id: 'evt_1', type: 'payment.updated' }), sig = createHmac('sha256', 'secreto-de-prueba').update(body).digest('hex');
  assert.equal((await call(null, 'POST', '/webhooks/payments', body, { 'x-signature': '00' })).status, 401);
  assert.deepEqual((await call(null, 'POST', '/webhooks/payments', body, { 'x-signature': sig })).body, { ok: true });
  assert.equal((await call(null, 'POST', '/webhooks/payments', body, { 'x-signature': sig })).body.duplicate, true);
});

test('sesión: rota el token, detecta reuso y cierra', async () => {
  const cookie = (r: any) => String(r.headers.get('set-cookie')).split(';')[0];
  const l = await call(null, 'POST', '/auth/login', { email: 'beto@prueba.test', password: PASS }), c1 = cookie(l);
  assert.match(String(l.headers.get('set-cookie')), /HttpOnly.*SameSite=Strict/i); assert.equal(l.body.refreshToken, undefined);
  const r = await call(null, 'POST', '/auth/refresh', {}, { cookie: c1 }); assert.equal(r.status, 200);
  await db.session.updateMany({ data: { lastUsedAt: new Date(Date.now() - 60_000) } });
  assert.equal((await call(null, 'POST', '/auth/refresh', {}, { cookie: c1 })).status, 401);
  assert.equal((await call(null, 'POST', '/auth/refresh', {}, { cookie: cookie(r) })).status, 401);
  const native = await call(null, 'POST', '/auth/login', { email: 'beto@prueba.test', password: PASS }, { 'x-client': 'app' }); assert.ok(native.body.refreshToken);
});
