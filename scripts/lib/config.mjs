export function parseConfig(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('SOURCE_CONFIG не задан');
  }

  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('SOURCE_CONFIG содержит некорректный JSON');
  }

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('SOURCE_CONFIG должен быть JSON-объектом');
  }
  if (typeof config.baseUrl !== 'string' || !config.baseUrl.trim()) {
    throw new Error('Некорректный baseUrl');
  }

  let base;
  try {
    base = new URL(config.baseUrl);
  } catch {
    throw new Error('Некорректный baseUrl');
  }
  if (!['https:', 'http:'].includes(base.protocol)) {
    throw new Error('Недопустимый протокол в baseUrl');
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new Error('baseUrl не должен содержать логин, пароль, query или hash');
  }

  if (!config.routes || typeof config.routes !== 'object' || Array.isArray(config.routes)) {
    throw new Error('Не заданы routes');
  }

  function resolveRoute(name) {
    const value = config.routes[name];
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`Не задан маршрут: routes.${name}`);
    }
    let url;
    try {
      url = new URL(value.trim(), base);
    } catch {
      throw new Error(`Некорректный маршрут: routes.${name}`);
    }
    if (url.origin !== base.origin || url.username || url.password) {
      throw new Error(`Маршрут routes.${name} должен вести на тот же домен`);
    }
    if (url.search || url.hash) {
      throw new Error(`Маршрут routes.${name} не должен содержать query или hash`);
    }
    return url.toString();
  }

  return Object.freeze({
    baseUrl: base.origin,
    scheduleUrl: resolveRoute('schedule'),
    attentionUrl: resolveRoute('attention'),
  });
}

export function loadConfig(env = process.env) {
  return parseConfig(env.SOURCE_CONFIG);
}
