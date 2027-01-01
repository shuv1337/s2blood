#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
canonical_dir() { (CDPATH='' cd -P -- "$1" && pwd -P); }
mkdir -p "${TMPDIR:-/tmp}"
TMPBASE=$(canonical_dir "${TMPDIR:-/tmp}") || exit 1
WORK=$(mktemp -d "$TMPBASE/s2blood-bisect-test.XXXXXX")
WORK=$(canonical_dir "$WORK") || exit 1

safe_remove_tree() {
  local raw=${1:?}
  [ ! -L "$raw" ] || {
    echo "bisect_verify_test: refusing to delete symlink: $raw" >&2
    return 1
  }
  local root target
  root=$(canonical_dir "${TMPBASE:?}") || return 1
  target=$(canonical_dir "$raw") || return 1
  case "$target" in
    "$root"/s2blood-bisect-test.*)
      if [ ! -L "$target" ] && [ -d "$target" ]; then
        rm -rf -- "$target"
      fi
      ;;
    *)
      echo "bisect_verify_test: refusing to delete: $target" >&2
      return 1
      ;;
  esac
}

cleanup() {
  local rc=$?
  trap - EXIT
  if [ -n "${WORK:-}" ]; then
    safe_remove_tree "$WORK" || true
  fi
  exit "$rc"
}
trap cleanup EXIT

fail() {
  echo "bisect_verify_test: FAIL: $*" >&2
  exit 1
}

# Print a JSON file as path=value lines, one per scalar, and fail when the file
# is not valid JSON.
json_flatten() {
  if command -v jq >/dev/null 2>&1; then
    jq -r 'paths(type | . != "object" and . != "array") as $p | "\($p | map(tostring) | join("."))=\(getpath($p) | tostring)"' "$1"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys

def scalar(value):
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    return str(value)

def walk(path, value):
    if isinstance(value, dict):
        for key in value:
            walk(path + [key], value[key])
    elif isinstance(value, list):
        for index, item in enumerate(value):
            walk(path + [str(index)], item)
    else:
        print(".".join(path) + "=" + scalar(value))

with open(sys.argv[1]) as handle:
    walk([], json.load(handle))
' "$1"
  else
    fail "receipt tests need jq or python3 to parse JSON"
  fi
}

# --- A repo of five commits whose third one breaks the check ---------------
# The caller's checkout is left dirty on purpose: a staged file, an unstaged
# edit and untracked files, none of which a bisect may disturb.
REPO="$WORK/repo"
SCRATCH="$WORK/tmp"
mkdir -p "$REPO/scripts" "$SCRATCH"
git -C "$REPO" init -q

commit() {
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=bisect-test -c user.email=bisect-test commit -qm "$1"
  git -C "$REPO" rev-parse HEAD
}

# Stands in for scripts/verify: fast passes until broken.txt exists. Like the
# real one, it writes a receipt wherever S2BLOOD_VERIFY_RECEIPT says.
cat > "$REPO/scripts/verify" <<'EOF'
#!/bin/sh
[ "$1" = fast ] || exit 64
[ -z "${S2BLOOD_VERIFY_RECEIPT:-}" ] || echo receipt > "$S2BLOOD_VERIFY_RECEIPT"
[ ! -e broken.txt ]
EOF
chmod 755 "$REPO/scripts/verify"
echo one > "$REPO/notes.txt"
C1=$(commit "one: passes")
echo two > "$REPO/notes.txt"
C2=$(commit "two: passes")
echo three > "$REPO/notes.txt"
echo broken > "$REPO/broken.txt"
C3=$(commit "three: breaks the check")
echo four > "$REPO/notes.txt"
C4=$(commit "four: still broken")
echo five > "$REPO/notes.txt"
C5=$(commit "five: still broken")

# An origin URL with something private in every part a URL has. Receipts name
# the repo as owner/name and must repeat none of the rest.
URL_MARK="mark$$"
git -C "$REPO" remote add origin "https://builder:pw$URL_MARK@git.example.invalid:8443/acme/widget.git?access=q$URL_MARK#f$URL_MARK"

cp "$ROOT/scripts/bisect-verify" "$REPO/scripts/bisect-verify"
chmod 755 "$REPO/scripts/bisect-verify"
echo "local edit" >> "$REPO/notes.txt"
echo staged > "$REPO/staged.txt"
git -C "$REPO" add staged.txt
echo untracked > "$REPO/untracked.txt"

