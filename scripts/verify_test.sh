#!/usr/bin/env bash
set -euo pipefail

ROOT=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
TMPBASE="${TMPDIR:-/tmp}"
mkdir -p "$TMPBASE"
WORK=$(mktemp -d "$TMPBASE/s2blood-verify-test.XXXXXX")

safe_remove_tree() {
  local raw=${1:?}
  local root target
  root=$(realpath -m -- "${TMPBASE:?}") || return 1
  target=$(realpath -m -- "$raw") || return 1
  case "$target" in
    "$root"/s2blood-verify-test.*)
      if [ -d "$target" ]; then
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
EOF

cat > "$WORK/repo/src/allowed_tests.blood" <<'EOF'
namespace t3.allowed

fn uses_lab(dir: str) {
    t3.acp_registry.lab(dir)
}
EOF

help_out=$("$WORK/repo/scripts/verify" --help)
printf '%s\n' "$help_out" | grep -q 'fast' || fail "--help does not mention fast"
printf '%s\n' "$help_out" | grep -q 'merge' || fail "--help does not mention merge"

run_verify() {
  (cd "$WORK/repo" && BLOOD_028=/bin/true BLOOD_026=/bin/true ./scripts/verify fast 2>&1)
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

# A test file and a file-path string are allowed; the clean fast path must pass.
cat > "$WORK/repo/src/violation.blood" <<'EOF'
namespace t3.clean_again

pub fn note() -> str {
    "desktop/app/shell_tests.blood"
}
EOF
if ! run_verify >/dev/null; then
  fail "clean temporary repo did not pass verify fast"
fi

echo "verify_test: OK"
