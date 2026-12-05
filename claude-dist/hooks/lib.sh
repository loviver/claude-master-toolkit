#!/usr/bin/env bash
# claude-master-toolkit: shared hook utilities.
# Sourced by event hooks. Keep fast — every function <50ms.

# Absolute context window per model (input tokens).
# Overridable via $CLAUDE_CONTEXT_WINDOW env var for 1M-beta setups.
ctk_lib_context_limit() {
  if [[ -n "${CLAUDE_CONTEXT_WINDOW:-}" ]]; then
    echo "${CLAUDE_CONTEXT_WINDOW}"
    return 0
  fi
  local model="${1:-}"
  case "$model" in
    *opus*)   echo 200000 ;;
    *sonnet*) echo 200000 ;;  # Sonnet 1M is beta opt-in; default stays 200k
    *haiku*)  echo 200000 ;;
    *)        echo 200000 ;;
  esac
}

# Read the configured main model from settings.json.
# Fallback: "sonnet" if jq missing or file absent.
ctk_lib_main_model() {
  local settings="$HOME/.claude/settings.json"
  [[ -f "$settings" ]] || { echo "sonnet"; return 0; }
  if command -v jq >/dev/null 2>&1; then
    jq -r '.model // "sonnet"' "$settings" 2>/dev/null || echo "sonnet"
  else
    echo "sonnet"
  fi
}

# Resolve the session JSONL for the current cwd (or a given cwd).
# Echoes the path; empty string if none.
ctk_lib_session_file() {
  local cwd="${1:-${CLAUDE_PROJECT_DIR:-$PWD}}"
  local session_id="${CLAUDE_SESSION_ID:-}"
  local encoded proj_dir
  encoded="$(printf '%s' "$cwd" | sed 's|/|-|g')"
  proj_dir="$HOME/.claude/projects/$encoded"
  [[ -d "$proj_dir" ]] || { echo ""; return 0; }

  if [[ -n "$session_id" && -f "$proj_dir/$session_id.jsonl" ]]; then
    echo "$proj_dir/$session_id.jsonl"
  else
    # Single awk pass that consumes ALL input: `sort | head -1` closed the pipe
    # early and, under callers' `set -o pipefail`, the SIGPIPE (141) killed the
    # hook silently once there were enough transcripts.
    find "$proj_dir" -maxdepth 1 -name '*.jsonl' -type f -printf '%T@ %p\n' 2>/dev/null \
      | awk '$1 > max { max = $1; path = $2 } END { print path }'
  fi
}

# Extract last-turn token occupancy from a session JSONL.
# Echoes: "<total_tokens>"
ctk_lib_last_turn_tokens() {
  local session_file="$1"
  [[ -f "$session_file" ]] || { echo 0; return 0; }
  local last_line li lo lcr
  last_line="$(tac "$session_file" 2>/dev/null | grep -m 1 '"input_tokens"' || true)"
  [[ -n "$last_line" ]] || { echo 0; return 0; }
  li="$(echo  "$last_line" | grep -oE '"input_tokens":[0-9]+' | head -1 | cut -d: -f2)"
  lo="$(echo  "$last_line" | grep -oE '"output_tokens":[0-9]+' | head -1 | cut -d: -f2)"
  lcr="$(echo "$last_line" | grep -oE '"cache_read_input_tokens":[0-9]+' | head -1 | cut -d: -f2)"
  echo $(( ${li:-0} + ${lo:-0} + ${lcr:-0} ))
}

# Percentage of the context window used (0-100+).
ctk_lib_context_pct() {
  local tokens="$1" limit="$2"
  [[ "$limit" -gt 0 ]] || { echo 0; return 0; }
  echo $(( tokens * 100 / limit ))
}

# State dir for cross-hook persistence. Created lazy.
ctk_lib_state_dir() {
  local d="${CTK_HOME:-$HOME/.ctk}"
  mkdir -p "$d"
  echo "$d"
}

# Read persona block from ~/.claude/persona.md (or $CTK_PERSONA_FILE override).
# Echoes contents; empty string if missing.
ctk_lib_read_persona() {
  local f="${CTK_PERSONA_FILE:-$HOME/.claude/persona.md}"
  [[ -f "$f" ]] || { echo ""; return 0; }
  cat "$f"
}

# Read skill registry summary from .ctk/skill-registry.md for the current project.
# Echoes contents; empty string if missing.
ctk_lib_read_skill_registry() {
  local project="${1:-${CLAUDE_PROJECT_DIR:-$PWD}}"
  local f="$project/.ctk/skill-registry.md"
  [[ -f "$f" ]] || { echo ""; return 0; }
  cat "$f"
}

# True if .ctk/init.marker exists for the project.
ctk_lib_init_done() {
  local project="${1:-${CLAUDE_PROJECT_DIR:-$PWD}}"
  [[ -f "$project/.ctk/init.marker" ]]
}

# Incremental `ctk index build` for <cwd>, detached. A non-blocking flock (when
# available) skips the run if one is already going; hash-skip makes an up-to-date
# tree near-instant. CTK_REINDEX_SYNC=1 runs inline (test seam).
ctk_lib_reindex() {
  local cwd="$1" lockfile build
  lockfile="$(ctk_lib_state_dir)/reindex-$(printf '%s' "$cwd" | sed 's|/|-|g').lock"
  build='
    if command -v flock >/dev/null 2>&1; then
      exec 9>"$1" 2>/dev/null || exit 0
      flock -n 9 || exit 0
    fi
    cd "$2" 2>/dev/null || exit 0
    ctk index build >/dev/null 2>&1 || true
  '
  if [[ "${CTK_REINDEX_SYNC:-0}" == "1" ]]; then
    bash -c "$build" _ "$lockfile" "$cwd" || true
  else
    nohup bash -c "$build" _ "$lockfile" "$cwd" >/dev/null 2>&1 &
  fi
}

# Session-scoped counter file. Args: <name>. Echoes path.
ctk_lib_counter_file() {
  local name="$1"
  local sid="${CLAUDE_SESSION_ID:-default}"
  local dir
  dir="$(ctk_lib_state_dir)/$sid"
  mkdir -p "$dir"
  echo "$dir/$name"
}

ctk_lib_counter_inc() {
  local f
  f="$(ctk_lib_counter_file "$1")"
  local cur=0
  [[ -f "$f" ]] && cur="$(cat "$f" 2>/dev/null || echo 0)"
  cur=$(( cur + 1 ))
  echo "$cur" > "$f"
  echo "$cur"
}

ctk_lib_counter_get() {
  local f
  f="$(ctk_lib_counter_file "$1")"
  [[ -f "$f" ]] && cat "$f" 2>/dev/null || echo 0
}

ctk_lib_counter_reset() {
  local f
  f="$(ctk_lib_counter_file "$1")"
  rm -f "$f"
}

# Purge stale state files older than N days (default 7).
ctk_lib_purge_stale_state() {
  local days="${1:-7}" dir
  dir="$(ctk_lib_state_dir)"
  # Flat per-session markers written by user-prompt-submit (.warned) and stop (.nagged).
  find "$dir" -maxdepth 1 -type f \( -name '*.warned' -o -name '*.nagged' \) \
    -mtime "+${days}" -delete 2>/dev/null || true
  # Per-session counter dirs (ctk_lib_counter_file): only UUID-named dirs, never ctk data dirs.
  find "$dir" -mindepth 1 -maxdepth 1 -type d \
    -regextype posix-extended -regex '.*/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' \
    -mtime "+${days}" -exec rm -rf {} + 2>/dev/null || true
}
