#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
canonical_dir() { (CDPATH='' cd -P -- "$1" && pwd -P); }
mkdir -p "${TMPDIR:-/tmp}"
TMPBASE=$(canonical_dir "${TMPDIR:-/tmp}") || exit 1
WORK=$(mktemp -d "$TMPBASE/s2blood-verify-test.XXXXXX")
WORK=$(canonical_dir "$WORK") || exit 1

safe_remove_tree() {
  local raw=${1:?}
  [ ! -L "$raw" ] || {
    echo "verify_test: refusing to delete symlink: $raw" >&2
    return 1
  }
  local root target
  root=$(canonical_dir "${TMPBASE:?}") || return 1
  target=$(canonical_dir "$raw") || return 1
  case "$target" in
    "$root"/s2blood-verify-test.*)
      if [ ! -L "$target" ] && [ -d "$target" ]; then
        rm -rf -- "$target"
      fi
      ;;
    *)
      echo "verify_test: refusing to delete: $target" >&2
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
  echo "verify_test: FAIL: $*" >&2
  exit 1
}

# These runs compile nothing, so they must not queue behind real builds on the
# shared build lock.
export S2BLOOD_BUILD_LOCK="$WORK/build.lock"

mkdir -p "$WORK/repo/scripts" "$WORK/repo/src" "$WORK/repo/desktop"
cp "$ROOT/scripts/verify" "$WORK/repo/scripts/verify"
chmod 755 "$WORK/repo/scripts/verify"
git -C "$WORK/repo" init -q

cat > "$WORK/repo/src/clean.blood" <<'EOF'
namespace t3.clean

pub fn note() -> str {
    "desktop/app/shell_tests.blood"
}

pub fn run_tests(failed_tests: i32) -> i32 {
    failed_tests
}

pub fn label() -> str {
    t3.acp_registry.label()
}

pub fn path_ref() -> str {
    t3.fs.read("./src/shell_tests.blood")
}
EOF

cat > "$WORK/repo/src/allowed_tests.blood" <<'EOF'
namespace t3.allowed

fn uses_lab(dir: str) {
    t3.acp_registry.lab(dir)
}
EOF

mkdir -p "$WORK/repo/src/.blood"
cat > "$WORK/repo/src/.blood/ignored.blood" <<'EOF'
namespace t3.ignored

fn uses_lab(dir: str) {
    t3.acp_registry.lab(dir)
}
EOF

git -C "$WORK/repo" add -A
git -C "$WORK/repo" -c user.name=verify-test -c user.email=verify-test commit -qm init
REPO_HEAD=$(git -C "$WORK/repo" rev-parse HEAD)

help_out=$("$WORK/repo/scripts/verify" --help)
printf '%s\n' "$help_out" | grep -q 'fast' || fail "--help does not mention fast"
printf '%s\n' "$help_out" | grep -q 'merge' || fail "--help does not mention merge"

