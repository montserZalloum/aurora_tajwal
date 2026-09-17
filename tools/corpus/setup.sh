#!/usr/bin/env bash
#
# tools/corpus/setup.sh — build the corpus extractor's virtualenv.
#
# The corpus extractor reads the customer workbooks in docs/files-sent-from-them/,
# which are READ-ONLY customer files and are never committed (CONVENTIONS §7). The
# JSON it writes IS committed and is the only thing CI reads — CI has no openpyxl
# (memory note `verification-scripts-need-venv`).
#
# IDEMPOTENT: a second run reuses the venv and re-checks the imports; it does not
# reinstall anything unless a package is missing. Prints the interpreter path so a
# caller can use it:
#
#     bash tools/corpus/setup.sh
#     tools/corpus/.venv/bin/python tools/corpus/extract.py --list
#
# REFUSES to fall back to a system Python that lacks openpyxl: the whole point of the
# venv is that no system Python here has openpyxl, and a script that quietly pip-installs
# into a system interpreter is how a machine ends up with two different openpyxl
# versions and a fixture nobody can reproduce. Exit code 2 says exactly that.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV="${HERE}/.venv"
PY="${VENV}/bin/python"

note_sentence() {
  echo "no system Python here has openpyxl — run setup.sh, do not pip-install into a system interpreter (memory \`verification-scripts-need-venv\`)" >&2
}

pick_base_python() {
  # Prefer a 3.11–3.13 interpreter when one is installed: openpyxl/xlrd/pandas wheels
  # lag the very newest Python, and a broken wheel build is not a task failure.
  for candidate in python3.13 python3.12 python3.11 python3; do
    if command -v "${candidate}" >/dev/null 2>&1; then
      echo "${candidate}"
      return 0
    fi
  done
  echo "python3"
}

if [[ ! -x "${PY}" ]]; then
  BASE="$(pick_base_python)"
  echo "building ${VENV} with ${BASE}"
  "${BASE}" -m venv "${VENV}"
else
  echo "reusing ${VENV}"
fi

if ! "${PY}" -c "import openpyxl, xlrd, pandas" >/dev/null 2>&1; then
  echo "installing openpyxl xlrd pandas into ${VENV}"
  "${PY}" -m pip install -q --upgrade pip >/dev/null 2>&1 || true
  if ! "${PY}" -m pip install -q openpyxl xlrd pandas; then
    echo "failed to install the corpus dependencies into ${VENV}" >&2
    note_sentence
    exit 2
  fi
fi

# pytest drives `tools/corpus/test_fixture_contract.py` (the contract's own proof).
# It stays in the venv like every other Python dependency — never a package.json entry.
if ! "${PY}" -c "import pytest" >/dev/null 2>&1; then
  echo "installing pytest into ${VENV}"
  "${PY}" -m pip install -q pytest
fi

if ! "${PY}" -c "import openpyxl, xlrd, pandas" >/dev/null 2>&1; then
  note_sentence
  exit 2
fi

echo "${PY}"
