import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import type Database from 'better-sqlite3';
import { openDb } from '../db-raw.js';
import { resolveIndexedProject } from '../project-root.js';

let tmp: string;
let saved: string | undefined;
let db: Database.Database;

beforeEach(() => {
  saved = process.env['CTK_HOME'];
  tmp = mkdtempSync(join(tmpdir(), 'ctk-root-'));
  process.env['CTK_HOME'] = tmp;
  db = openDb();
  db.prepare(`INSERT INTO indexed_files (project_path, file, hash, indexed_at) VALUES ('/repo', 'src/a.ts', 'h', 0)`).run();
});
afterEach(() => {
  db.close();
  if (saved === undefined) delete process.env['CTK_HOME'];
  else process.env['CTK_HOME'] = saved;
  rmSync(tmp, { recursive: true, force: true });
});

describe('resolveIndexedProject', () => {
  it('returns the start dir when it is the indexed root', () => {
    expect(resolveIndexedProject(db, '/repo')).toBe('/repo');
  });

  it('walks up from a subdirectory to the nearest indexed ancestor', () => {
    expect(resolveIndexedProject(db, '/repo/packages/backend/src')).toBe('/repo');
  });

  it('returns null when no ancestor is indexed', () => {
    expect(resolveIndexedProject(db, '/elsewhere/pkg')).toBeNull();
  });

  it('does not match a sibling that merely shares a prefix', () => {
    expect(resolveIndexedProject(db, '/repo-other/src')).toBeNull();
  });
});
