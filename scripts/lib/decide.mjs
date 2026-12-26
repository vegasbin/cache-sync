import { SCHEMA_VERSION, comparable, failureStatus, normalizeAttention, okStatus, sameAttention, sameFailure } from './outages.mjs';

export function decideSuccess(existing, result, now = new Date().toISOString()) {
  const recovered = existing?.lastUpdateStatus?.ok === false;
  const hasMeta = existing?.meta?.schemaVersion === SCHEMA_VERSION;
  const changed = !Array.isArray(existing?.outages) || comparable(existing.outages) !== comparable(result.outages);

  const known = result.attention !== undefined;
  const attention = known ? normalizeAttention(result.attention) : normalizeAttention(existing?.attention);
  const attentionChanged = !sameAttention(existing?.attention, attention);
  const hasField = Boolean(existing) && 'attention' in existing;

  if (!changed && !attentionChanged && !recovered && hasMeta && hasField) {
    return { write: false, changed, attentionChanged, recovered };
  }

  return {
    write: true,
    changed,
    attentionChanged,
    recovered,
    state: {
      lastUpdated: changed || attentionChanged ? now : existing.lastUpdated,
      outages: changed ? result.outages : existing.outages,
      attention,
      lastUpdateStatus: okStatus(now),
      meta: { schemaVersion: SCHEMA_VERSION },
    },
  };
}

export function decideFailure(existing, message, attention, now = new Date().toISOString()) {
  if (!existing) return { write: false };
  const status = failureStatus(message, now);
  const next = attention === undefined ? undefined : normalizeAttention(attention);
  const attentionChanged = next !== undefined && !sameAttention(existing.attention, next);
  if (!attentionChanged && sameFailure(existing.lastUpdateStatus, status)) {
    return { write: false, attentionChanged };
  }
  const updated = attentionChanged ? { attention: next, lastUpdated: now } : {};
  return { write: true, attentionChanged, state: { ...existing, ...updated, lastUpdateStatus: status } };
}
