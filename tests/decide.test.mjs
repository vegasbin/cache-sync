import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCHEMA_VERSION, failureStatus, okStatus, parseRepairsHtml } from '../scripts/lib/outages.mjs';
import { decideFailure, decideSuccess } from '../scripts/lib/decide.mjs';

const outages = parseRepairsHtml(fs.readFileSync(new URL('./fixtures/list.html', import.meta.url), 'utf8')).outages;
const T0 = '2026-11-13T10:00:00.000Z';
const T1 = '2026-11-13T11:00:00.000Z';

const stored = (over = {}) => ({
  lastUpdated: T0,
  outages,
  attention: null,
  lastUpdateStatus: okStatus(T0),
  meta: { schemaVersion: SCHEMA_VERSION },
  ...over,
});

test('decideSuccess: нет файла -> пишем', () => {
  const d = decideSuccess(null, { outages }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, true);
  assert.deepEqual(d.state, {
    lastUpdated: T1,
    outages,
    attention: null,
    lastUpdateStatus: okStatus(T1),
    meta: { schemaVersion: SCHEMA_VERSION },
  });
});

test('decideSuccess: те же данные -> не пишем', () => {
  const d = decideSuccess(stored(), { outages: structuredClone(outages) }, T1);
  assert.equal(d.write, false);
  assert.equal(d.changed, false);
  assert.equal(d.state, undefined);
});

test('decideSuccess: другой номер строки и порядок не считаются изменением', () => {
  const next = outages.map((o) => ({ ...o, number: o.number + 10 })).reverse();
  assert.equal(decideSuccess(stored(), { outages: next }, T1).write, false);
});

test('decideSuccess: изменился процент -> пишем, lastUpdated обновляется', () => {
  const next = outages.map((o) => ({ ...o, progressPercent: 77 }));
  const d = decideSuccess(stored(), { outages: next }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, true);
  assert.equal(d.state.lastUpdated, T1);
  assert.deepEqual(d.state.outages, next);
});

test('decideSuccess: запись исчезла и список опустел', () => {
  const d = decideSuccess(stored(), { outages: [] }, T1);
  assert.equal(d.write, true);
  assert.deepEqual(d.state.outages, []);
  assert.equal(d.state.lastUpdated, T1);
});

test('decideSuccess: восстановление после ошибки без изменений сохраняет данные и lastUpdated', () => {
  const ex = stored({ lastUpdateStatus: failureStatus('сбой', T0) });
  const d = decideSuccess(ex, { outages }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, false);
  assert.equal(d.recovered, true);
  assert.equal(d.state.lastUpdated, T0);
  assert.deepEqual(d.state.outages, outages);
  assert.deepEqual(d.state.lastUpdateStatus, okStatus(T1));
});

test('decideSuccess: восстановление и изменение данных одновременно', () => {
  const ex = stored({ lastUpdateStatus: failureStatus('сбой', T0) });
  const d = decideSuccess(ex, { outages: [] }, T1);
  assert.equal(d.changed, true);
  assert.equal(d.recovered, true);
  assert.equal(d.state.lastUpdated, T1);
});

test('decideSuccess: нет версии формата -> дописываем без смены данных', () => {
  const ex = stored();
  delete ex.meta;
  const d = decideSuccess(ex, { outages }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, false);
  assert.equal(d.state.lastUpdated, T0);
  assert.deepEqual(d.state.meta, { schemaVersion: SCHEMA_VERSION });
});

test('decideSuccess: старая версия формата тоже дописывается', () => {
  const d = decideSuccess(stored({ meta: { schemaVersion: '0.1.0' } }), { outages }, T1);
  assert.equal(d.write, true);
  assert.deepEqual(d.state.meta, { schemaVersion: SCHEMA_VERSION });
});

test('decideSuccess: файл без поля outages дополняется', () => {
  const ex = stored();
  delete ex.outages;
  assert.deepEqual(decideSuccess(ex, { outages: [] }, T1).state.outages, []);
  assert.equal(decideSuccess(ex, { outages }, T1).changed, true);
});

test('decideSuccess: existing не мутируется', () => {
  const ex = stored();
  const copy = structuredClone(ex);
  decideSuccess(ex, { outages: [] }, T1);
  assert.deepEqual(ex, copy);
});

const ATT = { text: 'Аварійне відключення', since: '2026-12-11T13:24:00+02:00' };

test('decideSuccess: появилось объявление -> пишем, lastUpdated обновляется', () => {
  const d = decideSuccess(stored({ attention: null }), { outages, attention: ATT }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, false);
  assert.equal(d.attentionChanged, true);
  assert.deepEqual(d.state.attention, ATT);
  assert.equal(d.state.lastUpdated, T1);
  assert.deepEqual(d.state.outages, outages);
});

test('decideSuccess: то же объявление -> не пишем', () => {
  const d = decideSuccess(stored({ attention: ATT }), { outages, attention: { ...ATT } }, T1);
  assert.equal(d.write, false);
  assert.equal(d.attentionChanged, false);
});

