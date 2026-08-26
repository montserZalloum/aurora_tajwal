#!/usr/bin/env python
"""Reusable Excel forensic utilities."""
import openpyxl, re, os, sys
from collections import Counter, defaultdict
from openpyxl.utils import get_column_letter, column_index_from_string

BASE = "/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them"
_cache = {}

def load(fname):
    if fname not in _cache:
        p = os.path.join(BASE, fname)
        wbv = openpyxl.load_workbook(p, data_only=True)
        wbf = openpyxl.load_workbook(p, data_only=False)
        _cache[fname] = (wbv, wbf)
    return _cache[fname]

def norm_formula(f, row):
    """Replace row numbers (digits following a column letter or $) with 'n'."""
    if not isinstance(f, str) or not f.startswith('='):
        return None
    s = re.sub(r'(?<=[A-Za-z\$])\d+', 'n', f)
    return s

def fmt(v):
    if v is None: return ''
    if isinstance(v, float):
        return f"{v:.4f}".rstrip('0').rstrip('.')
    return str(v).replace('\n', '\\n')

def dump_headers(fname, sheet, header_rows, max_col=None):
    wbv, _ = load(fname)
    ws = wbv[sheet]
    mc = max_col or ws.max_column
    print(f"--- HEADERS {fname} :: {sheet} rows {header_rows} ---")
    for r in header_rows:
        parts = []
        for c in range(1, mc+1):
            v = ws.cell(row=r, column=c).value
            if v is not None:
                parts.append(f"{get_column_letter(c)}{r}={fmt(v)}")
        print(f"  R{r}: " + " | ".join(parts))

def col_analysis(fname, sheet, data_start, data_end, max_col=None, name_col=None, max_dev=12):
    """Per column: dominant normalized formula, deviations, value stats."""
    wbv, wbf = load(fname)
    wsv, wsf = wbv[sheet], wbf[sheet]
    mc = max_col or wsv.max_column
    print(f"--- COLUMNS {fname} :: {sheet} data rows {data_start}-{data_end} ---")
    for c in range(1, mc+1):
        L = get_column_letter(c)
        formulas = Counter()
        cells = {}
        vals = []
        nonempty = 0
        for r in range(data_start, data_end+1):
            fv = wsf.cell(row=r, column=c).value
            vv = wsv.cell(row=r, column=c).value
            if fv is None and vv is None:
                continue
            nonempty += 1
            nf = norm_formula(fv, r)
            key = nf if nf else f"CONST:{type(vv).__name__}"
            formulas[key] += 1
            cells.setdefault(key, []).append(r)
            if vv is not None:
                vals.append(vv)
        if nonempty == 0:
            continue
        dom, domcnt = formulas.most_common(1)[0]
        out = f"  {L} [{nonempty} cells] DOM({domcnt}): {dom[:200]}"
        print(out)
        # deviations
        ndev = 0
        for k, cnt in formulas.most_common():
            if k == dom: continue
            ndev += 1
            if ndev > max_dev:
                print(f"     ... {len(formulas)-1-max_dev} more deviation patterns suppressed")
                break
            rows = cells[k][:max_dev]
            names = ''
            if name_col:
                nm = [fmt(wsv.cell(row=r, column=column_index_from_string(name_col)).value) for r in rows[:6]]
                names = ' names=' + ';'.join(nm)
            print(f"     DEV({cnt}) rows{rows}: {k[:180]}{names}")
        # value stats for numeric
        nums = [v for v in vals if isinstance(v, (int, float))]
        if nums:
            print(f"     vals: n={len(nums)} min={min(nums):.3f} max={max(nums):.3f} sum={sum(nums):.3f}")
        texts = [v for v in vals if isinstance(v, str)]
        if texts:
            dc = Counter(texts)
            items = ', '.join(f"{k!r}x{n}" for k, n in dc.most_common(25))
            print(f"     distinct_text({len(dc)}): {items[:600]}")

def dump_rows(fname, sheet, rows, cols=None, use_formulas=False):
    wbv, wbf = load(fname)
    ws = (wbf if use_formulas else wbv)[sheet]
    ci = [column_index_from_string(x) for x in cols] if cols else range(1, ws.max_column+1)
    for r in rows:
        parts = []
        for c in ci:
            v = ws.cell(row=r, column=c).value
            if v is not None:
                parts.append(f"{get_column_letter(c)}={fmt(v)[:80]}")
        print(f"R{r}: " + " | ".join(parts))

if __name__ == '__main__':
    pass
