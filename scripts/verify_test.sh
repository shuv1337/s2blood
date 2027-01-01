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

help_out=$("$WORK/repo/scripts/verify" --help)
printf '%s\n' "$help_out" | grep -q 'fast' || fail "--help does not mention fast"
printf '%s\n' "$help_out" | grep -q 'merge' || fail "--help does not mention merge"

run_verify() {
  (cd "$WORK/repo" && S2BLOOD_VERIFY_BASE=HEAD BLOOD_028=/bin/true BLOOD_026=/bin/true ./scripts/verify fast 2>&1)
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
git -C "$WORK/repo" reset -q HEAD -- src/staged.blood

# Clean controls (run_tests/failed_tests/t3.acp_registry.label()), a test file,
# a file-path string, the pruned src/.blood directory, and a clean desktop file
# must all pass the fast path.
if ! run_verify >/dev/null; then
  fail "clean temporary repo did not pass verify fast"
fi

REAL_GIT=$(command -v git)
mkdir -p "$WORK/bin"
# shellcheck disable=SC2016
printf '#!/bin/sh\nif [ "$1" = diff ] && [ "$2" = HEAD ]; then exit 128; fi\nexec %s "$@"\n' "$REAL_GIT" > "$WORK/bin/git"
chmod +x "$WORK/bin/git"
if (cd "$WORK/repo" && PATH="$WORK/bin:$PATH" S2BLOOD_VERIFY_BASE=HEAD BLOOD_028=/bin/true BLOOD_026=/bin/true ./scripts/verify fast >"$WORK/gitfail.out" 2>&1); then
  fail "failing git diff did not abort verify fast"
fi
grep -q "gitleaks reported leaks" "$WORK/gitfail.out" || { cat "$WORK/gitfail.out" >&2; fail "failing git diff did not reach run_gitleaks failure"; }

echo "verify_test: OK"
