import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SCHEMA_VERSION, parseRepairsHtml, validateOutages, toIso, comparable, failureStatus, okStatus, sameFailure } from '../scripts/lib/outages.mjs';

const read = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

test('toIso: зимнее время +02:00, летнее +03:00', () => {
  assert.equal(toIso('14.11.2026', '11:25'), '2026-11-14T11:25:00+02:00');
  assert.equal(toIso('15.07.2026', '09:00'), '2026-07-15T09:00:00+03:00');
  assert.equal(toIso('bad', '11:25'), null);
});

test('parseRepairsHtml: реальные строки', () => {
  const r = parseRepairsHtml(read('list.html'));
  assert.equal(r.found, true);
  assert.equal(r.outages.length, 2);
  const [a, b] = r.outages;
  assert.equal(a.address, 'ШЕВЧЕНКА ПРОСП.');
  assert.equal(a.partial, true);
  assert.equal(a.progressPercent, 6);
  assert.equal(a.start, '2026-11-14T11:25:00+02:00');
  assert.equal(a.restore, '2026-11-14T17:00:00+02:00');
  assert.equal(a.restoreKind, 'planned');
  assert.equal(b.address, 'ЛЕСІ УКРАЇНКИ ПРОСП.');
  assert.notEqual(a.id, b.id);
  assert.equal(validateOutages(r).ok, true);
});

test('пустой список валиден', () => {
  const r = parseRepairsHtml(read('list-empty.html'));
  assert.deepEqual(r, { found: true, outages: [], skipped: 0 });
  assert.equal(validateOutages(r).ok, true);
});

test('страница-заглушка невалидна', () => {
  const r = parseRepairsHtml('<html>blocked</html>');
  assert.equal(validateOutages(r).ok, false);
});

test('comparable: учитывает прогресс, игнорирует номер строки', () => {
  const a = parseRepairsHtml(read('list.html')).outages;
  assert.equal(comparable(a), comparable(a.map((o) => ({ ...o, number: 9 }))));
  assert.notEqual(comparable(a), comparable(a.map((o) => ({ ...o, progressPercent: 50 }))));
  const b = a.map((o) => ({ ...o }));
  b[0].restore = '2026-11-14T18:00:00+02:00';
  assert.notEqual(comparable(a), comparable(b));
});

test('failure status', () => {
  const s = failureStatus('x');
  assert.equal(sameFailure(s, failureStatus('x')), true);
});

test('белое время восстановления = фактическое', () => {
  const html = read('list.html').replace('style="color: #60b6d9;"', 'style=""');
  assert.equal(parseRepairsHtml(html).outages[0].restoreKind, 'actual');
});

const item = ({ n = 1, place = 'ВУЛ. ТЕСТ', pct = 10, start = ['14.11.2026', '11:25'], restore = ['14.11.2026', '17:00', '#60b6d9'], liClass = 'shutdown-crush-item' } = {}) =>
  `<li class="${liClass}"><p>${n}</p><p class="place">${place}</p>` +
  `<div class="shutdown-crush-process"><span class="shutdown-crush-value">${pct}%</span></div>` +
  (start ? `<p class="shutdown-time" style=""><span>${start[0]} </span><span>${start[1]} </span></p>` : '') +
  (restore ? `<p class="shutdown-time" style="color: ${restore[2] ?? ''};"><span>${restore[0]} </span><span>${restore[1]} </span></p>` : '') +
  '</li>';
const page = (...items) =>
  `<html><body><div class="repairs-table"><ul class="shutdown-crush-list">${items.join('')}</ul></div></body></html>`;

test('toIso: границы перехода на летнее и зимнее время', () => {
  assert.equal(toIso('29.03.2026', '02:59'), '2026-03-29T02:59:00+02:00');
  assert.equal(toIso('29.03.2026', '04:00'), '2026-03-29T04:00:00+03:00');
  assert.equal(toIso('25.10.2026', '02:59'), '2026-10-25T02:59:00+03:00');
  assert.equal(toIso('25.10.2026', '04:00'), '2026-10-25T04:00:00+02:00');
  assert.equal(toIso('24.10.2026', '23:59'), '2026-10-24T23:59:00+03:00');
});

