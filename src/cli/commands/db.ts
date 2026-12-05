import { statSync } from 'fs';
import { output, outputError, isJsonMode } from '../../shared/output.js';
import { getSqlite, getDbPath } from '../../shared/db/db.js';
import { pruneTelemetry, resolveRetention } from '../../shared/db/retention.js';

interface PruneOptions {
  dryRun?: boolean;
  vacuum?: boolean;
}

const mb = (bytes: number): string => `${(bytes / 1_048_576).toFixed(0)} MB`;
const size = (path: string): number => {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
};

/**
 * `ctk db prune` — apply telemetry retention now. The server also prunes after
 * each startup sync; VACUUM only runs here, on request, because it rewrites the
 * whole file and blocks hook writers while it runs.
 */
export function dbPruneCommand(opts: PruneOptions = {}): void {
  try {
    const db = getSqlite();
    const days = resolveRetention(db);
    const before = size(getDbPath());
    const pruned = pruneTelemetry(db, { ...days, dryRun: opts.dryRun });

    let after = before;
    if (opts.vacuum && !opts.dryRun) {
      db.exec('VACUUM');
      after = size(getDbPath());
    }

    if (isJsonMode()) {
      output({ ...days, dryRun: Boolean(opts.dryRun), pruned, bytesBefore: before, bytesAfter: after });
      return;
    }
    const verb = opts.dryRun ? 'Would delete' : 'Deleted';
    console.log(`Retention: transcript text ${days.contentDays}d, telemetry ${days.otherDays}d`);
    for (const [table, rows] of Object.entries(pruned)) console.log(`  ${verb} ${rows} ${table}`);
    if (opts.vacuum && !opts.dryRun) console.log(`DB ${mb(before)} → ${mb(after)}`);
    else if (!opts.dryRun) console.log(`DB ${mb(before)} (space is reused; run with --vacuum to shrink the file)`);
  } catch (err) {
    outputError((err as Error).message);
  }
}
