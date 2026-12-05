import type Database from 'better-sqlite3';

// ── Telemetry retention ──
//
// The session sync mirrors every transcript into SQLite. Without a bound the
// DB grows forever (2.1 GB observed, 1.7 GB of it transcript copies). Full
// transcript text (turn_content) is only read by the event drawer, so it goes
// first; per-turn telemetry follows later. `sessions` totals are never touched,
// so cost history and the statusline survive.

const DAY_MS = 86_400_000;

export interface RetentionDays {
  /** Days to keep full transcript text (turn_content). */
  contentDays: number;
  /** Days to keep token_events, turn_tool_calls, turn_file_changes, turn_hooks. */
  otherDays: number;
}

export const DEFAULT_RETENTION: RetentionDays = { contentDays: 14, otherDays: 90 };

export interface PruneOpts extends RetentionDays {
  now?: number;
  dryRun?: boolean;
}

export interface PruneResult {
  turnContent: number;
  tokenEvents: number;
  turnToolCalls: number;
  turnFileChanges: number;
  turnHooks: number;
}

const n = (db: Database.Database, sql: string, ...params: number[]): number =>
  (db.prepare(sql).get(...params) as { n: number }).n;

export function pruneTelemetry(db: Database.Database, opts: PruneOpts): PruneResult {
  const now = opts.now ?? Date.now();
  const contentCutoff = now - opts.contentDays * DAY_MS;
  const otherCutoff = now - opts.otherDays * DAY_MS;

  const oldEvents = `SELECT id FROM token_events WHERE timestamp < ?`;
  const result: PruneResult = {
    turnContent: n(db, `SELECT count(*) AS n FROM turn_content WHERE event_id IN (${oldEvents})`, contentCutoff),
    turnToolCalls: n(db, `SELECT count(*) AS n FROM turn_tool_calls WHERE event_id IN (${oldEvents})`, otherCutoff),
    tokenEvents: n(db, `SELECT count(*) AS n FROM token_events WHERE timestamp < ?`, otherCutoff),
    turnFileChanges: n(db, `SELECT count(*) AS n FROM turn_file_changes WHERE timestamp < ?`, otherCutoff),
    turnHooks: n(db, `SELECT count(*) AS n FROM turn_hooks WHERE timestamp < ?`, otherCutoff),
  };
  if (opts.dryRun) return result;

  // Children first and explicitly: never rely on foreign_keys being ON for every opener.
  db.transaction(() => {
    db.prepare(`DELETE FROM turn_content WHERE event_id IN (${oldEvents})`).run(contentCutoff);
    db.prepare(`DELETE FROM turn_tool_calls WHERE event_id IN (${oldEvents})`).run(otherCutoff);
    db.prepare(`DELETE FROM token_events WHERE timestamp < ?`).run(otherCutoff);
    db.prepare(`DELETE FROM turn_file_changes WHERE timestamp < ?`).run(otherCutoff);
    db.prepare(`DELETE FROM turn_hooks WHERE timestamp < ?`).run(otherCutoff);
  })();
  return result;
}

const SETTING_KEYS: Record<keyof RetentionDays, string> = {
  contentDays: 'telemetry.contentDays',
  otherDays: 'telemetry.otherDays',
};

/** Retention from the `settings` table (`telemetry.contentDays|otherDays`), else defaults. */
export function resolveRetention(db: Database.Database): RetentionDays {
  const out = { ...DEFAULT_RETENTION };
  const get = db.prepare(`SELECT value FROM settings WHERE key = ?`);
  for (const k of Object.keys(SETTING_KEYS) as (keyof RetentionDays)[]) {
    const row = get.get(SETTING_KEYS[k]) as { value: string } | undefined;
    const v = Number(row?.value);
    if (Number.isInteger(v) && v > 0) out[k] = v;
  }
  return out;
}