test('toIso: однозначные числа и пробелы', () => {
  assert.equal(toIso(' 5.1.2026 ', ' 9:05 '), '2026-01-05T09:05:00+02:00');
  assert.equal(toIso('01.07.2026', '00:00'), '2026-07-01T00:00:00+03:00');
});

test('toIso: несуществующие даты и время -> null', () => {
  assert.equal(toIso('32.13.2026', '10:00'), null);
  assert.equal(toIso('31.02.2026', '10:00'), null);
  assert.equal(toIso('29.02.2026', '10:00'), null);
  assert.equal(toIso('14.11.2026', '24:00'), null);
  assert.equal(toIso('14.11.2026', '10:60'), null);
  assert.equal(toIso('00.11.2026', '10:00'), null);
  assert.equal(toIso('14.00.2026', '10:00'), null);
});

test('toIso: високосный день существует', () => {
  assert.equal(toIso('29.02.2028', '10:00'), '2028-02-29T10:00:00+02:00');
});

test('toIso: пусто и не строки -> null', () => {
  assert.equal(toIso(undefined, undefined), null);
  assert.equal(toIso('14.11.2026', ''), null);
  assert.equal(toIso('', '10:00'), null);
  assert.equal(toIso(null, '10:00'), null);
});

test('parseRepairsHtml: полный полевой набор', () => {
  const r = parseRepairsHtml(page(item({ n: 7, place: 'ВУЛ. ТЕСТ', pct: 42 })));
  assert.deepEqual(r.outages[0], {
    id: r.outages[0].id,
    number: 7,
    address: 'ВУЛ. ТЕСТ',
    partial: false,
    progressPercent: 42,
    start: '2026-11-14T11:25:00+02:00',
    restore: '2026-11-14T17:00:00+02:00',
    restoreKind: 'planned',
    restoreColor: '#60b6d9',
    rawStart: '14.11.2026 11:25',
    rawRestore: '14.11.2026 17:00',
  });
});

test('parseRepairsHtml: «частково» с запятой и регистром отделяется от адреса', () => {
  const r = parseRepairsHtml(page(item({ place: 'ВУЛ. ТЕСТ, Частково ' }), item({ place: 'ВУЛ. ІНША' })));
  assert.equal(r.outages[0].partial, true);
  assert.equal(r.outages[0].address, 'ВУЛ. ТЕСТ');
  assert.equal(r.outages[1].partial, false);
});

test('parseRepairsHtml: сущности в адресе декодируются', () => {
  const r = parseRepairsHtml(page(item({ place: 'ВУЛ. &quot;А&quot; &amp; Б&nbsp;&#39;В&#039;' })));
  assert.equal(r.outages[0].address, 'ВУЛ. "А" & Б \'В\'');
});

test('parseRepairsHtml: нет времени восстановления', () => {
  const o = parseRepairsHtml(page(item({ restore: null }))).outages[0];
  assert.equal(o.restore, null);
  assert.equal(o.restoreKind, null);
  assert.equal(o.restoreColor, null);
  assert.equal(o.rawRestore, null);
});

test('parseRepairsHtml: нет прогресса -> null', () => {
  const html = page(item()).replace(/<div class="shutdown-crush-process">.*?<\/div>/, '');
  assert.equal(parseRepairsHtml(html).outages[0].progressPercent, null);
});

test('parseRepairsHtml: белый и пустой цвет = фактическое время', () => {
  assert.equal(parseRepairsHtml(page(item({ restore: ['14.11.2026', '17:00', '#fff'] }))).outages[0].restoreKind, 'actual');
  assert.equal(parseRepairsHtml(page(item({ restore: ['14.11.2026', '17:00', ''] }))).outages[0].restoreKind, 'actual');
  assert.equal(parseRepairsHtml(page(item({ restore: ['14.11.2026', '17:00', '#60B6D9'] }))).outages[0].restoreKind, 'planned');
});

test('parseRepairsHtml: время без разбора восстановления даёт restore null, но restoreKind тоже null', () => {
  const o = parseRepairsHtml(page(item({ restore: ['мусор', '17:00', '#60b6d9'] }))).outages[0];
  assert.equal(o.restore, null);
  assert.equal(o.restoreKind, null);
  assert.equal(o.rawRestore, 'мусор 17:00');
});

