#!/usr/bin/env python3
"""Check isolated S2Code source against the original T3lood client pin."""
import io
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

pin = "b4b620e1445f8589d65af3269d372353a6230e51"
stock = "819d33588f557bae09925fd91edb656095f67904"
source = Path(sys.argv[1]).resolve()
deps = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else source

def git(*args):
    return subprocess.check_output(["git", "-C", source, *args])

if git("rev-parse", "HEAD").decode().strip() != stock:
    raise ValueError("Unexpected source revision")
if git("rev-parse", "v0.1.18-nightly.20261221.6559^{commit}").decode().strip() != pin:
    raise ValueError("Unexpected T3 pin")
git("diff", "--quiet", "HEAD", "--", "packages/contracts/src", "packages/contracts/package.json", "pnpm-lock.yaml")
with tempfile.TemporaryDirectory(prefix="s2blood-contract-") as tmp:
    with tarfile.open(fileobj=io.BytesIO(git("archive", pin, "packages/contracts/src"))) as files:
        files.extractall(tmp, filter="data")
    subprocess.run(["node", Path(__file__).with_name("contracts.mjs"), source, deps, tmp], check=True)