# Everything a bisect could disturb in the caller's repo: HEAD, the branch,
# the index, tracked and untracked content, refs, worktrees and bisect state.
snapshot() {
  git -C "$REPO" rev-parse HEAD
  git -C "$REPO" symbolic-ref -q HEAD || echo detached
  git -C "$REPO" status --porcelain --untracked-files=all
  git -C "$REPO" diff HEAD
  cat "$REPO/untracked.txt" "$REPO/staged.txt" "$REPO/notes.txt"
  git -C "$REPO" for-each-ref
  git -C "$REPO" worktree list --porcelain
  git -C "$REPO" stash list
  cat "$REPO/.git/config"
  find "$REPO/.git" -name 'BISECT_*'
  if [ -d "$REPO/.git/worktrees" ]; then
    find "$REPO/.git/worktrees"
  fi
}
BEFORE=$(snapshot)

OUT="$WORK/stdout"
ERR="$WORK/stderr"
STATUS=0

# bisect <args...>: run bisect-verify from the dirty checkout.
bisect() {
  STATUS=0
  (cd "$REPO" && TMPDIR="$SCRATCH" ./scripts/bisect-verify "$@") >"$OUT" 2>"$ERR" || STATUS=$?
}

show_run() {
  echo "--- stdout" >&2
  cat "$OUT" >&2
  echo "--- stderr" >&2
  cat "$ERR" >&2
}

expect_status() {
  [ "$STATUS" -eq "$2" ] || {
    show_run
    fail "$1: expected exit $2, got $STATUS"
  }
}

expect_stdout() {
  grep -qF -- "$2" "$OUT" || {
    show_run
    fail "$1: expected stdout to contain: $2"
  }
}

expect_stderr() {
  grep -qF -- "$2" "$ERR" || {
    show_run
    fail "$1: expected stderr to contain: $2"
  }
}

# No run may change the caller's repo or leave anything under its TMPDIR.
expect_untouched() {
  local after leftover
  after=$(snapshot)
  if [ "$after" != "$BEFORE" ]; then
    printf '%s\n' "--- before" "$BEFORE" "--- after" "$after" >&2
    fail "$1: the caller's repo changed"
  fi
  leftover=$(find "$SCRATCH" -mindepth 1 -maxdepth 1)
  [ -z "$leftover" ] || fail "$1: left behind under TMPDIR: $leftover"
}

RECEIPT_FLAT=""
RECEIPT_NAME=""
load_receipt() {
  RECEIPT_NAME=$1
  [ -f "$2" ] || fail "$RECEIPT_NAME: no receipt at $2"
  RECEIPT_FLAT=$(json_flatten "$2") || {
    cat "$2" >&2
    fail "$RECEIPT_NAME: receipt is not valid JSON"
  }
  [ "$(wc -l < "$2" | tr -d ' ')" -eq 1 ] || fail "$RECEIPT_NAME: receipt is not one line"
  local leftover private
  leftover=$(find "$(dirname -- "$2")" -name '.bisect-verify-receipt.*' | wc -l | tr -d ' ')
  [ "$leftover" -eq 0 ] || fail "$RECEIPT_NAME: temporary receipt file left behind"
  # Receipts must carry no path of this machine, and not the command.
  for private in "$WORK" "$TMPBASE" "$HOME" "$ROOT" "broken.txt" "$URL_MARK" builder example.invalid 8443; do
    if grep -qF -- "$private" "$2"; then
      cat "$2" >&2
      fail "$RECEIPT_NAME: receipt contains: $private"
    fi
  done
}

expect_field() {
  printf '%s\n' "$RECEIPT_FLAT" | grep -qxF -- "$1=$2" || {
    printf '%s\n' "$RECEIPT_FLAT" >&2
    fail "$RECEIPT_NAME: expected $1=$2"
  }
}

expect_field_like() {
  printf '%s\n' "$RECEIPT_FLAT" | grep -qE -- "^$1=$2\$" || {
    printf '%s\n' "$RECEIPT_FLAT" >&2
    fail "$RECEIPT_NAME: expected $1 to match $2"
  }
}

