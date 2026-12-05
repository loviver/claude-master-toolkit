import { existsSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import type { HookHandler } from '../runtime/types.js';
import { getAdapter } from '../../shared/agents/index.js';
import { lastTurnTokens } from '../lib/transcript.js';
import { contextLimit, eventModel } from '../lib/context.js';
import { contextPct } from '../guards/context-budget-guard.js';
import { purgeStale } from '../lib/state.js';
import { ctkAvailable, ctkOut } from '../lib/proc.js';
import { reindex } from '../lib/reindex.js';

/** Newest transcript of THIS project that is not the session now starting. */
function previousSession(agent: string, cwd: string, currentId: string): string | undefined {
  if (agent !== 'claude-code') return undefined; // other agents lay transcripts out differently
  const dir = join(getAdapter('claude-code').transcriptsRoot(homedir()), cwd.replace(/\//g, '-'));
  if (!existsSync(dir)) return undefined;
  let best: { p: string; m: number } | undefined;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl') || f === `${currentId}.jsonl`) continue;
    const p = join(dir, f);
    const m = statSync(p).mtimeMs;
    if (!best || m > best.m) best = { p, m };
  }
  return best?.p;
}

export const sessionStartHandler: HookHandler = (e) => {
  try {
    purgeStale(7);
  } catch {
    /* best effort */
  }
  // Heal a wiped (schema bump) or outdated index before the agent queries it. Incremental
  // and detached: unchanged files are skipped by hash, so an up-to-date index costs ~nothing.
  if (process.env['CTK_HOOK_REINDEX'] !== '0' && existsSync(join(e.cwd, '.ctk', 'init.marker'))) {
    reindex(e.cwd);
  }
  const out: string[] = [];

  const prev = previousSession(e.agent, e.cwd, e.sessionId);
  const tokens = lastTurnTokens(prev);
  if (tokens > 0) {
    const model = eventModel(e);
    const limit = contextLimit(model);
    const pct = contextPct(tokens, limit);
    if (pct >= 60) {
      const cost = ctkOut(['cost', '--quiet'], e.cwd);
      const rec =
        pct >= 85
          ? '/clear (new task) — this session is near saturation'
          : pct >= 70
            ? '/compact (continuing same work) or /clear (new task)'
            : 'monitor usage; /compact if approaching 70%';
      out.push(
        [
          '',
          '⚠  Context Guardian — prior session in this project',
          `   Accumulated tokens: ${tokens.toLocaleString('en-US')} (${pct}% of ${limit} window)`,
          ...(cost ? [`   Est. realized cost: $${cost} (${model})`] : []),
          `   Recommendation: ${rec}`,
          '   Note: Claude cache TTL (5 min) is NOT context expiry — tokens persist.',
          '',
        ].join('\n'),
      );
    }
  }

  if (ctkAvailable()) {
    // Only advertise the code index where one exists; via Bash it needs no tool loading.
    if (existsSync(join(e.cwd, '.ctk', 'init.marker'))) {
      out.push(
        'ctk code index ready (Bash, any subdir): `ctk understand <Symbol>` = signature+body+deps+callers in ~2 KB; ' +
          '`ctk index callers <Symbol>`; `ctk index map --focus <path>`. Cheaper than grep+sed+cat for code symbols.',
      );
    }
    out.push('Pandorica memory: mem_recall before re-investigating; mem_save after decisions, bugfixes, non-obvious findings.');
    const titles = recentMemoryTitles(ctkOut(['--json', 'mem', 'trace', '--limit', '3', '--project-path', e.cwd]));
    if (titles.length) out.push(['Recent memories (this project):', ...titles.map((t) => `  - ${t}`)].join('\n'));
  }

  return out.length ? { kind: 'context', text: out.join('\n') } : { kind: 'noop' };
};

/** Titles out of `ctk --json mem trace`; anything unparsable yields none. */
export function recentMemoryTitles(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { data?: { memories?: Array<{ title?: unknown }> } };
    return (parsed.data?.memories ?? []).map((m) => m.title).filter((t): t is string => typeof t === 'string');
  } catch {
    return [];
  }
}
