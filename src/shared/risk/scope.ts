// ── Which diff ranges count toward the score ──
//
// Spread and churn are proxies for code risk. Docs, config, CI and lockfiles
// carry no symbols and must not inflate them: a branch of CLAUDE.md edits is
// not a DELEGATE-tier change.

import type { TouchedRange } from './diff.js';

/** Extensions the AST index covers (ts-indexer + tree-sitter-indexer). */
export const INDEXED_FILE = /\.(tsx?|jsx?|mjs|cjs|py|go|rs)$/;

// Minimal glob to RegExp: a `**` + slash pair spans any depth, `*` stays in one segment, `?` is one char.
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

export function isScorableFile(file: string, exclude: readonly string[]): boolean {
  if (!INDEXED_FILE.test(file)) return false;
  return !exclude.some((g) => globToRegExp(g).test(file));
}

export function scorableRanges(ranges: TouchedRange[], exclude: readonly string[]): TouchedRange[] {
  return ranges.filter((r) => isScorableFile(r.file, exclude));
}
