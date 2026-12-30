import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeCancelUntil, freeStarts, isFree, openingFor, percentOf, pickCommissionRule, quote, Rule, toInstant, usd } from '../core/domain';

const night: Rule = { name: 'Noche', weekdays: [1, 2, 3, 4, 5, 6, 7], startMin: 1080, endMin: 1440, cents: 3500, sort: 0 };
const weekend: Rule = { name: 'Fin de semana', weekdays: [6, 7], startMin: 840, endMin: 1200, cents: 3200, sort: 1 };

test('precio: suma tramos y gana la regla de más arriba', () => {
  assert.equal(quote(2800, [night], 3, { start: 1020, end: 1140 }).cents, 2800 + 3500);
  assert.equal(quote(2800, [night], 3, { start: 1140, end: 1230 }).cents, 5250);
  assert.equal(quote(2800, [weekend, night], 6, { start: 1080, end: 1140 }).cents, 3500);
  assert.equal(quote(2800, [weekend, night], 6, { start: 960, end: 1020 }).cents, 3200);
});
test('intervalos: tocar el borde no es solaparse', () => {
  const busy = [{ start: 1140, end: 1200 }];
  assert.ok(isFree(busy, { start: 1200, end: 1260 }));
  assert.ok(isFree(busy, { start: 1080, end: 1140 }));
  assert.ok(!isFree(busy, { start: 1170, end: 1230 }));
  assert.deepEqual(freeStarts({ start: 1080, end: 1320 }, busy, 60), [1080, 1200, 1260]);
});
test('horario: día especial manda sobre el horario regular', () => {
  const hours = [{ spaceId: null, weekday: 4, open: true, openMin: 480, closeMin: 1380 }, { spaceId: 'a', weekday: 4, open: true, openMin: 600, closeMin: 1200 }];
  assert.deepEqual(openingFor('a', '2026-12-24', hours, []), { start: 600, end: 1200 });
  assert.deepEqual(openingFor('b', '2026-12-24', hours, [{ date: '2026-12-24', name: '', closed: false, openMin: null, closeMin: 1080 }]), { start: 480, end: 1080 });
  assert.equal(openingFor('b', '2026-12-24', hours, [{ date: '2026-12-24', name: '', closed: true, openMin: null, closeMin: null }]), null);
});
test('comisión: 10, 15 y 20 % al centavo y regla vigente por fecha y prioridad', () => {
  assert.deepEqual([10, 15, 20].map((p) => percentOf(5250, p)), [525, 788, 1050]);
  const d = (s: string) => new Date(`${s}T00:00:00Z`), r = (id: string, percent: number, from: string, to: string | null, priority = 0) => ({ id, percent, validFrom: d(from), validTo: to ? d(to) : null, priority, active: true });
  const rules = [r('a', 15, '2026-08-01', '2026-11-01'), r('b', 10, '2026-11-01', null), r('c', 5, '2026-12-01', '2026-12-08', 1)];
  assert.equal(pickCommissionRule(rules, d('2026-10-31'))!.id, 'a');
  assert.equal(pickCommissionRule(rules, d('2026-11-01'))!.id, 'b');
  assert.equal(pickCommissionRule(rules, d('2026-12-03'))!.id, 'c');
  assert.equal(pickCommissionRule(rules, d('2026-07-01')), null);
});
test('fechas y política de cancelación en hora de Guayaquil', () => {
  const start = toInstant('2026-12-26', 1140, 'America/Guayaquil');
  assert.equal(start.toISOString(), '2026-12-27T00:00:00.000Z');
  assert.equal(freeCancelUntil(start, 'MODERATE').toISOString(), '2026-12-26T12:00:00.000Z');
  assert.equal(toInstant('2026-12-26', 1440, 'America/Guayaquil').toISOString(), '2026-12-27T05:00:00.000Z');
  assert.equal(usd(117600), '$1.176,00');
});
