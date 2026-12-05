#!/usr/bin/env bash
# claude-master-toolkit: SessionStart hook
# 1. Warns about prior session token accumulation in this cwd.
# 2. Emits ctk tools reminder.
# 3. Purges stale state files (>7 days).

set -euo pipefail

# shellcheck source=./ts-shim.sh
source "$(dirname "${BASH_SOURCE[0]}")/ts-shim.sh"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib.sh
source "$SCRIPT_DIR/lib.sh"

context_guardian() {
  local session_file model limit tokens pct fmt
  session_file="$(ctk_lib_session_file)"
  [[ -n "$session_file" ]] || return 0

  tokens="$(ctk_lib_last_turn_tokens "$session_file")"
  [[ "$tokens" -gt 0 ]] || return 0

  model="$(ctk_lib_main_model)"
  limit="$(ctk_lib_context_limit "$model")"
  pct="$(ctk_lib_context_pct "$tokens" "$limit")"

  (( pct >= 60 )) || return 0

  fmt=$(printf "%'d" "$tokens" 2>/dev/null || echo "$tokens")

  local cost_line=""
  if command -v ctk >/dev/null 2>&1; then
    local cost
    cost=$(ctk cost --quiet 2>/dev/null || echo "")
    [[ -n "$cost" ]] && cost_line="   Est. realized cost: \$${cost} (${model})"$'\n'
  fi

  printf '\n'
  printf '⚠  Context Guardian — prior session in this project\n'
  printf '   Accumulated tokens: %s (%d%% of %s window)\n' "$fmt" "$pct" "$limit"
  [[ -n "$cost_line" ]] && printf '%s' "$cost_line"
  if (( pct >= 85 )); then
    printf '   Recommendation: /clear (new task) — this session is near saturation\n'
  elif (( pct >= 70 )); then
    printf '   Recommendation: /compact (continuing same work) or /clear (new task)\n'
  else
    printf '   Recommendation: monitor usage; /compact if approaching 70%%\n'
  fi
  printf '   Note: Claude cache TTL (5 min) is NOT context expiry — tokens persist.\n\n'
}

ctk_reminder() {
  command -v ctk >/dev/null 2>&1 || return 0
  # Only advertise the code index where one exists; via Bash it needs no tool loading.
  ctk_lib_init_done "${CLAUDE_PROJECT_DIR:-$PWD}" || return 0
  echo "ctk code index ready (Bash, any subdir): \`ctk understand <Symbol>\` = signature+body+deps+callers in ~2 KB; \`ctk index callers <Symbol>\`; \`ctk index map --focus <path>\`. Cheaper than grep+sed+cat for code symbols."
}

pandorica_reminder() {
  command -v ctk >/dev/null 2>&1 || return 0
  local project="${CLAUDE_PROJECT_DIR:-$PWD}" titles=""
  if command -v jq >/dev/null 2>&1; then
    titles="$(ctk --json mem trace --limit 3 --project-path "$project" 2>/dev/null \
      | jq -r '.data.memories[]?.title // empty' 2>/dev/null | sed 's/^/  - /' || true)"
  fi
  echo "Pandorica memory: mem_recall before re-investigating; mem_save after decisions, bugfixes, non-obvious findings."
  [[ -n "$titles" ]] && printf 'Recent memories (this project):\n%s\n' "$titles"
  return 0
}

# Heal a wiped (schema bump) or outdated index before the agent queries it.
index_refresh() {
  [[ "${CTK_HOOK_REINDEX:-1}" == "0" ]] && return 0
  command -v ctk >/dev/null 2>&1 || return 0
  local cwd="${CLAUDE_PROJECT_DIR:-$PWD}"
  ctk_lib_init_done "$cwd" || return 0
  ctk_lib_reindex "$cwd"
}

ctk_lib_purge_stale_state 7
index_refresh
context_guardian
ctk_reminder
pandorica_reminder
