import type Database from 'better-sqlite3';
import { dirname, resolve } from 'path';
import { projectIndexed } from './queries.js';

/**
 * Nearest directory at or above `start` that holds an index. The index is keyed
 * by the absolute path `ctk index build` ran in (usually the repo root), so a
 * lookup from `packages/backend` must climb to it instead of answering empty.
 */
export function resolveIndexedProject(db: Database.Database, start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (projectIndexed(db, dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
