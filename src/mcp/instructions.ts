/**
 * Shown to the model at session start even while the tools are deferred
 * (Claude Code cuts at 4,096 chars). Says WHEN to use ctk, not how each tool works.
 */
export const SERVER_INSTRUCTIONS = [
  'ctk answers code questions from an AST index, cheaper than grep+sed+cat:',
  'ctk_understand <Symbol> = signature, body, deps and callers in ~2 KB; ctk_callers <Symbol> = who uses it;',
  'ctk_map = ranked overview of an unfamiliar area. Same commands exist in the CLI (`ctk understand`, `ctk index callers`).',
  'Pandorica memory: mem_recall before re-investigating a topic, mem_save after decisions, bugfixes and non-obvious findings.',
].join(' ');
