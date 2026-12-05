import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { tmpdir } from 'os';
import { join } from 'path';
import { mkdtempSync, rmSync } from 'fs';
import { migrate } from '../migrate';
import { openSqlite } from '../open';
import { pruneTelemetry, resolveRetention, DEFAULT_RETENTION } from '../retention';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

let dir: string;
let db: Database.Database;

function seedEvent(ageDays: number): number {
  const ts = NOW - ageDays * DAY;
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO token_events (session_id, timestamp, model) VALUES ('s1', ?, 'm')`)
    .run(ts);
  const id = Number(lastInsertRowid);
  db.prepare(`INSERT INTO turn_content (event_id, role, content, content_hash, byte_size) VALUES (?, 'assistant', 'x', 'h', 1)`).run(id);
  db.prepare(`INSERT INTO turn_tool_calls (event_id, tool_use_id, tool_name) VALUES (?, 't', 'Bash')`).run(id);
  db.prepare(`INSERT INTO turn_file_changes (session_id, event_id, message_id, file_path, timestamp) VALUES ('s1', ?, 'm', 'a.ts', ?)`).run(id, ts);
  db.prepare(`INSERT INTO turn_hooks (session_id, event_id, hook_name, hook_event, timestamp) VALUES ('s1', ?, 'h', 'Stop', ?)`).run(id, ts);
  return id;
}

const count = (table: string): number => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ctk-retention-'));
  process.env.CTK_DB_PATH = join(dir, 'ctk.sqlite');
  migrate();
  db = openSqlite(process.env.CTK_DB_PATH);
  db.prepare(
    `INSERT INTO sessions (id, project_path, started_at, last_active_at, jsonl_file, total_cost_usd) VALUES ('s1', '/p', 0, 0, 'f', 12.5)`,
  ).run();
  seedEvent(2); // fresh: keeps everything
  seedEvent(30); // content expired, rest kept
  seedEvent(120); // everything expired
});

afterEach(() => {
  db.close();
  delete process.env.CTK_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe('pruneTelemetry', () => {
  it('drops full transcript text after contentDays and the rest after otherDays', () => {
    const r = pruneTelemetry(db, { ...DEFAULT_RETENTION, now: NOW });
    expect(r).toMatchObject({ turnContent: 2, tokenEvents: 1, turnToolCalls: 1, turnFileChanges: 1, turnHooks: 1 });
    expect(count('turn_content')).toBe(1);
    expect(count('token_events')).toBe(2);
    expect(count('turn_tool_calls')).toBe(2);
    expect(count('turn_file_changes')).toBe(2);
    expect(count('turn_hooks')).toBe(2);
  });

  it('never touches session totals (cost history, statusline)', () => {
    pruneTelemetry(db, { ...DEFAULT_RETENTION, now: NOW });
    const s = db.prepare(`SELECT total_cost_usd AS c FROM sessions WHERE id='s1'`).get() as { c: number };
    expect(s.c).toBe(12.5);
  });

  it('dry run counts without deleting', () => {
    const r = pruneTelemetry(db, { ...DEFAULT_RETENTION, now: NOW, dryRun: true });
    expect(r.turnContent).toBe(2);
    expect(count('turn_content')).toBe(3);
    expect(count('token_events')).toBe(3);
  });

  it('is idempotent', () => {
    pruneTelemetry(db, { ...DEFAULT_RETENTION, now: NOW });
    const again = pruneTelemetry(db, { ...DEFAULT_RETENTION, now: NOW });
    expect(again).toMatchObject({ turnContent: 0, tokenEvents: 0, turnToolCalls: 0, turnFileChanges: 0, turnHooks: 0 });
  });
});

describe('resolveRetention', () => {
  it('defaults to 14 / 90 days', () => {
    expect(resolveRetention(db)).toEqual({ contentDays: 14, otherDays: 90 });
  });

  it('reads positive integer overrides from settings, ignores garbage', () => {
    const set = db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, 0)`);
    set.run('telemetry.contentDays', '7');
    set.run('telemetry.otherDays', 'nope');
    expect(resolveRetention(db)).toEqual({ contentDays: 7, otherDays: 90 });
  });
});