test('parseRepairsHtml: дополнительные классы и другой порядок атрибутов не ломают разбор', () => {
  const html = page(item({ liClass: 'shutdown-crush-item active' }))
    .replace('<p class="place">', '<p data-x="1" class="place">')
    .replace('<p class="shutdown-time" style="">', '<p style="" class="shutdown-time">');
  const r = parseRepairsHtml(html);
  assert.equal(r.outages.length, 1);
  assert.equal(r.outages[0].start, '2026-11-14T11:25:00+02:00');
  assert.equal(validateOutages(r).ok, true);
});

test('parseRepairsHtml: запись без адреса считается пропущенной, и валидация падает', () => {
  const html = page(item(), item({ place: '' }));
  const r = parseRepairsHtml(html);
  assert.equal(r.outages.length, 1);
  assert.equal(r.skipped, 1);
  assert.equal(validateOutages(r).ok, false);
});

test('parseRepairsHtml: нужны оба признака страницы', () => {
  assert.equal(parseRepairsHtml('<ul class="shutdown-crush-list"></ul>').found, false);
  assert.equal(parseRepairsHtml('<div class="repairs-table"></div>').found, false);
});

test('validateOutages: запись без начала невалидна, null и пусто тоже', () => {
  assert.equal(validateOutages(parseRepairsHtml(page(item({ start: ['мусор', '11:25'] })))).ok, false);
  assert.equal(validateOutages(null).ok, false);
  assert.equal(validateOutages(undefined).ok, false);
  assert.deepEqual(validateOutages(parseRepairsHtml(page(item(), item({ place: 'ВУЛ. Б' })))), { ok: true, count: 2 });
});

test('id: стабилен при смене процента и номера, различается по адресу и времени', () => {
  const base = parseRepairsHtml(page(item())).outages[0].id;
  assert.equal(parseRepairsHtml(page(item({ pct: 99, n: 5 }))).outages[0].id, base);
  assert.equal(parseRepairsHtml(page(item({ place: 'вул. тест' }))).outages[0].id, base);
  assert.notEqual(parseRepairsHtml(page(item({ place: 'ВУЛ. ІНША' }))).outages[0].id, base);
  assert.notEqual(parseRepairsHtml(page(item({ start: ['14.11.2026', '11:26'] }))).outages[0].id, base);
});

test('comparable: порядок записей не важен, null и пусто эквивалентны', () => {
  const a = parseRepairsHtml(page(item(), item({ place: 'ВУЛ. Б' }))).outages;
  assert.equal(comparable(a), comparable([...a].reverse()));
  assert.equal(comparable(null), comparable([]));
  assert.notEqual(comparable(a), comparable(a.slice(0, 1)));
});

test('comparable: меняется при смене partial, address и restoreKind', () => {
  const a = parseRepairsHtml(page(item())).outages;
  assert.notEqual(comparable(a), comparable(a.map((o) => ({ ...o, partial: true }))));
  assert.notEqual(comparable(a), comparable(a.map((o) => ({ ...o, restoreKind: 'actual' }))));
  assert.notEqual(comparable(a), comparable(a.map((o) => ({ ...o, rawStart: 'x' }))));
});

test('failureStatus и okStatus', () => {
  const f = failureStatus('первая\nвторая', 't');
  assert.deepEqual(f, { status: 'failed', ok: false, code: null, message: 'первая', at: 't' });
  assert.equal(failureStatus('').message, 'нет данных');
  assert.equal(failureStatus(null).message, 'нет данных');
  assert.equal(failureStatus('x'.repeat(500)).message.length, 200);
  assert.deepEqual(okStatus('t'), { status: 'parsed', ok: true, code: 200, message: null, at: 't' });
  assert.ok(!Number.isNaN(Date.parse(okStatus().at)));
  assert.match(SCHEMA_VERSION, /^\d+\.\d+\.\d+$/);
});

test('sameFailure: разные сообщения, успех и отсутствие статуса', () => {
  const a = failureStatus('x', 't1');
  assert.equal(sameFailure(a, failureStatus('x', 't2')), true);
  assert.equal(sameFailure(a, failureStatus('y', 't2')), false);
  assert.equal(sameFailure(okStatus('t'), failureStatus('x')), false);
  assert.equal(sameFailure(null, failureStatus('x')), false);
});
