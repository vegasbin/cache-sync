import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, parseConfig } from '../scripts/lib/config.mjs';

const valid = {
  baseUrl: 'https://example.test',
  routes: { schedule: '/uk/list/', attention: '/uk/news/' },
};
const parse = (over) => parseConfig(JSON.stringify({ ...valid, ...over }));

test('parseConfig: маршруты строятся от baseUrl', () => {
  assert.deepEqual(parse({}), {
    baseUrl: 'https://example.test',
    scheduleUrl: 'https://example.test/uk/list/',
    attentionUrl: 'https://example.test/uk/news/',
  });
});

test('parseConfig: одинаковые маршруты разрешены', () => {
  const parsed = parse({ routes: { schedule: '/same', attention: '/same' } });
  assert.equal(parsed.scheduleUrl, parsed.attentionUrl);
});

test('parseConfig: отклоняет некорректный JSON и пустые поля', () => {
  assert.throws(() => parseConfig('{'), /некорректный JSON/);
  assert.throws(() => parseConfig(''), /не задан/);
  assert.throws(() => parse({ routes: { schedule: '/x' } }), /attention/);
});

test('parseConfig: запрещает чужой домен, логин и query', () => {
  assert.throws(() => parse({ routes: { ...valid.routes, attention: 'https://other.test/' } }), /тот же домен/);
  assert.throws(() => parse({ baseUrl: 'https://user:pass@example.test' }), /логин/);
  assert.throws(() => parse({ routes: { ...valid.routes, schedule: '/a?x=1' } }), /query/);
});

test('loadConfig: читает только SOURCE_CONFIG', () => {
  assert.equal(loadConfig({ SOURCE_CONFIG: JSON.stringify(valid) }).scheduleUrl, 'https://example.test/uk/list/');
  assert.throws(() => loadConfig({ SOURCE_URL: 'https://example.test' }), /SOURCE_CONFIG/);
});
