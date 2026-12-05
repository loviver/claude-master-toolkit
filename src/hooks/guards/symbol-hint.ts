import type { HookEvent, HookResult } from '../runtime/types.js';

/** Hints per session: enough to teach the habit, not enough to nag. */
export const SYMBOL_HINT_MAX = 3;

const SEARCHERS = new Set(['grep', 'rg']);
// A code identifier with a case hump (assessRisk, CheckoutService); not TODO, not snake_case.
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]{4,}$/;
const HUMP = /[a-z][A-Z]|^[A-Z][a-z]/;

/**
 * The identifier a shell command greps for, when the command is a plain
 * grep/rg of one code symbol (the case the AST index answers cheaper).
 * Only the head of each statement counts: `git log | grep x` is not code search.
 */
export function symbolFromSearch(command: string): string | null {
  for (const statement of command.split(/&&|;/)) {
    const words = statement.split('|')[0].trim().split(/\s+/);
    if (!SEARCHERS.has(words[0])) continue;
    const pattern = words.slice(1).find((w) => !w.startsWith('-'));
    if (!pattern) return null;
    const bare = pattern.replace(/^['"]|['"]$/g, '').replace(/\\b/g, '');
    return IDENTIFIER.test(bare) && HUMP.test(bare) ? bare : null;
  }
  return null;
}

export function symbolHint(event: HookEvent, ctx: { indexed: boolean; shown: number }): HookResult {
  const command = event.tool?.canonical === 'shell' ? event.tool.command : undefined;
  if (!command || !ctx.indexed || ctx.shown >= SYMBOL_HINT_MAX) return { kind: 'noop' };
  const symbol = symbolFromSearch(command);
  if (!symbol) return { kind: 'noop' };
  return {
    kind: 'context',
    text:
      `[ctk] For a code symbol the AST index is cheaper than grep+sed: ` +
      `\`ctk understand ${symbol}\` (signature, body, deps, callers in ~2 KB), ` +
      `\`ctk index callers ${symbol}\` (who uses it). Works from any subdirectory.`,
  };
}