test('decideSuccess: изменился текст объявления -> пишем', () => {
  const d = decideSuccess(stored({ attention: ATT }), { outages, attention: { ...ATT, text: 'Новый текст' } }, T1);
  assert.equal(d.write, true);
  assert.equal(d.state.attention.text, 'Новый текст');
});

test('decideSuccess: объявление снято (null) -> пишем null', () => {
  const d = decideSuccess(stored({ attention: ATT }), { outages, attention: null }, T1);
  assert.equal(d.write, true);
  assert.equal(d.state.attention, null);
});

test('decideSuccess: объявление не получено (undefined) -> прежнее сохраняется', () => {
  const same = decideSuccess(stored({ attention: ATT }), { outages }, T1);
  assert.equal(same.write, false);
  const withOutages = decideSuccess(stored({ attention: ATT }), { outages: [] }, T1);
  assert.equal(withOutages.write, true);
  assert.deepEqual(withOutages.state.attention, ATT);
});

test('decideSuccess: объявление и отключения меняются вместе', () => {
  const d = decideSuccess(stored(), { outages: [], attention: ATT }, T1);
  assert.equal(d.changed, true);
  assert.equal(d.attentionChanged, true);
  assert.equal(d.state.lastUpdated, T1);
  assert.deepEqual(d.state.attention, ATT);
});

test('decideSuccess: в файле без поля attention оно дописывается как null', () => {
  const ex = stored();
  delete ex.attention;
  const d = decideSuccess(ex, { outages }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, false);
  assert.equal(d.state.lastUpdated, T0);
  assert.equal(d.state.attention, null);
  assert.equal(d.state.meta.schemaVersion, '1.0.0');
});

test('версия формата прежняя', () => {
  assert.equal(SCHEMA_VERSION, '1.0.0');
});

test('decideFailure: нет файла -> не пишем', () => {
  assert.equal(decideFailure(null, 'сбой', undefined, T1).write, false);
});

test('decideFailure: первая ошибка сохраняет данные', () => {
  const ex = stored();
  const d = decideFailure(ex, 'сбой', undefined, T1);
  assert.equal(d.write, true);
  assert.deepEqual(d.state, { ...ex, lastUpdateStatus: failureStatus('сбой', T1) });
});

test('decideFailure: повтор той же ошибки не пишет, другая пишет', () => {
  const ex = stored({ lastUpdateStatus: failureStatus('сбой', T0) });
  assert.equal(decideFailure(ex, 'сбой', undefined, T1).write, false);
  const d = decideFailure(ex, 'другое\nстрока', undefined, T1);
  assert.equal(d.write, true);
  assert.equal(d.state.lastUpdateStatus.message, 'другое');
});

test('decideFailure: файл с пустым списком тоже получает статус ошибки', () => {
  const ex = stored({ outages: [], lastUpdated: null, lastUpdateStatus: null });
  assert.equal(decideFailure(ex, 'сбой', undefined, T1).write, true);
});

test('decideSuccess: при восстановлении без изменений остаются прежние записи, а не новые с другими номерами', () => {
  const ex = stored({ lastUpdateStatus: failureStatus('сбой', T0) });
  const shifted = outages.map((o) => ({ ...o, number: o.number + 10 }));
  const d = decideSuccess(ex, { outages: shifted }, T1);
  assert.equal(d.changed, false);
  assert.deepEqual(d.state.outages, outages);
});

test('decideSuccess: пустой файл и нет отключений -> поля outages и lastUpdated записаны', () => {
  const d = decideSuccess({}, { outages: [], attention: null }, T1);
  assert.equal(d.write, true);
  assert.equal(d.changed, true);
  assert.deepEqual(d.state.outages, []);
  assert.equal(d.state.lastUpdated, T1);
});

test('decideSuccess: файл только со статусом ошибки дополняется пустым списком', () => {
  const ex = { lastUpdateStatus: failureStatus('сбой', T0) };
  const d = decideSuccess(ex, { outages: [] }, T1);
  assert.deepEqual(d.state.outages, []);
  assert.equal(d.state.lastUpdated, T1);
});

test('decideFailure: новое объявление пишется даже при той же ошибке', () => {
  const first = decideFailure({ outages: [], attention: null }, 'сбой', undefined, T1).state;
  const attention = { text: 'текст', since: null };
  const d = decideFailure(first, 'сбой', attention, '2030-01-01T00:00:00.000Z');
  assert.equal(d.write, true);
  assert.equal(d.attentionChanged, true);
  assert.deepEqual(d.state.attention, attention);
  assert.equal(d.state.lastUpdated, '2030-01-01T00:00:00.000Z');
  assert.deepEqual(d.state.outages, []);
  assert.equal(decideFailure(d.state, 'сбой', attention, T1).write, false);
});

test('decideFailure: отсутствие новостей убирает объявление, сбой новостей оставляет', () => {
  const ex = { outages: [], attention: { text: 'текст', since: null } };
  assert.equal(decideFailure(ex, 'сбой', null, T1).state.attention, null);
  assert.deepEqual(decideFailure(ex, 'сбой', undefined, T1).state.attention, ex.attention);
});
