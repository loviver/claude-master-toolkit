import { describe, it, expect } from 'vitest';
import { globToRegExp, isScorableFile, scorableRanges } from './scope.js';
import { buildSignals } from './index.js';
import { scoreRisk } from './score.js';
import { DEFAULT_RISK_CONFIG } from './config.js';
import type { TouchedRange } from './diff.js';

const range = (file: string, added: number): TouchedRange => ({ file, start: 1, end: added, added, removed: 0 });

describe('globToRegExp', () => {
  it('`*` stays inside one segment, `**/` spans any depth', () => {
    expect(globToRegExp('src/*.ts').test('src/a.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/x/a.ts')).toBe(false);
    expect(globToRegExp('**/generated/**').test('packages/fe/src/generated/graphql.ts')).toBe(true);
    expect(globToRegExp('**/generated/**').test('generated/a.ts')).toBe(true);
    expect(globToRegExp('**/*.lock').test('Cargo.lock')).toBe(true);
  });

  it('escapes regex metacharacters', () => {
    expect(globToRegExp('src/metadata.ts').test('src/metadataXts')).toBe(false);
  });
});

describe('isScorableFile — only indexed source that is not excluded counts', () => {
  const exclude = DEFAULT_RISK_CONFIG.exclude;

  it('rejects docs, config, CI and lockfiles', () => {
    for (const f of ['README.md', 'packages/b/CLAUDE.md', 'tsconfig.json', '.github/workflows/ci.yml', 'pnpm-lock.yaml']) {
      expect(isScorableFile(f, exclude)).toBe(false);
    }
  });

  it('rejects generated source by default', () => {
    expect(isScorableFile('packages/frontend/src/generated/graphql.ts', exclude)).toBe(false);
  });

  it('accepts hand-written source', () => {
    expect(isScorableFile('src/shared/risk/index.ts', exclude)).toBe(true);
    expect(isScorableFile('scripts/check.mjs', exclude)).toBe(true);
  });

  it('honours project globs', () => {
    expect(isScorableFile('src/metadata.ts', [...exclude, 'src/metadata.ts'])).toBe(false);
  });
});

describe('docs/config-only change scores DIRECT', () => {
  it('a branch of 10 docs/config files with 600 added lines measures nothing', () => {
    const ranges = [
      range('CLAUDE.md', 50),
      range('packages/backend/CLAUDE.md', 50),
      range('packages/frontend/CLAUDE.md', 40),
      range('packages/cli/CLAUDE.md', 20),
      range('.github/workflows/ci.yml', 10),
      range('packages/backend/strict-allowlist.json', 20),
      range('packages/backend/tsconfig.strict.json', 10),
      range('packages/backend/package.json', 1),
      range('pnpm-lock.yaml', 300),
      range('DOCS/rules.md', 99),
    ];
    const signals = buildSignals([], scorableRanges(ranges, DEFAULT_RISK_CONFIG.exclude), 0);
    expect(signals.spread).toBe(0);
    expect(signals.churn).toBe(0);
    expect(scoreRisk(signals, DEFAULT_RISK_CONFIG).tier).toBe('DIRECT');
  });

  it('code ranges keep counting', () => {
    const ranges = [range('src/a.ts', 120), range('README.md', 500)];
    const s = buildSignals([], scorableRanges(ranges, DEFAULT_RISK_CONFIG.exclude), 0);
    expect(s.spread).toBe(1);
    expect(s.churn).toBe(120);
  });
});
