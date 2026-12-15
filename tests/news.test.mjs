import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { announcementExpiry, articleText, stripBoilerplate, titleLastDate, normalizeAttention, parseArticleHtml, parseNewsList, pickAnnouncement, sameAttention } from '../scripts/lib/outages.mjs';

const read = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

const entry = (title, date, href = '/uk/novini/x') =>
  `<li class="news-by-category-item new-item"><div class="new-date">${date}</div>` +
  `<div class="new-content"><p class="new-content-header">${title}</p></div><a class="new-link" href="${href}"></a></li>`;
const list = (...items) => `<ul class="news-by-category-list" data-category="0">${items.join('')}</ul>`;

test('parseNewsList: берёт только вкладку «все»', () => {
  const r = parseNewsList(read('news-list.html'));
  assert.equal(r.found, true);
  assert.equal(r.items.length, 6);
  assert.equal(r.items[0].title, '💧 Друзі, ви запитуєте: «Де вода?» Відповідаємо!');
  assert.equal(r.items[0].date, '11.12.2026');
  assert.equal(r.items[0].iso, '2026-12-11T00:00:00+02:00');
  assert.equal(r.items[1].href, 'https://infoxvod.com.ua/uk/novini/avarijne-vidklyuchennya-vodi-u-chastini-odesi-ta-odeskoi-oblasti-11-grudnya-2026-roku');
});

test('parseNewsList: страница без новостей', () => {
  assert.deepEqual(parseNewsList('<html>blocked</html>'), { found: false, items: [] });
});

test('parseNewsList: главная с обычным списком новостей', () => {
  const r = parseNewsList('<ul class="news-list"><li class="new-item"><div class="new-date">11.12.2026</div><p class="new-content-header">A</p><a class="new-link" href="https://h/x"></a></li></ul>');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].href, 'https://h/x');
});

test('pickAnnouncement: реальный список -> новость про аварийное отключение', () => {
  const picked = pickAnnouncement(parseNewsList(read('news-list.html')).items, new Date('2026-12-11T12:00:00+02:00'));
  assert.equal(picked.title, '🚱 Аварійне відключення води у частині Одеси та Одеської області 11 грудня 2026 року!');
  assert.equal(picked.href, 'https://infoxvod.com.ua/uk/novini/avarijne-vidklyuchennya-vodi-u-chastini-odesi-ta-odeskoi-oblasti-11-grudnya-2026-roku');
});

test('pickAnnouncement: нужных заголовков нет -> null', () => {
  const items = parseNewsList(list(entry('Нагадуємо про показники', '03.12.2026'), entry('Тарифи', '01.12.2026'))).items;
  assert.equal(pickAnnouncement(items), null);
  assert.equal(pickAnnouncement([]), null);
});

test('pickAnnouncement: берёт самую свежую по дате, при равенстве первую в списке', () => {
  const items = parseNewsList(
    list(
      entry('Відключення A', '07.12.2026'),
      entry('Аварійне B', '11.12.2026'),
      entry('Відключення C', '11.12.2026'),
      entry('Відключення D', '09.12.2026'),
    ),
  ).items;
  assert.equal(pickAnnouncement(items, new Date('2026-12-11T12:00:00+02:00')).title, 'Аварійне B');
});

test('pickAnnouncement: регистр не важен, дата не разобрана -> всё равно подходит', () => {
  const items = parseNewsList(list(entry('АВАРІЙНЕ ВІДКЛЮЧЕННЯ', 'вчора'))).items;
  assert.equal(pickAnnouncement(items).title, 'АВАРІЙНЕ ВІДКЛЮЧЕННЯ');
});

