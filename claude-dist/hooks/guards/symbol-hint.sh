#!/usr/bin/env bash
# claude-master-toolkit: Bash PreToolUse hint (non-blocking)
# When a command greps for one code identifier in a ctk-indexed project, point
# at `ctk understand` / `ctk index callers`, which answer from the AST index.
# Max 3 hints per session. Mirror of src/hooks/guards/symbol-hint.ts.
#
# Toggle: CTK_HOOK_SYMBOL_HINT=0 disables.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../lib.sh
source "$SCRIPT_DIR/../lib.sh"

[[ "${CTK_HOOK_SYMBOL_HINT:-1}" == "0" ]] && exit 0
command -v jq >/dev/null 2>&1 || exit 0

INPUT="$(cat)"
[[ -f "${CLAUDE_PROJECT_DIR:-$PWD}/.ctk/init.marker" ]] || exit 0

COMMAND="$(echo "$INPUT" | jq -r '.tool_input.command // ""')"
export CLAUDE_SESSION_ID="${CLAUDE_SESSION_ID:-$(echo "$INPUT" | jq -r '.session_id // "default"')}"

symbol=""
while IFS= read -r statement; do
  head="${statement%%|*}"
  read -ra words <<< "$head"
  [[ ${#words[@]} -gt 0 ]] || continue
  [[ "${words[0]}" == "grep" || "${words[0]}" == "rg" ]] || continue
  for w in "${words[@]:1}"; do
    [[ "$w" == -* ]] && continue
    bare="${w#[\"\']}"; bare="${bare%[\"\']}"; bare="${bare//\\b/}"
    if [[ "$bare" =~ ^[A-Za-z_\$][A-Za-z0-9_\$]{4,}$ ]] && [[ "$bare" =~ [a-z][A-Z]|^[A-Z][a-z] ]]; then
      symbol="$bare"
    fi
    break
  done
  break
done < <(echo "$COMMAND" | sed -e 's/&&/\n/g' -e 's/;/\n/g')

[[ -n "$symbol" ]] || exit 0
[[ "$(ctk_lib_counter_get symbol-hint)" -lt 3 ]] || exit 0
ctk_lib_counter_inc symbol-hint >/dev/null

TEXT="[ctk] For a code symbol the AST index is cheaper than grep+sed: \`ctk understand $symbol\` (signature, body, deps, callers in ~2 KB), \`ctk index callers $symbol\` (who uses it). Works from any subdirectory."
jq -n --arg ctx "$TEXT" '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "allow",
    additionalContext: $ctx
  }
}'
exit 0
