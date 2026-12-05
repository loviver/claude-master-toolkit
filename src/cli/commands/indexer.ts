import { resolve, relative } from 'path';
import { existsSync, readFileSync } from 'fs';
import { createHash } from 'crypto';
import { output, outputError } from '../../shared/output.js';
import type { IndexedSymbol } from '../../shared/indexer/ts-indexer.js';
import { openTsWorkspace } from '../../shared/indexer/ts-workspace.js';
import { walkDir } from '../../shared/indexer/source-walk.js';
import { IndexErrors } from '../../shared/indexer/index-errors.js';
import type { FileImport } from '../../shared/indexer/types.js';
import { TreeSitterIndexer } from '../../shared/indexer/tree-sitter-indexer.js';
import { assertIndexWritable, openDb } from '../../shared/indexer/db-raw.js';
import { findSymbol, getDeps, getCallers } from '../../shared/indexer/queries.js';
import { qualifyId, parseQualifiedId } from '../../shared/indexer/ids.js';
import { repoMap } from '../../shared/indexer/repo-map.js';
import { resolveIndexedProject } from '../../shared/indexer/project-root.js';

function hashFile(path: string): string {
  return createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 16);
}

export async function indexBuildCommand(
  opts: { path?: string; force?: boolean },
): Promise<void> {
  const projectPath = resolve(opts.path ?? process.cwd());
  if (!existsSync(projectPath)) {
    outputError(`index build: path does not exist: ${projectPath}`);
  }

  const start = Date.now();
  // Discovers every tsconfig (monorepo packages, references) — never assume one at the root.
  const ts = openTsWorkspace(projectPath);
  const treeSitter = new TreeSitterIndexer();
  const nonTsFiles = walkDir(projectPath, (f) => treeSitter.canHandle(f));
  const files: string[] = [...ts.files, ...nonTsFiles];

  const extract = (absFile: string): IndexedSymbol[] => {
    if (treeSitter.canHandle(absFile)) {
      const content = readFileSync(absFile, 'utf-8');
      return treeSitter.extractFromFile(projectPath, absFile, content);
    }
    return ts.extract(absFile);
  };
  const extractImports = (absFile: string): FileImport[] =>
    treeSitter.canHandle(absFile) ? [] : ts.imports(absFile);

  const db = openDb();
  assertIndexWritable(db);

  if (opts.force) {
    db.prepare('DELETE FROM symbols WHERE project_path = ?').run(projectPath);
    db.prepare('DELETE FROM indexed_files WHERE project_path = ?').run(projectPath);
  }

  const selectHash = db.prepare(
    'SELECT hash FROM indexed_files WHERE project_path = ? AND file = ?',
  );
  const deleteFileSymbols = db.prepare(
    'DELETE FROM symbols WHERE project_path = ? AND file = ?',
  );
  const upsertFile = db.prepare(`
    INSERT INTO indexed_files (project_path, file, hash, indexed_at, imports)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(project_path, file) DO UPDATE SET hash = excluded.hash, indexed_at = excluded.indexed_at, imports = excluded.imports
  `);
  const deleteFileEntry = db.prepare(
    'DELETE FROM indexed_files WHERE project_path = ? AND file = ?',
  );
  const insertSymbol = db.prepare(`
    INSERT OR IGNORE INTO symbols
      (project_path, file, symbol, kind, signature, summary, start_line, end_line,
       exported, deps, callers, refs, dep_sites, heritage, tokens_estimate, content_hash, updated_at)
    VALUES
      (@projectPath, @file, @symbol, @kind, @signature, NULL, @startLine, @endLine,
       @exported, @deps, NULL, @refs, @depSites, @heritage, @tokensEstimate, @contentHash, @updatedAt)
  `);

  let reindexed = 0;
  let skipped = 0;
  const errors = new IndexErrors(projectPath);
  let dirty = false;
  const now = Date.now();

  const indexTx = db.transaction((absFile: string) => {
    const relFile = relative(projectPath, absFile);
    const fileHash = hashFile(absFile);
    const existing = selectHash.get(projectPath, relFile) as { hash: string } | undefined;

    if (!opts.force && existing && existing.hash === fileHash) {
      skipped++;
      return;
    }

    let syms: IndexedSymbol[];
    try {
      syms = extract(absFile);
    } catch (err) {
      errors.add(absFile, err);
      return;
    }

    deleteFileSymbols.run(projectPath, relFile);
    for (const s of syms) {
      insertSymbol.run({
        projectPath: s.projectPath,
        file: s.file,
        symbol: s.symbol,
        kind: s.kind,
        signature: s.signature,
        startLine: s.startLine,
        endLine: s.endLine,
        exported: s.exported ? 1 : 0,
        deps: JSON.stringify(s.deps),
        refs: JSON.stringify(s.refs ?? []),
        depSites: s.depSites ? JSON.stringify(s.depSites) : null,
        heritage: s.heritage?.length ? JSON.stringify(s.heritage) : null,
        tokensEstimate: s.tokensEstimate,
        contentHash: s.contentHash,
        updatedAt: now,
      });
    }
    let imports: FileImport[] = [];
    try {
      imports = extractImports(absFile);
    } catch {
      // imports are best-effort; symbols are already extracted
    }
    upsertFile.run(projectPath, relFile, fileHash, now, JSON.stringify(imports));
    reindexed++;
    dirty = true;
  });

  for (const file of files) {
    indexTx(file);
  }

  // Detect deleted files
  const trackedRows = db
    .prepare('SELECT file FROM indexed_files WHERE project_path = ?')
    .all(projectPath) as { file: string }[];
  const presentSet = new Set(files.map((f) => relative(projectPath, f)));
  const deleteStaleTx = db.transaction(() => {
    for (const r of trackedRows) {
      if (!presentSet.has(r.file)) {
        deleteFileSymbols.run(projectPath, r.file);
        deleteFileEntry.run(projectPath, r.file);
        dirty = true;
      }
    }
  });
  deleteStaleTx();

  // Recompute callers/referrers only when dirty. Edges are file-qualified (`file::symbol`)
  // so same-named symbols in different files don't collide.
  if (dirty) {
    const recomputeTx = db.transaction(() => {
      const allRows = db
        .prepare('SELECT symbol, file, deps, refs FROM symbols WHERE project_path = ?')
        .all(projectPath) as { symbol: string; file: string; deps: string | null; refs: string | null }[];

      // key = dep id (qualified `tfile::tname`, or bare for an unresolved call);
      // value = set of qualified caller ids that reference it.
      const callerMap = new Map<string, Set<string>>();
      // Same shape for non-call refs: target id → qualified ids that reference it.
      const referrerMap = new Map<string, Set<string>>();
      const addEdge = (map: Map<string, Set<string>>, target: string, from: string) => {
        if (!map.has(target)) map.set(target, new Set());
        map.get(target)!.add(from);
      };
      for (const r of allRows) {
        const callerId = qualifyId(r.file, r.symbol);
        const deps: string[] = r.deps ? JSON.parse(r.deps) : [];
        for (const d of deps) addEdge(callerMap, d, callerId);
        const refs: string[] = r.refs ? JSON.parse(r.refs) : [];
        for (const t of refs) addEdge(referrerMap, t, callerId);
      }

      db.prepare('UPDATE symbols SET callers = NULL WHERE project_path = ?').run(projectPath);
      const updateByFile = db.prepare(
        'UPDATE symbols SET callers = ? WHERE project_path = ? AND file = ? AND symbol = ?',
      );
      const updateByName = db.prepare(
        'UPDATE symbols SET callers = ? WHERE project_path = ? AND symbol = ?',
      );
      for (const [dep, callers] of callerMap.entries()) {
        const payload = JSON.stringify(Array.from(callers));
        const parsed = parseQualifiedId(dep);
        if (parsed) {
          updateByFile.run(payload, projectPath, parsed.file, parsed.symbol);
        } else {
          // Unresolved (bare) dep target — fuzzy write to every same-named symbol.
          updateByName.run(payload, projectPath, dep);
        }
      }

      db.prepare('UPDATE symbols SET referrers = NULL WHERE project_path = ?').run(projectPath);
      const updateReferrers = db.prepare(
        'UPDATE symbols SET referrers = ? WHERE project_path = ? AND file = ? AND symbol = ?',
      );
      for (const [target, from] of referrerMap.entries()) {
        const parsed = parseQualifiedId(target);
        if (parsed) updateReferrers.run(JSON.stringify(Array.from(from)), projectPath, parsed.file, parsed.symbol);
      }
    });
    recomputeTx();
  }

  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();

  // An empty index makes every ctk_* query answer "nothing here": say so instead of exiting quietly.
  const warnings = [...ts.warnings];
  if (files.length === 0) {
    warnings.push(`no indexable source files under ${projectPath} (TS/JS, Python, Go, Rust)`);
    process.stderr.write(`ctk index build: ${warnings[warnings.length - 1]}\n`);
  }

  output({
    files: files.length,
    reindexed,
    skipped,
    errored: errors.count,
    tsconfigs: ts.tsconfigs.map((c) => relative(projectPath, c)),
    ...(warnings.length > 0 ? { warnings } : {}),
    // A failed file is absent from the index (callers/deps silently shrink): say which and why.
    ...(errors.count > 0 ? { errors: errors.report(), errorCauses: errors.byMessage() } : {}),
    elapsedMs: Date.now() - start,
  });
  process.exit(0);
}