receipt_number() {
  printf '%s\n' "$RECEIPT_FLAT" | sed -n "s/^$1=\\([0-9][0-9]*\\)\$/\\1/p"
}

RECEIPT="$WORK/receipts/bisect.json"

# --- Usage -------------------------------------------------------------------
bisect --help
expect_status "--help" 0
for word in --good --bad --cmd --receipt --dry-run; do
  expect_stdout "--help" "$word"
done

bisect
expect_status "no --good" 2
expect_stderr "no --good" "--good <ref> is required"

bisect --good "$C1" --frobnicate
expect_status "unknown option" 2
expect_stderr "unknown option" "unexpected argument: --frobnicate"

bisect --good
expect_status "--good without a value" 2

bisect --good "$C1" --receipt=
expect_status "--receipt= without a value" 2
expect_stderr "--receipt= without a value" "--receipt requires a value"

bisect --good no-such-ref
expect_status "unknown ref" 2
expect_stderr "unknown ref" "--good is not a commit: no-such-ref"

bisect --good "$C1" --bad "$C1"
expect_status "same commit" 2
expect_stderr "same commit" "are the same commit"

bisect --good "$C5" --bad "$C1"
expect_status "good after bad" 2
expect_stderr "good after bad" "is not an ancestor of --bad"
expect_untouched "usage errors"

# --- Dry run -----------------------------------------------------------------
bisect --good "$C1" --dry-run --receipt "$RECEIPT"
expect_status "dry run" 0
expect_stdout "dry run" "good:     $C1"
expect_stdout "dry run" "bad:      $C5"
expect_stdout "dry run" "commits:  4 after good"
expect_stdout "dry run" "command:  ./scripts/verify fast"
[ ! -e "$RECEIPT" ] || fail "dry run: wrote a receipt"
expect_untouched "dry run"

# --- The first bad commit, with the default command and the default --bad ---
bisect --good "$C1" --receipt "$RECEIPT"
expect_status "first bad" 1
expect_stdout "first bad" "first bad commit: $C3"
expect_stdout "first bad" "three: breaks the check"
expect_untouched "first bad"
load_receipt "first bad receipt" "$RECEIPT"
expect_field schema s2blood.bisect-verify.receipt/v1
expect_field repo acme/widget
expect_field status fail
expect_field reason null
expect_field good "$C1"
expect_field bad "$C5"
expect_field first_bad "$C3"
expect_field commits 4
expect_field command default
expect_field_like started_at '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'
expect_field_like finished_at '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'
expect_field_like duration_ms '[0-9]+'
# Both ends, then a binary search of the three commits between them: a scan of
# every commit would take five runs.
runs=$(receipt_number runs)
[ -n "$runs" ] && [ "$runs" -ge 3 ] && [ "$runs" -le 4 ] || fail "first bad receipt: expected 3 or 4 runs, got ${runs:-none}"

# --- An exported S2BLOOD_VERIFY_RECEIPT stays out of the check ---------------
# The default check is scripts/verify, which would write a receipt per commit
# tested to that path, here inside the caller's checkout.
S2BLOOD_VERIFY_RECEIPT="$REPO/inherited-receipt.json" bisect --good "$C1"
expect_status "inherited receipt path" 1
expect_stdout "inherited receipt path" "first bad commit: $C3"
[ ! -e "$REPO/inherited-receipt.json" ] || fail "inherited receipt path: the check wrote to S2BLOOD_VERIFY_RECEIPT"
expect_untouched "inherited receipt path"

# --- Neighbouring commits need no bisect step --------------------------------
bisect --good "$C2" --bad "$C3" --receipt "$RECEIPT"
expect_status "neighbours" 1
expect_stdout "neighbours" "first bad commit: $C3"
expect_untouched "neighbours"
load_receipt "neighbours receipt" "$RECEIPT"
expect_field first_bad "$C3"
expect_field commits 1
expect_field runs 2

# --- A check that scribbles over the worktree --------------------------------
# Every commit rewrites notes.txt, so an edit left in the worktree would block
# the next checkout, and a file left behind would be seen by the next run.
# git bisect run exports GIT_DIR, so the git init here would rewrite the
# caller's repo config if the check inherited it.
# shellcheck disable=SC2016
bisect --good "$C1" --bad "$C5" --receipt "$RECEIPT" --cmd '
  [ ! -e leftover.txt ] || exit 200
  echo scribble >> notes.txt
  echo leftover > leftover.txt
  mkdir nested && git init -q nested
  [ ! -e broken.txt ]