test('parseArticleHtml: новость из фикстуры', () => {
  const r = parseArticleHtml(read('news-article.html'));
  assert.equal(r.found, true);
  assert.equal(r.since, '2026-12-11T13:24:00+02:00');
  const lines = r.text.split('\n');
  assert.equal(lines[0], '🚱 Аварійне відключення води у частині Одеси та Одеської області 11 грудня 2026 року!');
  assert.equal(lines.filter((l) => l.startsWith('🚱')).length, 1);
  assert.ok(lines.includes('⏰ Орієнтовно з 14:00 до 17:00'));
  assert.ok(lines.includes('📍 м. Одеса — колишнє Ленселище та ж/м «Нова Слобідка».'));
  assert.equal(lines.at(-1), '💧 За можливості просимо зробити необхідний запас води.');
  assert.ok(!r.text.includes('Дякуємо'));
  assert.ok(!r.text.includes('0-800'));
  assert.ok(!r.text.includes('Цілодобовий'));
  assert.ok(!r.text.includes('<'));
  assert.ok(!/\n\n/.test(r.text));
});

test('parseArticleHtml: заголовок добавляется, если текст начинается не с него', () => {
  const html = '<h1>Заголовок</h1><div id="news_content"><p>Текст</p></div>';
  const r = parseArticleHtml(html);
  assert.equal(r.text, 'Заголовок\nТекст');
  assert.equal(r.since, null);
});

test('parseArticleHtml: вложенные div внутри текста', () => {
  const html = '<div id="news_content"><div><p>Один</p><div>Два<br>Три</div></div></div><div>Чужое</div>';
  assert.equal(parseArticleHtml(html).text, 'Один\nДва\nТри');
});

test('parseArticleHtml: дата из блока, если нет meta', () => {
  const html = '<div class="news-content-info-date">11.12.2026</div><div id="news_content"><p>Текст</p></div>';
  assert.equal(parseArticleHtml(html).since, '2026-12-11T00:00:00+02:00');
});

test('parseArticleHtml: нет блока или он пуст -> не найден', () => {
  assert.equal(parseArticleHtml('<html>blocked</html>').found, false);
  assert.equal(parseArticleHtml('<div id="news_content"> <p> </p> </div>').found, false);
  assert.equal(parseArticleHtml('<div id="news_content"><p>не закрыт').found, false);
});

test('articleText: сущности, переносы и пробелы', () => {
  assert.equal(articleText('<p>А&nbsp;&nbsp;Б &amp; В &#8217; &#x41;</p><p> </p><p>Г<br/>Д</p>'), 'А Б & В ’ A\nГ\nД');
  assert.equal(articleText('<p>&#99999999999;</p>'), '&#99999999999;');
});

test('normalizeAttention и sameAttention', () => {
  assert.equal(normalizeAttention(null), null);
  assert.equal(normalizeAttention({ text: '  ' }), null);
  assert.deepEqual(normalizeAttention({ text: ' т ', since: 5 }), { text: 'т', since: null });
  assert.equal(sameAttention(undefined, null), true);
  assert.equal(sameAttention({ text: 'a', since: 's' }, { text: 'a', since: 's' }), true);
  assert.equal(sameAttention({ text: 'a', since: 's' }, { text: 'a', since: 't' }), false);
  assert.equal(sameAttention(null, { text: 'a' }), false);
});

test('stripBoilerplate: убирает блок с телефонами и благодарность в конце строки', () => {
  const src = 'Текст.\n💧 Просимо запас. Дякуємо за розуміння та перепрошуємо!\n☎️ Цілодобовий інформаційний центр:\n0-800-000-000, 000-000-00-00.\nПісля';
  assert.equal(stripBoilerplate(src), 'Текст.\n💧 Просимо запас.\nПісля');
});

test('stripBoilerplate: обычный текст и числа в нём не трогаются', () => {
  const src = 'З 14:00 до 17:00\n0-800 в середине слова не телефон: звоните 0-800-000-000';
  assert.equal(stripBoilerplate(src), src);
  assert.equal(stripBoilerplate(''), '');
});