/**
 * Index lookups run from wherever the shell is (often a package subdir): climb to
 * the indexed root, and fail loudly instead of answering an empty list.
 */
export function withIndexedProject(cwd: string | undefined, fn: (db: ReturnType<typeof openDb>, project: string) => void): void {
  const db = openDb();
  try {
    const start = cwd ?? process.env['CTK_PROJECT_PATH'] ?? process.cwd();
    const project = resolveIndexedProject(db, start);
    if (!project) {
      outputError(`no ctk index at or above ${resolve(start)}: run 'ctk index build' at the repo root`);
      return;
    }
    fn(db, project);
  } finally {
    db.close();
    process.exit(0);
  }
}

export function indexFindCommand(
  name: string,
  opts: { kind?: string; exported?: boolean; file?: string; cwd?: string },
): void {
  withIndexedProject(opts.cwd, (db, project) => {
    output({ matches: findSymbol(db, project, name, opts) });
  });
}

export function indexDepsCommand(file: string, opts: { cwd?: string } = {}): void {
  withIndexedProject(opts.cwd, (db, project) => {
    output(getDeps(db, project, file));
  });
}

export function indexMapCommand(opts: { focus?: string; budget?: string; cwd?: string } = {}): void {
  withIndexedProject(opts.cwd, (db, project) => {
    const focus = opts.focus?.split(',').map((f) => f.trim()).filter(Boolean);
    output(repoMap(db, project, { focus, budget: opts.budget ? Number(opts.budget) : undefined }));
  });
}

export function indexCallersCommand(
  name: string,
  opts: { file?: string; include?: 'calls' | 'refs' | 'all'; cwd?: string } = {},
): void {
  withIndexedProject(opts.cwd, (db, project) => {
    output(getCallers(db, project, name, { file: opts.file, include: opts.include }));
  });
}
