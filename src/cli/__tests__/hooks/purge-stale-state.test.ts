import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, utimesSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';

const LIB = resolve(__dirname, '../../../../claude-dist/hooks/lib.sh');

let ctkHome: string;

function age(path: string, days: number) {
  const t = (Date.now() - days * 86_400_000) / 1000;
  utimesSync(path, t, t);
}

function purge() {
  return spawnSync('bash', ['-c', `source "${LIB}"; ctk_lib_purge_stale_state 7`], {
    env: { ...process.env, CTK_HOME: ctkHome },
    encoding: 'utf8',
  });
}

beforeEach(() => {
  ctkHome = mkdtempSync(join(tmpdir(), 'ctk-purge-'));
});

afterEach(() => {
  rmSync(ctkHome, { recursive: true, force: true });
});

describe('ctk_lib_purge_stale_state', () => {
  it('removes .warned and .nagged markers older than the window', () => {
    for (const f of ['old.warned', 'old.nagged']) {
      writeFileSync(join(ctkHome, f), '');
      age(join(ctkHome, f), 10);
    }
    expect(purge().status).toBe(0);
    expect(existsSync(join(ctkHome, 'old.warned'))).toBe(false);
    expect(existsSync(join(ctkHome, 'old.nagged'))).toBe(false);
  });

  it('keeps markers inside the window', () => {
    writeFileSync(join(ctkHome, 'new.nagged'), '');
    age(join(ctkHome, 'new.nagged'), 2);
    purge();
    expect(existsSync(join(ctkHome, 'new.nagged'))).toBe(true);
  });

  it('removes stale per-session counter dirs but not ctk data', () => {
    const sid = '0027bed1-d60d-435f-8b46-ce5ef9b1cd35';
    mkdirSync(join(ctkHome, sid));
    writeFileSync(join(ctkHome, sid, 'edits'), '3');
    age(join(ctkHome, sid, 'edits'), 10);
    age(join(ctkHome, sid), 10);
    for (const d of ['briefs', 'captures', 'team']) {
      mkdirSync(join(ctkHome, d));
      age(join(ctkHome, d), 30);
    }
    writeFileSync(join(ctkHome, 'ctk.sqlite'), '');
    age(join(ctkHome, 'ctk.sqlite'), 30);

    purge();
    expect(existsSync(join(ctkHome, sid))).toBe(false);
    for (const keep of ['briefs', 'captures', 'team', 'ctk.sqlite']) {
      expect(existsSync(join(ctkHome, keep))).toBe(true);
    }
  });
});
