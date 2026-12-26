export const SCHEMA_VERSION = '1.0.0';
export const TZ = 'Europe/Kyiv';

const NAMED = { nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };

const decodeEntities = (s) =>
  String(s)
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeChar(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeChar(Number(d), m))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    .replace(/&amp;/g, '&');

function safeChar(code, fallback) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

const decode = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

function kyivOffsetMinutes(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  let off = 0;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(guess - off * 60000)).map((x) => [x.type, x.value]));
    off = (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - (guess - off * 60000)) / 60000;
  }
  return off;
}

export function toIso(dateStr, timeStr) {
  const d = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(dateStr ?? '').trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr ?? '').trim());
  if (!d || !t) return null;
  const [dd, mo, y, hh, mi] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  const check = new Date(Date.UTC(y, mo - 1, dd));
  const validDate = check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === dd;
  if (!validDate || hh > 23 || mi > 59) return null;
  const off = kyivOffsetMinutes(y, mo, dd, hh, mi);
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${y}-${p2(mo)}-${p2(dd)}T${p2(hh)}:${p2(mi)}:00${sign}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

function makeId(address, startIso) {
  let h = 5381;
  const s = `${address.toLowerCase()}|${startIso ?? ''}`;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const isPlannedColor = (c) => /^#?60b6d9$/i.test(String(c ?? '').trim());

export function parseRepairsHtml(html) {
  const found = /class="shutdown-crush-list"/.test(html) && /repairs-table/.test(html);
  if (!found) return { found: false, outages: [], skipped: 0 };
  const outages = [];
  let skipped = 0;
  const itemRe = /<li\b[^>]*class="[^"]*\bshutdown-crush-item\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = itemRe.exec(html))) {
    const body = m[1];
    const num = Number(decode((/<p[^>]*>([\s\S]*?)<\/p>/.exec(body) || [])[1] ?? ''));
    const placeRaw = decode((/<p\b[^>]*class="[^"]*\bplace\b[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(body) || [])[1] ?? '');
    const progress = /shutdown-crush-value">\s*(\d+)\s*%/.exec(body);
    const times = [...body.matchAll(/<p\b([^>]*class="[^"]*\bshutdown-time\b[^"]*"[^>]*)>([\s\S]*?)<\/p>/g)].map((t) => {
      const spans = [...t[2].matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map((s) => decode(s[1]));
      const color = (/color:\s*([^;"]+)/.exec(t[1]) || [])[1]?.trim() ?? null;
      return { iso: toIso(spans[0], spans[1]), raw: spans.join(' ').trim(), color };
    });
    if (!placeRaw) {
      skipped++;
      continue;
    }
    const partial = /,\s*частково\s*$/i.test(placeRaw);
    const address = placeRaw.replace(/,\s*частково\s*$/i, '').trim();
    const start = times[0] ?? null;
    const restore = times[1] ?? null;
    outages.push({
      id: makeId(address, start?.iso),
      number: Number.isFinite(num) ? num : null,
      address,
      partial,
      progressPercent: progress ? Number(progress[1]) : null,
      start: start?.iso ?? null,
      restore: restore?.iso ?? null,
      restoreKind: restore?.iso ? (isPlannedColor(restore.color) ? 'planned' : 'actual') : null,
      restoreColor: restore?.color ?? null,
      rawStart: start?.raw ?? null,
      rawRestore: restore?.raw ?? null,
    });
  }
  return { found: true, outages, skipped };
}

export function validateOutages(res) {
  if (!res?.found) return { ok: false, reason: 'список отключений не найден на странице' };
  if (res.skipped > 0) return { ok: false, reason: `${res.skipped} запис(ей) без адреса пропущено` };
  const broken = res.outages.filter((o) => !o.start);
  if (broken.length) return { ok: false, reason: `${broken.length} запис(ей) без разобранного времени начала` };
  return { ok: true, count: res.outages.length };
}

export function comparable(outages) {
  return JSON.stringify(
    (outages ?? [])
      .map(({ number, ...rest }) => rest)
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
}

export function okStatus(at = new Date().toISOString()) {
  return { status: 'parsed', ok: true, code: 200, message: null, at };
}
export function failureStatus(message, at = new Date().toISOString()) {
  const text = String(message ?? 'нет данных').split('\n')[0].trim().slice(0, 200) || 'нет данных';
  return { status: 'failed', ok: false, code: null, message: text, at };
}
export function sameFailure(existing, next) {
  return Boolean(existing) && existing.ok === false && existing.message === next.message;
}

const norm = (v) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function parseNewsList(html) {
  let section = html;
  const lists = [...html.matchAll(/<ul\b[^>]*\bnews-by-category-list\b[^>]*>/g)];
  if (lists.length) {
    const main = lists.find((l) => /data-category="0"/.test(l[0])) ?? lists[0];
    const from = main.index + main[0].length;
    const end = html.indexOf('</ul>', from);
    section = html.slice(from, end === -1 ? undefined : end);
  }
  const items = [];
  const itemRe = /<li\b[^>]*class="[^"]*\bnew-item\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = itemRe.exec(section))) {
    const body = m[1];
    const title = decode((/<p\b[^>]*class="[^"]*\bnew-content-header\b[^"]*"[^>]*>([\s\S]*?)<\/p>/.exec(body) || [])[1] ?? '');
    const date = decode((/<div\b[^>]*class="[^"]*\bnew-date\b[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(body) || [])[1] ?? '');
    const href = (/<a\b[^>]*class="[^"]*\bnew-link\b[^"]*"[^>]*href="([^"]+)"/.exec(body) || /<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*\bnew-link\b/.exec(body) || [])[1] ?? null;
    if (!title || !href) continue;
    items.push({ title, date, iso: toIso(date, '00:00'), href: decodeEntities(href) });
  }
  return { found: items.length > 0, items };
}