# A real `true` executable stands in for the Blood toolchains. Stock macOS has
# /usr/bin/true and no /bin/true, and `command -v true` names the builtin.
TRUE_BIN=$(type -P true 2>/dev/null || command -v true || true)
case "$TRUE_BIN" in
  /*) ;;
  *) TRUE_BIN="" ;;
esac
if [ -z "$TRUE_BIN" ] || [ ! -x "$TRUE_BIN" ]; then
  TRUE_BIN=""
  for candidate in /usr/bin/true /bin/true; do
    if [ -x "$candidate" ]; then
      TRUE_BIN=$candidate
      break
    fi
  done
fi
[ -n "$TRUE_BIN" ] || fail "no true executable on PATH, at /usr/bin/true or at /bin/true"

run_verify() {
  (cd "$WORK/repo" && S2BLOOD_VERIFY_BASE=HEAD BLOOD_028="$TRUE_BIN" BLOOD_026="$TRUE_BIN" ./scripts/verify fast "$@" 2>&1)
}

# Print a JSON file as sorted-by-position path=value lines, one per scalar, and
# fail when the file is not valid JSON.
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

# load_receipt <name> <path>: parse the receipt into RECEIPT_FLAT.
RECEIPT_FLAT=""
RECEIPT_NAME=""
load_receipt() {
  RECEIPT_NAME=$1
  [ -f "$2" ] || fail "$RECEIPT_NAME: no receipt at $2"
  [ ! -L "$2" ] || fail "$RECEIPT_NAME: receipt is a symlink"
  RECEIPT_FLAT=$(json_flatten "$2") || {
    cat "$2" >&2
    fail "$RECEIPT_NAME: receipt is not valid JSON"
  }
  [ "$(wc -l < "$2" | tr -d ' ')" -eq 1 ] || fail "$RECEIPT_NAME: receipt is not one line"
  local leftover
  leftover=$(find "$(dirname -- "$2")" -name '.verify-receipt.*' | wc -l | tr -d ' ')
  [ "$leftover" -eq 0 ] || fail "$RECEIPT_NAME: temporary receipt file left behind"
  # Receipts must carry no path of this machine and no captured output.
  local private
  for private in "$WORK" "$TMPBASE" "$HOME" "$ROOT" "$TRUE_BIN"; do
    if grep -qF -- "$private" "$2"; then
      cat "$2" >&2
      fail "$RECEIPT_NAME: receipt contains private path: $private"
    fi
  done
}

# expect_field <path> <value>: the receipt has exactly this scalar.
expect_field() {
  printf '%s\n' "$RECEIPT_FLAT" | grep -qxF -- "$1=$2" || {
    printf '%s\n' "$RECEIPT_FLAT" >&2
    fail "$RECEIPT_NAME: expected $1=$2"
  }
}

# expect_field_like <path> <ERE>: the scalar at this path matches the pattern.
expect_field_like() {
  printf '%s\n' "$RECEIPT_FLAT" | grep -qE -- "^$1=$2\$" || {
    printf '%s\n' "$RECEIPT_FLAT" >&2
    fail "$RECEIPT_NAME: expected $1 to match $2"
  }
}

expect_no_field() {
  if printf '%s\n' "$RECEIPT_FLAT" | grep -qE -- "^$1="; then
    printf '%s\n' "$RECEIPT_FLAT" >&2
    fail "$RECEIPT_NAME: unexpected field $1"
  fi
}

# The fields every receipt carries, whatever the outcome.
expect_receipt_envelope() {
  expect_field schema s2blood.verify.receipt/v1
  expect_field repo repo
  expect_field mode fast
  expect_field head "$REPO_HEAD"
  expect_field_like started_at '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'
  expect_field_like finished_at '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'
  expect_field_like duration_ms '[0-9]+'
}

expect_failure() {
  local name=$1 needle=$2 out status
  set +e
  out=$(run_verify)
  status=$?
  set -e
  if [ "$status" -eq 0 ]; then
    fail "$name: verify fast unexpectedly passed"
  fi
  case "$out" in
    *"$needle"*) ;;
    *)
      printf '%s\n' "$out" >&2
      fail "$name: expected failure containing: $needle"
      ;;
  esac
}

cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.bad

fn uses_lab(dir: str) {
    t3.acp_registry.lab(dir)
}
EOF
expect_failure "acp_registry.lab" "forbidden reference to t3.acp_registry.lab"

# A failing run still writes a receipt, naming the check that failed and
# listing none of the checks that never ran. The path comes from the
# environment here and from the flag below.
RECEIPT="$WORK/receipts/nested/receipt.json"
if (cd "$WORK/repo" && S2BLOOD_VERIFY_RECEIPT="$RECEIPT" S2BLOOD_VERIFY_BASE=HEAD BLOOD_028="$TRUE_BIN" BLOOD_026="$TRUE_BIN" ./scripts/verify fast >/dev/null 2>&1); then
  fail "failing receipt: verify fast unexpectedly passed"
fi
load_receipt "failing receipt" "$RECEIPT"
expect_receipt_envelope
expect_field status fail
expect_field base "$REPO_HEAD"
expect_field clean false
expect_field checks.0.name preflight
expect_field checks.0.status pass
expect_field checks.1.name git-diff-check
expect_field checks.1.status pass
expect_field checks.2.name leakage-lint
expect_field checks.2.status fail
expect_no_field 'checks\.3\.'

cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.bad

fn uses_tests_module() {
    t3.example_tests.helper()
}
EOF
expect_failure "tests module" "forbidden *_tests module reference"

cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.bad_tests

pub fn ok() -> i32 {
    1
}
EOF
expect_failure "tests namespace" "forbidden non-test namespace *_tests declaration"

cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.bad

fn blood_calls() {
    t3.example_tests.blood()
    t3.example_tests.blood.helper()
}
EOF
set +e
blood_out=$(run_verify)
blood_status=$?
set -e
if [ "$blood_status" -eq 0 ] || [ "$(printf '%s\n' "$blood_out" | grep -c 'forbidden \*_tests module reference')" -ne 2 ]; then
  printf '%s\n' "$blood_out" >&2
  fail "tests .blood calls: expected two forbidden references"
fi

cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.clean_again

pub fn note() -> str {
    "desktop/app/shell_tests.blood"
}
EOF

cat > "$WORK/repo/desktop/violation.blood" <<'EOF'
namespace s2blood.desktop.bad

fn uses_lab(dir: str) {
    t3.acp_registry.lab(dir)
}
EOF
expect_failure "desktop acp_registry.lab" "forbidden reference to t3.acp_registry.lab"

cat > "$WORK/repo/desktop/violation.blood" <<'EOF'
namespace s2blood.desktop.clean

pub fn ok() -> i32 {
    1
}
EOF

secret="ghp_$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-36)"
printf 'namespace t3.staged\npub const token = "%s"\n' "$secret" > "$WORK/repo/src/staged.blood"
git -C "$WORK/repo" add src/staged.blood
printf 'namespace t3.staged\npub const token = "clean"\n' > "$WORK/repo/src/staged.blood"
expect_failure "staged secret overwritten in worktree" "gitleaks reported leaks"

# The receipt of a run that found a secret must not repeat the secret.
if run_verify --receipt "$RECEIPT" >/dev/null; then
  fail "secret receipt: verify fast unexpectedly passed"
fi
load_receipt "secret receipt" "$RECEIPT"
expect_receipt_envelope
expect_field status fail
expect_field checks.3.name blood-check
expect_field checks.3.status pass
expect_field checks.4.name gitleaks
expect_field checks.4.status fail
if grep -qF -- "$secret" "$RECEIPT" || grep -qF 'ghp_' "$RECEIPT"; then
  fail "secret receipt: receipt repeats the leaked secret"
fi
git -C "$WORK/repo" reset -q HEAD -- src/staged.blood
rm -f "$WORK/repo/src/staged.blood"

# Clean controls (run_tests/failed_tests/t3.acp_registry.label()), a test file,
# a file-path string, the pruned src/.blood directory, and a clean desktop file
# must all pass the fast path.
if ! run_verify >/dev/null; then
  fail "clean temporary repo did not pass verify fast"
fi

# A passing run replaces the failing receipt at the same path and lists every
# fast check as passed.
git -C "$WORK/repo" add -A
git -C "$WORK/repo" -c user.name=verify-test -c user.email=verify-test commit -qm clean
REPO_BASE=$REPO_HEAD
REPO_HEAD=$(git -C "$WORK/repo" rev-parse HEAD)
if ! (cd "$WORK/repo" && S2BLOOD_VERIFY_BASE="$REPO_BASE" BLOOD_028="$TRUE_BIN" BLOOD_026="$TRUE_BIN" ./scripts/verify fast --receipt "$RECEIPT" >/dev/null 2>&1); then
  fail "passing receipt: verify fast failed"
fi
load_receipt "passing receipt" "$RECEIPT"
expect_receipt_envelope
expect_field status pass
expect_field base "$REPO_BASE"
expect_field clean true
expect_field toolchains.blood_primary 0.0.28
expect_field_like toolchains.gitleaks '[0-9]+\.[0-9A-Za-z.+-]+'
expect_field_like toolchains.bash '[0-9]+\.[0-9.]+'
expect_field_like toolchains.os '[A-Za-z0-9._-]+'
expect_field checks.0.name preflight
expect_field checks.1.name git-diff-check
expect_field checks.2.name leakage-lint
expect_field checks.3.name blood-check
expect_field checks.4.name gitleaks
for index in 0 1 2 3 4; do
  expect_field "checks.$index.status" pass
  expect_field_like "checks.$index.duration_ms" '[0-9]+'
done
expect_no_field 'checks\.5\.'

# The receipt names the repo as owner/name and nothing else. The host, user,
# password, port, query and fragment of the origin URL can each carry a token.
git -C "$WORK/repo" remote add origin "https://builder:$secret@git.example.invalid:8443/acme/widget.git?access_token=$secret#$secret"
if ! run_verify --receipt "$RECEIPT" >/dev/null; then
  fail "origin receipt: verify fast failed"
fi
git -C "$WORK/repo" remote remove origin
load_receipt "origin receipt" "$RECEIPT"
expect_field repo acme/widget
for private in "$secret" "${secret#ghp_}" builder example.invalid 8443 access; do
  if grep -qF -- "$private" "$RECEIPT"; then
    cat "$RECEIPT" >&2
    fail "origin receipt: receipt repeats part of the origin URL: $private"
  fi
done

# The flag wins over the environment, and a relative path is relative to the
# caller's directory, not to the repo.
if ! (cd "$WORK" && S2BLOOD_VERIFY_RECEIPT="$WORK/env-receipt.json" S2BLOOD_VERIFY_BASE=HEAD BLOOD_028="$TRUE_BIN" BLOOD_026="$TRUE_BIN" ./repo/scripts/verify --receipt=relative/receipt.json fast >/dev/null 2>&1); then
  fail "relative receipt: verify fast failed"
fi
[ ! -e "$WORK/env-receipt.json" ] || fail "relative receipt: --receipt did not win over S2BLOOD_VERIFY_RECEIPT"
[ ! -e "$WORK/repo/relative/receipt.json" ] || fail "relative receipt: path resolved against the repo"
load_receipt "relative receipt" "$WORK/relative/receipt.json"
expect_receipt_envelope
expect_field status pass

# A toolchain that cannot run fails in preflight, and the receipt says so.
if (cd "$WORK/repo" && S2BLOOD_VERIFY_BASE=HEAD BLOOD_028="$WORK/no-such-blood" BLOOD_026="$TRUE_BIN" ./scripts/verify fast --receipt "$RECEIPT" >/dev/null 2>&1); then
  fail "preflight receipt: verify fast passed without a runnable toolchain"
fi
load_receipt "preflight receipt" "$RECEIPT"
expect_field schema s2blood.verify.receipt/v1
expect_field mode fast
expect_field status fail
expect_field head null
expect_field checks.0.name preflight
expect_field checks.0.status fail
expect_no_field 'checks\.1\.'

# A run whose receipt cannot be written must not pass.
: > "$WORK/not-a-directory"
set +e
unwritable_out=$(run_verify --receipt "$WORK/not-a-directory/receipt.json")
unwritable_status=$?
set -e
[ "$unwritable_status" -eq 1 ] || fail "unwritable receipt: expected exit 1, got $unwritable_status"
case "$unwritable_out" in
  *"cannot write receipt"*) ;;
  *) fail "unwritable receipt: expected a cannot write receipt message" ;;
esac

set +e
usage_out=$(run_verify --receipt)
usage_status=$?
set -e
[ "$usage_status" -eq 2 ] || fail "--receipt without a path: expected exit 2, got $usage_status"
case "$usage_out" in
  *"--receipt requires a path"*) ;;
  *) fail "--receipt without a path: expected a usage error" ;;
esac

REAL_GIT=$(command -v git)
mkdir -p "$WORK/bin"
# shellcheck disable=SC2016
printf '#!/bin/sh\nif [ "$1" = diff ] && [ "$2" = HEAD ]; then exit 128; fi\nexec %s "$@"\n' "$REAL_GIT" > "$WORK/bin/git"
chmod +x "$WORK/bin/git"
if (cd "$WORK/repo" && PATH="$WORK/bin:$PATH" S2BLOOD_VERIFY_BASE=HEAD BLOOD_028="$TRUE_BIN" BLOOD_026="$TRUE_BIN" ./scripts/verify fast >"$WORK/gitfail.out" 2>&1); then
  fail "failing git diff did not abort verify fast"
fi
grep -q "gitleaks reported leaks" "$WORK/gitfail.out" || { cat "$WORK/gitfail.out" >&2; fail "failing git diff did not reach run_gitleaks failure"; }

echo "verify_test: OK"
