import { describe, it, expect } from 'vitest';
import { symbolFromSearch, symbolHint, SYMBOL_HINT_MAX } from '../symbol-hint.js';
import type { HookEvent } from '../../runtime/types.js';

const ev = (command?: string): HookEvent => ({
  agent: 'claude-code',
  event: 'PreToolUse',
  sessionId: 's',
  cwd: '/x',
  tool: { canonical: 'shell', rawName: 'Bash', input: {}, command },
  raw: {},
});

describe('symbolFromSearch — a grep/rg for one code identifier', () => {
  it.each([
    ['grep -rn assessRisk src', 'assessRisk'],
    ['grep -rn "CheckoutService" packages/backend/src', 'CheckoutService'],
    ["rg -n 'useCheckoutPayment' packages/frontend", 'useCheckoutPayment'],
    ['cd packages/backend && grep -rn "\\bresolveIndexedProject\\b" src', 'resolveIndexedProject'],
    ['grep -rn --include=*.ts PaymentService src | head', 'PaymentService'],
  ])('%j → %s', (cmd, sym) => {
    expect(symbolFromSearch(cmd)).toBe(sym);
  });

  it.each([
    'grep -rn "as unknown as" src',
    'grep -rn TODO src',
    'grep -c error log.txt',
    'grep -rnE "foo|barBaz" src',
    'ls src && cat package.json',
    'git log --oneline | grep fixRisk',
    'grep -rn snake_case_name src',
  ])('ignores %j', (cmd) => {
    expect(symbolFromSearch(cmd)).toBeNull();
  });
});

describe('symbolHint', () => {
  it('suggests ctk understand/callers for an indexed project', () => {
    const r = symbolHint(ev('grep -rn assessRisk src'), { indexed: true, shown: 0 });
    expect(r.kind).toBe('context');
    expect((r as { text: string }).text).toContain('ctk understand assessRisk');
    expect((r as { text: string }).text).toContain('ctk index callers assessRisk');
  });

  it('stays quiet without an index, for plain commands and past the per-session cap', () => {
    expect(symbolHint(ev('grep -rn assessRisk src'), { indexed: false, shown: 0 }).kind).toBe('noop');
    expect(symbolHint(ev('ls'), { indexed: true, shown: 0 }).kind).toBe('noop');
    expect(symbolHint(ev('grep -rn assessRisk src'), { indexed: true, shown: SYMBOL_HINT_MAX }).kind).toBe('noop');
  });
});

describe('preToolUseHandler — symbol hint through the TS runtime', () => {
  it('hints up to the cap, then goes quiet', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('fs');
    const { join } = await import('path');
    const { tmpdir } = await import('os');
    const { preToolUseHandler } = await import('../../handlers/pre-tool-use.js');
    const home = mkdtempSync(join(tmpdir(), 'ctk-sym-ts-'));
    const proj = mkdtempSync(join(tmpdir(), 'ctk-sym-ts-proj-'));
    const saved = process.env['CTK_HOME'];
    process.env['CTK_HOME'] = home;
    try {
      mkdirSync(join(proj, '.ctk'));
      writeFileSync(join(proj, '.ctk', 'init.marker'), '');
      const e = { ...ev('grep -rn assessRisk src'), cwd: proj, sessionId: 'ts-sess' };
      const kinds = [];
      for (let i = 0; i <= SYMBOL_HINT_MAX; i++) kinds.push((await preToolUseHandler(e)).kind);
      expect(kinds).toEqual(['context', 'context', 'context', 'noop']);
    } finally {
      if (saved === undefined) delete process.env['CTK_HOME'];
      else process.env['CTK_HOME'] = saved;
      rmSync(home, { recursive: true, force: true });
      rmSync(proj, { recursive: true, force: true });
    }
  });
});