const ANNOUNCEMENT_RE = /відключення|аварійне/i;
const MONTHS = {
  січня: 1, лютого: 2, березня: 3, квітня: 4, травня: 5, червня: 6,
  липня: 7, серпня: 8, вересня: 9, жовтня: 10, листопада: 11, грудня: 12,
};
const TITLE_DATE_RE = new RegExp(`(\\d{1,2})(?:\\s*[–—-]\\s*(\\d{1,2}))?\\s+(${Object.keys(MONTHS).join('|')})(?:\\s+(\\d{4}))?`, 'gi');
const DAY_MS = 86_400_000;

function localDate(dateStr) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(dateStr ?? '').trim());
  return m ? { d: Number(m[1]), mo: Number(m[2]), y: Number(m[3]) } : null;
}

function startOfDayIso(y, mo, d) {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return toIso(`${t.getUTCDate()}.${t.getUTCMonth() + 1}.${t.getUTCFullYear()}`, '00:00');
}

export function titleLastDate(title, published) {
  const pub = localDate(published);
  const pubMs = pub ? Date.UTC(pub.y, pub.mo - 1, pub.d) : null;
  let best = null;
  for (const m of String(title ?? '').matchAll(TITLE_DATE_RE)) {
    const day = Math.max(Number(m[1]), Number(m[2] ?? 0));
    const mo = MONTHS[m[3].toLowerCase()];
    let y = m[4] ? Number(m[4]) : (pub?.y ?? new Date().getUTCFullYear());
    if (!m[4] && pubMs !== null && Date.UTC(y, mo - 1, day) < pubMs - 60 * DAY_MS) y += 1;
    const check = new Date(Date.UTC(y, mo - 1, day));
    if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== day) continue;
    const t = check.getTime();
    if (!best || t > best.t) best = { t, y, mo, d: day };
  }
  return best;
}

export function announcementExpiry(item, fallbackDays = 2) {
  const last = titleLastDate(item.title, item.date);
  if (last) return Date.parse(startOfDayIso(last.y, last.mo, last.d + 1));
  const pub = localDate(item.date);
  if (!pub) return null;
  return Date.parse(startOfDayIso(pub.y, pub.mo, pub.d + Math.max(1, fallbackDays)));
}

export function pickAnnouncement(items, now = new Date(), fallbackDays = 2) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  let best = null;
  let bestTime = -Infinity;
  for (const it of items ?? []) {
    if (!ANNOUNCEMENT_RE.test(it.title)) continue;
    const expiry = announcementExpiry(it, fallbackDays);
    if (expiry !== null && !Number.isNaN(expiry) && nowMs >= expiry) continue;
    const t = it.iso ? Date.parse(it.iso) : -Infinity;
    if (!best || t > bestTime) {
      best = it;
      bestTime = t;
    }
  }
  return best;
}

function balancedDiv(html, openIdx) {
  const openEnd = html.indexOf('>', openIdx);
  if (openEnd === -1) return null;
  const re = /<(\/?)div\b[^>]*>/g;
  re.lastIndex = openEnd + 1;
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(openEnd + 1, m.index);
  }
  return null;
}

export function articleText(inner) {
  return decodeEntities(
    String(inner)
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const PHONE_LINE = /^[\d\s+()\-.,;:/]+$/;
const INFO_CENTER = /цілодобов\S*\s+(інформаційн\S*\s+центр|кол-центр|call-центр)/i;
const THANKS_TAIL = /\s*Дякуємо за розуміння[^\n]*$/i;

export function stripBoilerplate(text) {
  const out = [];
  let skipping = false;
  for (const raw of String(text).split('\n')) {
    if (INFO_CENTER.test(raw)) {
      skipping = true;
      continue;
    }
    if (skipping && PHONE_LINE.test(raw.trim())) continue;
    skipping = false;
    const line = raw.replace(THANKS_TAIL, '').trim();
    if (line) out.push(line);
  }
  return out.join('\n');
}

export function parseArticleHtml(html) {
  const open = /<div\b[^>]*\bid="news_content"[^>]*>/.exec(html);
  const inner = open ? balancedDiv(html, open.index) : null;
  const body = inner ? stripBoilerplate(articleText(inner)) : '';
  if (!body) return { found: false, title: null, text: '', since: null };
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(html);
  const title = h1 ? decode(h1[1]) : null;
  const first = body.split('\n')[0];
  const text = title && norm(first) !== norm(title) ? `${title}\n${body}` : body;
  const pub = /property="article:published_time"\s+content="(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(html);
  let since = null;
  if (pub) since = toIso(`${pub[3]}.${pub[2]}.${pub[1]}`, `${pub[4]}:${pub[5]}`);
  if (!since) {
    const d = /class="[^"]*\bnews-content-info-date\b[^"]*"[^>]*>\s*([\d.]+)\s*</.exec(html);
    if (d) since = toIso(d[1], '00:00');
  }
  return { found: true, title, text, since };
}

export function normalizeAttention(att) {
  const text = typeof att?.text === 'string' ? att.text.trim() : '';
  if (!text) return null;
  return { text, since: typeof att.since === 'string' ? att.since : null };
}

export function sameAttention(a, b) {
  const x = normalizeAttention(a);
  const y = normalizeAttention(b);
  if (!x || !y) return x === y;
  return x.text === y.text && x.since === y.since;
}
