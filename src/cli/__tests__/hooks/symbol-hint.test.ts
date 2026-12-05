import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const HOOK = resolve(__dirname, '../../../../claude-dist/hooks/pre-tool-use.sh');

let tmpProject: string;
let ctkHome: string;

function run(command: string, env: Record<string, string> = {}) {
  return spawnSync('bash', [HOOK], {
    input: JSON.stringify({ session_id: 'sess-1', tool_name: 'Bash', tool_input: { command } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmpProject, CTK_HOME: ctkHome, CTK_HOOKS: '', ...env },
    encoding: 'utf8',
  });
}

const context = (stdout: string): string =>
  stdout.trim() ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '';

beforeEach(() => {
  tmpProject = mkdtempSync(join(tmpdir(), 'ctk-sym-proj-'));
  ctkHome = mkdtempSync(join(tmpdir(), 'ctk-sym-home-'));
  mkdirSync(join(tmpProject, '.ctk'));
  writeFileSync(join(tmpProject, '.ctk', 'init.marker'), '');
});

afterEach(() => {
  rmSync(tmpProject, { recursive: true, force: true });
  rmSync(ctkHome, { recursive: true, force: true });
});

describe('pre-tool-use: symbol grep hint (bash runtime)', () => {
  it('hints ctk understand for a grep of a code identifier', () => {
    const r = run('grep -rn "CheckoutService" packages/backend/src');
    expect(r.status).toBe(0);
    expect(context(r.stdout)).toContain('ctk understand CheckoutService');
  });

  it('is silent for text searches', () => {
    const r = run('grep -rn "as unknown as" src');
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('');
  });

  it('is silent in a project without a ctk index marker', () => {
    rmSync(join(tmpProject, '.ctk'), { recursive: true, force: true });
    expect(run('grep -rn assessRisk src').stdout.trim()).toBe('');
  });

  it('stops after 3 hints per session', () => {
    for (let i = 0; i < 3; i++) expect(context(run('grep -rn assessRisk src').stdout)).not.toBe('');
    expect(run('grep -rn assessRisk src').stdout.trim()).toBe('');
  });

  it('can be turned off', () => {
    expect(run('grep -rn assessRisk src', { CTK_HOOK_SYMBOL_HINT: '0' }).stdout.trim()).toBe('');
  });

  it('still blocks attributed commits', () => {
    const r = run('git commit -m "x" -m "Co-Authored-By: bot"');
    expect(r.status).toBe(2);
  });
});

describe('bash-guard with a stale install (no symbol-hint.sh next to it)', () => {
  it('allows the command silently', () => {
    const { copyFileSync } = require('fs') as typeof import('fs');
    const dir = mkdtempSync(join(tmpdir(), 'ctk-stale-guard-'));
    try {
      copyFileSync(resolve(__dirname, '../../../../claude-dist/hooks/guards/bash-guard.sh'), join(dir, 'bash-guard.sh'));
      const r = spawnSync('bash', [join(dir, 'bash-guard.sh')], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'grep -rn assessRisk src' } }),
        encoding: 'utf8',
      });
      expect(r.status).toBe(0);
      expect(r.stdout.trim()).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
