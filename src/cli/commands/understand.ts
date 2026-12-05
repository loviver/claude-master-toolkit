import { output, outputError } from '../../shared/output.js';
import { understand } from '../../shared/indexer/queries.js';
import { withIndexedProject } from './indexer.js';

/**
 * Intent-based combined tool. Replaces chaining of:
 *   ctk index find + ctk slice + ctk index deps + ctk index callers
 * Returns signature + body + deps + callers in one JSON payload.
 */
export function understandCommand(name: string, opts: { file?: string; cwd?: string } = {}): void {
  withIndexedProject(opts.cwd, (db, project) => {
    const result = understand(db, project, name, { file: opts.file });
    if (!result) {
      outputError(`understand: symbol '${name}' not found in the index of ${project}`);
      return;
    }
    output(result);
  });
}