'
expect_status "scribbling check" 1
expect_stdout "scribbling check" "first bad commit: $C3"
expect_untouched "scribbling check"
load_receipt "scribbling check receipt" "$RECEIPT"
expect_field status fail
expect_field first_bad "$C3"
expect_field command custom

# --- --bad passes ------------------------------------------------------------
bisect --good "$C1" --bad "$C2" --receipt "$RECEIPT"
expect_status "bad passes" 0
expect_stdout "bad passes" "PASS: the check passes at $C2"
expect_untouched "bad passes"
load_receipt "bad passes receipt" "$RECEIPT"
expect_field status pass
expect_field first_bad null
expect_field bad "$C2"
expect_field runs 1

# --- No verdict --------------------------------------------------------------
bisect --good "$C3" --bad "$C5" --receipt "$RECEIPT"
expect_status "good fails" 3
expect_stdout "good fails" "NO VERDICT: the check fails at --good too"
expect_untouched "good fails"
load_receipt "good fails receipt" "$RECEIPT"
expect_field status inconclusive
expect_field reason good-fails
expect_field first_bad null
expect_field runs 2

bisect --good "$C1" --receipt "$RECEIPT" --cmd 'exit 125'
expect_status "untestable bad" 3
expect_stdout "untestable bad" "NO VERDICT: the check could not test --bad (exit 125)"
expect_untouched "untestable bad"
load_receipt "untestable bad receipt" "$RECEIPT"
expect_field status inconclusive
expect_field reason bad-untestable

# Commit three cannot be tested, so three and four are both candidates.
bisect --good "$C1" --receipt "$RECEIPT" --cmd 'if grep -qx three notes.txt; then exit 125; fi; [ ! -e broken.txt ]'
expect_status "untestable middle" 3
expect_stdout "untestable middle" "NO VERDICT: git bisect stopped"
expect_untouched "untestable middle"
load_receipt "untestable middle receipt" "$RECEIPT"
expect_field status inconclusive
expect_field reason bisect-stopped
expect_field first_bad null

# --- A check that deletes its own worktree -----------------------------------
# The repo still lists a worktree whose directory is gone, so cleanup has to
# drop the registration as well.
# shellcheck disable=SC2016
bisect --good "$C1" --receipt "$RECEIPT" --cmd '
  case "$PWD" in
    */s2blood-bisect.*/worktree) rm -rf "$PWD" ;;
    *) exit 200 ;;
  esac
'
expect_status "deleted worktree" 3
expect_stdout "deleted worktree" "NO VERDICT: the check could not test --bad (exit 255)"
expect_untouched "deleted worktree"
load_receipt "deleted worktree receipt" "$RECEIPT"
expect_field status inconclusive
expect_field reason bad-untestable

# --- A git command that fails on the way -------------------------------------
# Its own exit status must not pass for a verdict or a usage error.
REAL_GIT=$(command -v git)
mkdir -p "$WORK/bin"
# shellcheck disable=SC2016
printf '#!/bin/sh\nif [ "$3" = worktree ] && [ "$4" = add ]; then exit 128; fi\nexec %s "$@"\n' "$REAL_GIT" > "$WORK/bin/git"
chmod +x "$WORK/bin/git"
PATH="$WORK/bin:$PATH" bisect --good "$C1" --receipt "$RECEIPT"
expect_status "failing git worktree add" 3
expect_untouched "failing git worktree add"
load_receipt "failing git worktree add receipt" "$RECEIPT"
expect_field status error
expect_field first_bad null
expect_field runs 0

# --- A receipt that cannot be written ----------------------------------------
: > "$WORK/not-a-directory"
bisect --good "$C1" --receipt "$WORK/not-a-directory/receipt.json"
expect_status "unwritable receipt" 2
expect_stderr "unwritable receipt" "cannot write receipt"
expect_untouched "unwritable receipt"

# The commits the test never named must still be where it left them.
[ "$(git -C "$REPO" rev-parse HEAD)" = "$C5" ] || fail "HEAD moved"
[ "$(git -C "$REPO" rev-parse HEAD~1)" = "$C4" ] || fail "history changed"

echo "bisect_verify_test: OK"