test('stripBoilerplate: строка только с благодарностью исчезает', () => {
  assert.equal(stripBoilerplate('А\nДякуємо за розуміння!\nБ'), 'А\nБ');
});

const NOW = (iso) => new Date(iso);

test('titleLastDate: диапазон, один день, через месяц и через год', () => {
  assert.deepEqual(titleLastDate('Відключення 8–9 грудня 2026 року', '07.12.2026'), { t: Date.UTC(2026, 11, 9), y: 2026, mo: 12, d: 9 });
  assert.equal(titleLastDate('Відключення 11 грудня 2026 року!', '11.12.2026').d, 11);
  assert.equal(titleLastDate('Відключення 30 листопада - 1 грудня', '28.11.2026').mo, 12);
  const ny = titleLastDate('Відключення 31 грудня — 1 січня', '29.12.2026');
  assert.equal(ny.y, 2027);
  assert.equal(ny.mo, 1);
});

test('titleLastDate: нет даты, несуществующая дата, регистр месяца', () => {
  assert.equal(titleLastDate('Відключення без дати', '11.12.2026'), null);
  assert.equal(titleLastDate('Відключення 31 лютого 2026', '11.12.2026'), null);
  assert.equal(titleLastDate('Відключення 5 ГРУДНЯ 2026', '01.12.2026').d, 5);
  assert.equal(titleLastDate(undefined, undefined), null);
});

test('announcementExpiry: конец дня работ по Киеву, иначе дни от публикации', () => {
  assert.equal(announcementExpiry({ title: 'Відключення 11 грудня 2026', date: '10.12.2026' }), Date.parse('2026-12-12T00:00:00+02:00'));
  assert.equal(announcementExpiry({ title: 'Відключення', date: '11.12.2026' }), Date.parse('2026-12-13T00:00:00+02:00'));
  assert.equal(announcementExpiry({ title: 'Відключення', date: '11.12.2026' }, 5), Date.parse('2026-12-16T00:00:00+02:00'));
  assert.equal(announcementExpiry({ title: 'Відключення', date: 'вчора' }), null);
});

test('pickAnnouncement: действует весь день работ и снимается в полночь по Киеву', () => {
  const items = parseNewsList(read('news-list.html')).items;
  assert.equal(pickAnnouncement(items, NOW('2026-12-11T23:59:59+02:00')).href, 'https://infoxvod.com.ua/uk/novini/avarijne-vidklyuchennya-vodi-u-chastini-odesi-ta-odeskoi-oblasti-11-grudnya-2026-roku');
  assert.equal(pickAnnouncement(items, NOW('2026-12-12T00:00:00+02:00')), null);
  assert.equal(pickAnnouncement(items, NOW('2026-12-15T10:00:00+02:00')), null);
});

test('pickAnnouncement: более ранняя ещё действующая новость выигрывает у просроченной свежей', () => {
  const items = parseNewsList(
    list(entry('Аварійне відключення 14 грудня 2026', '14.12.2026', '/n/today'), entry('Планове відключення 16 грудня 2026', '13.12.2026', '/n/plan')),
  ).items;
  assert.equal(pickAnnouncement(items, NOW('2026-12-14T12:00:00+02:00')).href, '/n/today');
  assert.equal(pickAnnouncement(items, NOW('2026-12-15T12:00:00+02:00')).href, '/n/plan');
  assert.equal(pickAnnouncement(items, NOW('2026-12-17T00:00:00+02:00')), null);
});

test('pickAnnouncement: заголовок без даты живёт заданное число суток', () => {
  const items = parseNewsList(list(entry('Аварійне відключення води', '11.12.2026'))).items;
  assert.ok(pickAnnouncement(items, NOW('2026-12-12T23:00:00+02:00')));
  assert.equal(pickAnnouncement(items, NOW('2026-12-13T00:00:00+02:00')), null);
  assert.ok(pickAnnouncement(items, NOW('2026-12-13T00:00:00+02:00'), 5));
});
