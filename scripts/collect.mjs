import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { parseArticleHtml, parseNewsList, parseRepairsHtml, pickAnnouncement, validateOutages } from './lib/outages.mjs';
import { decideFailure, decideSuccess } from './lib/decide.mjs';
import { loadConfig } from './lib/config.mjs';

let config;
try {
  config = loadConfig();
} catch (e) {
  console.error(`::error::Не удалось загрузить SOURCE_CONFIG: ${e.message}`);
  process.exit(1);
}

const SCHEDULE_URL = config.scheduleUrl;
const ATTENTION_URL = config.attentionUrl;
const SAME_SOURCE = SCHEDULE_URL === ATTENTION_URL;
const MAX_RETRY = Number(process.env.MAX_RETRY || 4);
const NEWS_RETRY = Number(process.env.NEWS_RETRY || 3);
const ATTENTION_DAYS = Number(process.env.ATTENTION_DAYS || 2);
const OUT = process.env.OUT_FILE || path.join('data', 'state.json');
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SECRETS = [...new Set([SCHEDULE_URL, ATTENTION_URL].flatMap((address) => {
  const url = new URL(address);
  return [address, url.origin, url.host, url.hostname, url.pathname === '/' ? '' : url.pathname];
}))]
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);
const redact = (v) => SECRETS.reduce((text, secret) => text.split(secret).join('***'), String(v));
const log = (...a) => console.log('[collect]', ...a.map(redact));

async function fetchOnce(context) {
  const page = await context.newPage();
  try {
    await page.goto(SCHEDULE_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
    await page.waitForSelector('ul.shutdown-crush-list', { state: 'attached', timeout: 20_000 }).catch(() => {});
    await page.waitForSelector('li.shutdown-crush-item', { timeout: 4_000 }).catch(() => {});
    if (SAME_SOURCE) {
      await page.waitForSelector('li.new-item', { state: 'attached', timeout: 15_000 }).catch(() => {});
    }
    const html = await page.content();
    return { ...parseRepairsHtml(html), html: SAME_SOURCE ? html : null };
  } finally {
    await page.close();
  }
}

async function openPage(context, url, selector) {
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await page.waitForSelector(selector, { state: 'attached', timeout: 15_000 }).catch(() => {});
    return await page.content();
  } finally {
    await page.close();
  }
}

async function fetchAttentionOnce(context, listHtml) {
  const list = parseNewsList(listHtml ?? (await openPage(context, ATTENTION_URL, 'li.new-item')));
  if (!list.found) throw new Error('список новостей не найден на странице');
  const picked = pickAnnouncement(list.items, new Date(), ATTENTION_DAYS);
  if (!picked) return null;
  const article = parseArticleHtml(await openPage(context, new URL(picked.href, ATTENTION_URL).href, '#news_content'));
  if (!article.found) throw new Error('текст новости не найден на странице');
  return { text: article.text, since: article.since ?? picked.iso };
}

async function fetchAttention(context, sharedHtml) {
  let reason = 'нет данных';
  for (let attempt = 1; attempt <= NEWS_RETRY; attempt++) {
    try {
      log(`новости: попытка ${attempt}/${NEWS_RETRY}`);
      return { ok: true, attention: await fetchAttentionOnce(context, attempt === 1 ? sharedHtml : null) };
    } catch (e) {
      reason = e.message.split('\n')[0];
      log(`новости: неудача: ${reason}`);
      if (attempt < NEWS_RETRY) await sleep(2000 * attempt + Math.random() * 500);
    }
  }
  return { ok: false, reason };
}

async function readExisting() {
  try { return JSON.parse(await fs.readFile(OUT, 'utf8')); } catch { return null; }
}
async function writeOut(obj) {
  await fs.mkdir(path.dirname(OUT), { recursive: true });
  const tmp = `${OUT}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(obj, null, 2) + '\n');
  await fs.rename(tmp, OUT);
}

let browser = null, context = null, result = null, sharedHtml = null, lastReason = 'нет данных';
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--disable-blink-features=AutomationControlled'] });
  context = await browser.newContext({
    userAgent: USER_AGENT, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', viewport: { width: 1366, height: 900 },
  });
} catch (e) {
  lastReason = `браузер не запущен: ${e.message.split('\n')[0]}`;
}

for (let attempt = 1; context && attempt <= MAX_RETRY && !result; attempt++) {
  try {
    log(`попытка ${attempt}/${MAX_RETRY}`);
    const res = await fetchOnce(context);
    const v = validateOutages(res);
    if (v.ok) {
      const { html, ...parsed } = res;
      result = parsed;
      sharedHtml = html;
    }
    else lastReason = v.reason;
  } catch (e) {
    lastReason = e.message.split('\n')[0];
  }
  if (!result) {
    log(`неудача: ${lastReason}`);
    if (attempt < MAX_RETRY) await sleep(2000 * attempt + Math.random() * 500);
  }
}
const news = context ? await fetchAttention(context, sharedHtml) : null;
await browser?.close();

const existing = await readExisting();
const attention = news?.ok ? news.attention : undefined;

if (news && !news.ok) console.warn(`::warning::Объявление не обновлено, оставлено прежнее: ${redact(news.reason)}`);

if (!result) {
  const message = redact(lastReason);
  console.warn(`::warning::Не удалось получить список после ${MAX_RETRY} попыток: ${message}`);
  const failure = decideFailure(existing, message, attention);
  if (failure.write) {
    await writeOut(failure.state);
    log(failure.attentionChanged ? 'записаны статус ошибки и объявление' : 'записан статус ошибки');
  }
  process.exit(1);
}

const decision = decideSuccess(existing, { ...result, attention });
if (!decision.write) {
  log(`без изменений (записей: ${result.outages.length})`);
  process.exit(0);
}

await writeOut(decision.state);
const parts = [];
if (decision.changed) parts.push(`${result.outages.length} отключ.`);
if (decision.attentionChanged) parts.push('объявление');
log(parts.length ? `записано: ${parts.join(', ')}` : 'статус восстановлен');
