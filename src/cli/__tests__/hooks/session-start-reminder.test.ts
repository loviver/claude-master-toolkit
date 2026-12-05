import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, chmodSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const HOOK = resolve(__dirname, '../../../../claude-dist/hooks/session-start.sh');

let tmpHome: string;
let tmpProject: string;
let tmpBin: string;
let argsLog: string;

const TRACE = JSON.stringify({
  ok: true,
  data: { count: 2, memories: [{ title: 'Fixed tenant leak in raw aggregate' }, { title: 'Chose SSE over subscriptions' }] },
});

function run(): string {
  const r = spawnSync('bash', [HOOK], {
    input: JSON.stringify({ cwd: tmpProject }),
    env: {
      ...process.env,
      HOME: tmpHome,
      CTK_HOME: join(tmpHome, '.ctk'),
      CLAUDE_PROJECT_DIR: tmpProject,
      PATH: `${tmpBin}:${process.env.PATH}`,
      CTK_HOOK_REINDEX: '0',
      CTK_ARGS_LOG: argsLog,
    },
    encoding: 'utf8',
  });
  return r.stdout + r.stderr;
}

beforeEach(() => {
  tmpHome = mkdtempSync(join(tmpdir(), 'ctk-rem-home-'));
  tmpProject = mkdtempSync(join(tmpdir(), 'ctk-rem-proj-'));
  tmpBin = mkdtempSync(join(tmpdir(), 'ctk-rem-bin-'));
  argsLog = join(tmpHome, 'args.log');
  const stub = join(tmpBin, 'ctk');
  writeFileSync(stub, `#!/usr/bin/env bash\necho "$@" >> "$CTK_ARGS_LOG"\necho '${TRACE}'\n`);
  chmodSync(stub, 0o755);
});

afterEach(() => {
  for (const d of [tmpHome, tmpProject, tmpBin]) rmSync(d, { recursive: true, force: true });
});

describe('session-start reminder', () => {
  it('points an indexed project at the ctk CLI commands usable from Bash', () => {
    mkdirSync(join(tmpProject, '.ctk'));
    writeFileSync(join(tmpProject, '.ctk', 'init.marker'), 'ok');
    const out = run();
    expect(out).toContain('ctk understand <Symbol>');
    expect(out).toContain('ctk index callers <Symbol>');
  });

  it('does not advertise the code index where none was built', () => {
    expect(run()).not.toContain('ctk understand');
  });

  it('lists recent memory titles of this project, one per line, not raw JSON', () => {
    const out = run();
    expect(out).toContain('  - Fixed tenant leak in raw aggregate');
    expect(out).toContain('  - Chose SSE over subscriptions');
    expect(out).not.toContain('"ok":true');
    expect(readFileSync(argsLog, 'utf8')).toContain(`--project-path ${tmpProject}`);
  });
});
