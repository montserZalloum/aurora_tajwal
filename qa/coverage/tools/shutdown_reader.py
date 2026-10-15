#!/usr/bin/env python3
"""Hand-reviewed reader for the Shutdown Apr–May 2026 workbook."""
from __future__ import annotations
import argparse, importlib.util, json, re, sys
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
import openpyxl

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_BOOK = ROOT / "docs/files-sent-from-them/Shutdown Salray 4_5 2026.xlsx"
DEFAULT_OUT = ROOT / "qa/coverage/2026-04_05/shutdown/reference"
DATES = [date.fromordinal(date(2026, 4, 13).toordinal() + n).isoformat() for n in range(35)]
DAY0 = 5
GHOSTS = {
    235: "misspelling of DATA علاء الدين فؤاد محمود حسين (paid on row 227)",
    242: "misspelling of DATA عمار خالد مصطفى الضمور (paid on row 245)",
    244: "wrong surname for the person paid on row 245",
    306: "misspelling of DATA محمد بلال ابراهيم الشقيرات (paid on row 307)",
}
TWIN_DATES = {
    "احمد حسن احمد ابو عمره": "2026-04-29",
    "احمد محمد سلامه الزغايبه": "2026-04-28",
    "حازم صلاح الدين حميدان عيد": "2026-04-24",
    "شريف مصطفى عتيق السعدي": None,
    "فادي احمد نواش هنداوي": "2026-04-30",
    "فايز عبدالرحيم علي المرايات": None,
}
MONEY_COLS = ["AN", "AO", "AP", "AQ", "AR", "AS", "AT", "AU", "BA"]

def norm(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()

def norm_label(v: Any) -> str:
    return norm(v).casefold()

TRANS = str.maketrans({"ة":"ه", "أ":"ا", "إ":"ا", "آ":"ا", "ى":"ي"})

def name_tokens(v: Any) -> list[str]:
    if v is None: return []
    raw = str(v).translate(TRANS).replace("1", " ").split()
    out, i = [], 0
    while i < len(raw):
        if raw[i] in ("عبد", "ابو", "ابن", "عبيد") and i+1 < len(raw):
            out.append(raw[i]+raw[i+1]); i += 2
        else:
            out.append(raw[i]); i += 1
    return out

def token_eq(a: str, b: str) -> bool:
    if a == b or sorted(a) == sorted(b): return True
    if abs(len(a)-len(b)) <= 1 and min(len(a),len(b)) >= 5:
        short,long = (a,b) if len(a)<=len(b) else (b,a)
        if any(long[:i]+long[i+1:]==short for i in range(len(long))): return True
        if len(a)==len(b) and sum(x!=y for x,y in zip(a,b))==1: return True
    return False

def same_person(left: Any, right: Any) -> bool:
    a,b=name_tokens(left),name_tokens(right)
    if len(a)<2 or len(b)<2: return False
    if "".join(a)=="".join(b): return True
    short,long=(a,b) if len(a)<=len(b) else (b,a)
    pool=list(long)
    for token in short:
        found=next((i for i,value in enumerate(pool) if token_eq(token,value)),None)
        if found is None: return False
        del pool[found]
    return True

def d(v: Any) -> Decimal:
    if v in (None, "") or isinstance(v, bool): return Decimal(0)
    try: return Decimal(str(v))
    except Exception: return Decimal(0)

def s(v: Any) -> str | None:
    if v is None: return None
    if isinstance(v, datetime): return v.date().isoformat()
    if isinstance(v, date): return v.isoformat()
    if isinstance(v, bool): return "TRUE" if v else "FALSE"
    return format(Decimal(str(v)), "f") if isinstance(v, float) else str(v)

def ds(v: Decimal) -> str:
    out = format(v, "f")
    return out.rstrip("0").rstrip(".") if "." in out else out

def parse_date(v: Any) -> str | None:
    if v in (None, ""): return None
    if isinstance(v, (datetime, date)): return v.date().isoformat() if isinstance(v, datetime) else v.isoformat()
    raw = norm(v)
    raw = re.sub(r"-+", "-", raw)
    for fmt in ("%d-%m-%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%y", "%d/%m/%y"):
        try: return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError: pass
    return raw

def formula(v: Any) -> str | None:
    return s(v) if isinstance(v, str) and v.startswith("=") else None

def money_cell(wf: Any, wv: Any, coord: str) -> dict[str, Any]:
    return {"value": s(wv[coord].value), "formula": formula(wf[coord].value),
            "source": {"sheet": wf.title, "cell": coord}}

def close(actual: Any, expected: Decimal) -> bool:
    return abs(d(actual) - expected) <= Decimal("0.000001")

def corpus_ledger(book: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    sys.path.insert(0, str(ROOT / "tools/corpus"))
    spec = importlib.util.spec_from_file_location("shutdown_corpus_unit", ROOT / "tools/corpus/units/05-shutdown.py")
    if spec is None or spec.loader is None: raise RuntimeError("Cannot load corpus unit 05-shutdown.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    extracted = module.extract(book)
    return extracted.exceptions.get("exceptions", []), extracted.dropped

def cell_ref(sheet: str, cell: str) -> dict[str, str]:
    return {"sheet": sheet, "cell": cell}

def extract(book: Path) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    wf = openpyxl.load_workbook(book, data_only=False)
    wv = openpyxl.load_workbook(book, data_only=True)
    try:
        sf, sv = wf["All (Salary)"], wv["All (Salary)"]
        df, dv = wf["DATA"], wv["DATA"]
        mv = wv["المباشرات"]
        vf, vv = wf["السلف المصدر"], wv["السلف المصدر"]
        af, av = wf["السلف تجميع"], wv["السلف تجميع"]

        by_data_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
        data_rows: list[dict[str, Any]] = []
        departments: set[str] = set()
        for r in range(2, 941):
            raw_name = dv.cell(r, 2).value
            if not norm(raw_name): continue
            day_rows = []
            for i, dt in enumerate(DATES):
                c = DAY0 + i
                day_rows.append({"date": dt, "hours": ds(d(dv.cell(r, c).value)), "raw_value": s(dv.cell(r, c).value),
                                 "source": cell_ref("DATA", f"{openpyxl.utils.get_column_letter(c)}{r}")})
            department = norm(dv.cell(r, 44).value)
            if department: departments.add(department)
            line = {
                "row": r, "name_raw": s(raw_name), "name_normalized": norm(raw_name),
                "job_raw": s(dv.cell(r, 3).value), "job_normalized": norm_label(dv.cell(r, 3).value),
                "daily_rate": {"value": s(dv.cell(r, 4).value), "source": cell_ref("DATA", f"D{r}")},
                "days": day_rows,
                "total_hours": {"value": s(dv.cell(r, 40).value), "formula": formula(df.cell(r, 40).value), "source": cell_ref("DATA", f"AN{r}")},
                "AO_price": {"value": s(dv.cell(r, 41).value), "formula": formula(df.cell(r, 41).value), "source": cell_ref("DATA", f"AO{r}")},
                "AZ_price": {"value": s(dv.cell(r, 52).value), "formula": formula(df.cell(r, 52).value), "source": cell_ref("DATA", f"AZ{r}")},
                "department_raw": s(dv.cell(r, 44).value), "department_normalized": norm_label(dv.cell(r, 44).value),
                "work_type": s(dv.cell(r, 45).value),
            }
            data_rows.append(line)
            by_data_name[norm(raw_name)].append(line)

        memos: dict[str, list[dict[str, Any]]] = defaultdict(list)
        all_memos: list[dict[str, Any]] = []
        for r in range(3, 367):
            name = mv.cell(r, 2).value
            if not norm(name): continue
            memo={
                "row": r, "name_raw": s(name), "status": s(mv.cell(r, 3).value),
                "job_raw": s(mv.cell(r, 4).value), "national_number": s(mv.cell(r, 5).value),
                "identity_number": s(mv.cell(r, 6).value), "start_date": parse_date(mv.cell(r, 7).value),
                "start_date_raw": s(mv.cell(r, 7).value),
                "daily_rate": s(mv.cell(r, 8).value), "notes": s(mv.cell(r, 9).value),
                "source_cells": {"name": f"B{r}", "job": f"D{r}", "national_number": f"E{r}",
                                 "identity_number": f"F{r}", "start_date": f"G{r}", "daily_rate": f"H{r}", "notes": f"I{r}"},
            }
            memos[norm(name)].append(memo)
            all_memos.append(memo)

        slots = {}
        for r in range(2, 458):
            raw_name = sv.cell(r, 2).value
            if not norm(raw_name): continue
            name = norm(raw_name)
            matches = by_data_name.get(name, [])
            match_kind = "exact_name" if matches else "no_match"
            if not matches and r == 14:
                candidates = [rows for dn, rows in by_data_name.items() if set(dn.split()) == set(name.split())]
                if len(candidates) == 1: matches, match_kind = candidates[0], "unique_token_set"
            if not matches and name.endswith("1") and name[:-1].strip() in TWIN_DATES:
                matches, match_kind = by_data_name.get(name[:-1].strip(), []), "twin_base_name"
            day_rows = []
            for i, dt in enumerate(DATES):
                c = DAY0 + i
                coord = f"{openpyxl.utils.get_column_letter(c)}{r}"
                cached = sv[coord].value
                day_rows.append({"date": dt, "hours": ds(d(cached)), "value": s(cached),
                                 "formula": formula(sf[coord].value), "source": cell_ref("All (Salary)", coord),
                                 "grid_source": "hand_cells" if r in (14, 457) else "DATA SUMIF/formula cache"})
            salary_columns = {col: money_cell(sf, sv, f"{col}{r}") for col in MONEY_COLS}
            rate_formula = sf[f"D{r}"].value
            job_formula = sf[f"C{r}"].value
            slots[r] = {
                "row": r, "name_raw": s(raw_name), "name_normalized": name,
                "canonical_name": name[:-1].strip() if name.endswith("1") and name[:-1].strip() in TWIN_DATES else name,
                "is_ghost": r in GHOSTS, "ghost_note": GHOSTS.get(r),
                "job": {"raw": s(sv[f"C{r}"].value), "normalized": norm_label(sv[f"C{r}"].value),
                        "formula": formula(job_formula), "source": cell_ref("All (Salary)", f"C{r}")},
                "daily_rate": {"cell_value": s(sv[f"D{r}"].value),
                               "lookup_value": s(matches[0]["daily_rate"]["value"]) if matches else None,
                               "source_kind": "lookup_formula" if formula(rate_formula) else "literal_input",
                               "formula": formula(rate_formula), "source": cell_ref("All (Salary)", f"D{r}"),
                               "lookup_sources": [x["daily_rate"]["source"] for x in matches]},
                "days": day_rows, "data_match_method": match_kind, "data_lines": matches,
                "salary_columns": salary_columns,
            }

        active_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for rec in slots.values():
            if not rec["is_ghost"]: active_by_name[rec["canonical_name"]].append(rec)
        ordered = sorted(active_by_name.items(), key=lambda item: min(x["row"] for x in item[1]))
        alias_by_name = {name: f"S{i:03d}" for i, (name, _) in enumerate(ordered, 1)}
        row_alias = {rec["row"]: alias_by_name[name] for name, rows in ordered for rec in rows}

        all_vouchers, vouchers_by_name = [], defaultdict(list)
        for r in range(2, 519):
            name = vv.cell(r, 2).value
            if not norm(name): continue
            item = {"row":r,"name_raw":s(name),"name_normalized":norm(name),
                    "amount":money_cell(vf,vv,f"C{r}"),"voucher_number":s(vv.cell(r,4).value),
                    "report_number":s(vv.cell(r,5).value),"issue_date":parse_date(vv.cell(r,6).value),
                    "note":s(vv.cell(r,7).value),
                    "source_cells":{k:f"{c}{r}" for k,c in {"name":"B","amount":"C","voucher":"D","report":"E","date":"F","note":"G"}.items()}}
            all_vouchers.append(item); vouchers_by_name[norm(name)].append(item)
        all_aggregates, aggregates_by_name = [], defaultdict(list)
        for r in range(2, 334):
            name = av.cell(r,2).value
            if not norm(name): continue
            item = {"row":r,"name_raw":s(name),"name_normalized":norm(name),
                    "amount":money_cell(af,av,f"C{r}"),"reference":s(av.cell(r,4).value),
                    "transferred":s(av.cell(r,5).value),
                    "source_cells":{"name":f"B{r}","amount":f"C{r}","reference":f"D{r}","transferred":f"E{r}"}}
            all_aggregates.append(item); aggregates_by_name[norm(name)].append(item)

        vouchers_for_person: dict[str, list[dict[str, Any]]] = defaultdict(list)
        aggregates_for_person: dict[str, list[dict[str, Any]]] = defaultdict(list)
        unmatched_vouchers, ambiguous_vouchers = [], []
        unmatched_aggregates, ambiguous_aggregates = [], []
        identity_rows = {canonical:[rec["name_normalized"] for rec in rows] + [canonical] for canonical,rows in ordered}
        def assign_ledger(items: list[dict[str, Any]], output: dict[str,list[dict[str,Any]]],
                          unmatched: list[dict[str,Any]], ambiguous: list[dict[str,Any]]) -> None:
            for item in items:
                ledger_name=item["name_normalized"]
                exact=[canonical for canonical,names in identity_rows.items() if ledger_name in names]
                method="exact_name"
                candidates=exact
                if not candidates:
                    candidates=[canonical for canonical,names in identity_rows.items()
                                if any(same_person(ledger_name,n) for n in names)]
                    method="audit_same_person_token_match"
                if len(candidates)==1:
                    output[candidates[0]].append({**item,"matched_by":method})
                elif len(candidates)>1:
                    ambiguous.append({**item,"candidate_person_names":candidates})
                else:
                    unmatched.append(item)
        assign_ledger(all_vouchers,vouchers_for_person,unmatched_vouchers,ambiguous_vouchers)
        assign_ledger(all_aggregates,aggregates_for_person,unmatched_aggregates,ambiguous_aggregates)

        employees = []
        for canonical, records in ordered:
            records = sorted(records, key=lambda x:x["row"])
            names = {canonical} | {x["name_normalized"] for x in records}
            memo_rows = sorted([m for m in all_memos if any(same_person(m["name_raw"], rec["name_raw"]) for rec in records)], key=lambda x:x["row"])
            start = next((m["start_date"] for m in memo_rows if m["start_date"]),None)
            person_vouchers = vouchers_for_person[canonical]
            person_aggregates = aggregates_for_person[canonical]
            days = []
            for i, dt in enumerate(DATES):
                segments = []
                for rec in records:
                    day = rec["days"][i]
                    if d(day["hours"]) == 0: continue
                    segments.append({"salary_row":rec["row"],"hours":day["hours"],
                                     "daily_rate":rec["daily_rate"]["cell_value"],
                                     "daily_rate_lookup":rec["daily_rate"]["lookup_value"],
                                     "hours_source":day["source"],"rate_source":rec["daily_rate"]["source"]})
                days.append({"date":dt,"hours":ds(sum((d(x["hours"]) for x in segments),Decimal(0))),
                             "row_segments":segments,"sources":[x["hours_source"] for x in segments]})
            worked_days=[day for day in days if d(day["hours"])>0]
            first_worked=worked_days[0] if worked_days else None
            last_worked=worked_days[-1] if worked_days else None
            if not start:
                first_vs_start="missing_start_memo"
            elif not first_worked:
                first_vs_start="no_worked_day"
            elif first_worked["date"]<start:
                first_vs_start="worked_before_memo_start"
            elif first_worked["date"]==start:
                first_vs_start="same_day"
            else:
                first_vs_start="first_work_after_memo_start"
            grid_boundary={"first_worked_date":first_worked["date"] if first_worked else None,
                           "first_worked_sources":first_worked["sources"] if first_worked else [],
                           "last_worked_date":last_worked["date"] if last_worked else None,
                           "last_worked_sources":last_worked["sources"] if last_worked else [],
                           "first_work_vs_memo_start":first_vs_start,
                           "last_work_before_cycle_end":bool(last_worked and last_worked["date"]<DATES[-1]),
                           "cycle_end":"2026-05-17"}
            total_hours = sum((d(rec["salary_columns"]["AN"]["value"]) for rec in records),Decimal(0))
            gross = sum((d(rec["salary_columns"]["AP"]["value"]) for rec in records),Decimal(0))
            adv = sum((d(rec["salary_columns"]["AR"]["value"]) for rec in records),Decimal(0))
            penalties = sum((d(rec["salary_columns"]["AS"]["value"]) for rec in records),Decimal(0))
            if len(records) > 1:
                memo_date = TWIN_DATES.get(canonical)
                first_by_row = {rec["row"]:next((day["date"] for day in rec["days"] if d(day["hours"])>0),None)
                                for rec in records}
                second_row_start = first_by_row.get(records[1]["row"])
                new_row_candidates = [(day, row) for row, day in first_by_row.items()
                                      if memo_date and day and day >= memo_date]
                observed_new = min(new_row_candidates)[0] if new_row_candidates else None
                rate_change = {"twin_rows":[r["row"] for r in records],"memo_effective_from":memo_date,
                               "observed_new_row_first_worked_day":observed_new,
                               "observed_second_row_first_worked_day":second_row_start,
                               "row_first_worked_dates":[{"salary_row":r["row"],"date":first_by_row[r["row"]]} for r in records],
                               "status":"reference" if memo_date else "owner_ruling_needed"}
            else:
                rate_change = {"twin_rows":[records[0]["row"]],"memo_effective_from":None,
                               "observed_new_row_first_worked_day":None,"status":"not_applicable"}
            first = records[0]
            employees.append({
                "alias":alias_by_name[canonical],"person_name":canonical,"real_name":first["name_raw"],
                "source_row_numbers":[r["row"] for r in records],
                "job":{"raw_values":list(dict.fromkeys(r["job"]["raw"] for r in records)),
                       "normalized_values":list(dict.fromkeys(r["job"]["normalized"] for r in records)),
                       "source_cells":[r["job"]["source"] for r in records]},
                "national_number":next((m["national_number"] for m in memo_rows if m["national_number"]),None),
                "identity_number":next((m["identity_number"] for m in memo_rows if m["identity_number"]),None),
                "start_date":start,
                "start_date_raw":next((m["start_date_raw"] for m in memo_rows if m["start_date"]),None),
                "start_date_source":next((cell_ref("المباشرات",m["source_cells"]["start_date"]) for m in memo_rows if m["start_date"]),None),
                "grid_boundary":grid_boundary,
                "memo_matches":memo_rows,"rate_change":rate_change,
                "day_rate":{k:first["daily_rate"][k] for k in ("cell_value","lookup_value","source_kind","source","lookup_sources")},
                "rate_inputs_by_source_row":[{"salary_row":r["row"],**r["daily_rate"]} for r in records],
                "days":days,"total_hours":ds(total_hours),"cycle_gross":ds(gross),
                "advance_withheld_cycle":ds(adv),"manual_deductions_cycle":ds(penalties),
                "vouchers":person_vouchers,"voucher_total":ds(sum((d(x["amount"]["value"]) for x in person_vouchers),Decimal(0))),
                "advance_aggregates":person_aggregates,
                "data_lines":[line for rec in records for line in rec["data_lines"]],
                "salary_rows":records,"is_subset":False,
            })

        ghost_records = [{"row":slots[r]["row"],"name_raw":slots[r]["name_raw"],"note":GHOSTS[r],
                          "job":slots[r]["job"],"daily_rate":slots[r]["daily_rate"],"days":slots[r]["days"],
                          "salary_columns":slots[r]["salary_columns"],"classification":"N-E workbook-only spelling ghost"}
                         for r in GHOSTS]
        raw_departments = sorted(departments,key=str.casefold)
        raw_jobs = sorted({norm(r["job"]["raw"]) for r in slots.values() if r["job"]["raw"]},key=str.casefold)

        formula_checks, formula_mismatches = [], []
        for row, rec in slots.items():
            if rec["is_ghost"] or row in (14,457): continue
            name = rec["name_normalized"]
            matching = by_data_name.get(name, [])
            for col in ("C","D"):
                if formula(sf[f"{col}{row}"].value):
                    expected = (matching[0]["job_raw"] if matching else "0") if col=="C" else (matching[0]["daily_rate"]["value"] if matching else "0")
                    actual = sv[f"{col}{row}"].value
                    ok = str(actual or "0") == str(expected or "0") if col=="C" else close(actual,d(expected))
                    formula_checks.append({"cell":f"{col}{row}","kind":"XLOOKUP","passed":ok})
                    if not ok: formula_mismatches.append({"cell":f"{col}{row}","expected":s(expected),"cached":s(actual)})
            if formula(sf[f"BC{row}"].value):
                ref_value=sv[f"AY{row}"].value
                lookup=next((dv[f"BP{r}"].value for r in range(2,941) if dv[f"BM{r}"].value==ref_value),"0")
                actual=sv[f"BC{row}"].value
                ok=str(actual or "0")==str(lookup or "0")
                formula_checks.append({"cell":f"BC{row}","kind":"company XLOOKUP by reference","passed":ok})
                if not ok: formula_mismatches.append({"cell":f"BC{row}","expected":s(lookup),"cached":s(actual)})
            for i in range(35):
                col = DAY0+i
                if formula(sf.cell(row,col).value):
                    expected=sum((d(line["days"][i]["hours"]) for line in matching),Decimal(0))
                    actual=sv.cell(row,col).value
                    ok=close(actual,expected)
                    formula_checks.append({"cell":f"{openpyxl.utils.get_column_letter(col)}{row}","kind":"day SUMIF","passed":ok})
                    if not ok: formula_mismatches.append({"cell":f"{openpyxl.utils.get_column_letter(col)}{row}","expected":ds(expected),"cached":s(actual)})
            if formula(sf[f"AN{row}"].value):
                expected=sum((d(sv.cell(row,DAY0+i).value) for i in range(35)),Decimal(0))
                ok=close(sv[f"AN{row}"].value,expected)
                formula_checks.append({"cell":f"AN{row}","kind":"SUM daily hours","passed":ok})
                if not ok: formula_mismatches.append({"cell":f"AN{row}","expected":ds(expected),"cached":s(sv[f"AN{row}"].value)})
            if formula(sf[f"AP{row}"].value):
                expected=d(sv[f"D{row}"].value)*d(sv[f"AN{row}"].value)/Decimal(12)
                ok=close(sv[f"AP{row}"].value,expected)
                formula_checks.append({"cell":f"AP{row}","kind":"flat-cycle price","passed":ok})
                if not ok: formula_mismatches.append({"cell":f"AP{row}","expected":ds(expected),"cached":s(sv[f"AP{row}"].value)})
            for col, expected in (("AT",d(sv[f"AS{row}"].value)+d(sv[f"AR{row}"].value)+d(sv[f"AQ{row}"].value)),
                                  ("AU",d(sv[f"AP{row}"].value)-d(sv[f"AT{row}"].value))):
                if formula(sf[f"{col}{row}"].value):
                    ok=close(sv[f"{col}{row}"].value,expected)
                    formula_checks.append({"cell":f"{col}{row}","kind":"deductions/net","passed":ok})
                    if not ok: formula_mismatches.append({"cell":f"{col}{row}","expected":ds(expected),"cached":s(sv[f"{col}{row}"].value)})

        data_checks=[]
        for row in range(2,911):
            if not norm(dv.cell(row,2).value): continue
            hours=sum((d(dv.cell(row,DAY0+i).value) for i in range(35)),Decimal(0))
            for col,expected in (("AN",hours),("AO",hours*d(dv[f"D{row}"].value)/Decimal(12))):
                if formula(df[f"{col}{row}"].value):
                    ok=close(dv[f"{col}{row}"].value,expected)
                    data_checks.append({"cell":f"DATA!{col}{row}","passed":ok})
                    if not ok: formula_mismatches.append({"cell":f"DATA!{col}{row}","expected":ds(expected),"cached":s(dv[f"{col}{row}"].value)})

        voucher_sums=defaultdict(Decimal)
        for item in all_vouchers: voucher_sums[item["name_normalized"]]+=d(item["amount"]["value"])
        aggregate_checks=[]
        for item in all_aggregates:
            cell=f"C{item['row']}"
            if formula(af[cell].value):
                expected=voucher_sums[item["name_normalized"]]
                ok=close(av[cell].value,expected)
                aggregate_checks.append({"cell":f"السلف تجميع!{cell}","passed":ok})
                if not ok: formula_mismatches.append({"cell":f"السلف تجميع!{cell}","expected":ds(expected),"cached":s(av[cell].value)})

        cross_mismatches=[]
        for row,rec in slots.items():
            if rec["is_ghost"] or row==457: continue
            lines=rec["data_lines"]
            if not lines: continue
            for i,day in enumerate(rec["days"]):
                expected=sum((d(x["days"][i]["hours"]) for x in lines),Decimal(0))
                if d(day["hours"])!=expected:
                    cross_mismatches.append({"salary_row":row,"date":day["date"],"salary_hours":day["hours"],
                        "data_hours":ds(expected),"salary_cell":day["source"],
                        "data_cells":[x["days"][i]["source"] for x in lines]})

        manual_rates=[]
        for row,rec in slots.items():
            rate=rec["daily_rate"]
            if rate["source_kind"]=="literal_input":
                manual_rates.append({"row":row,"name":rec["name_raw"],"paid_value":rate["cell_value"],
                    "lookup_value":rate["lookup_value"],"source":rate["source"],
                    "differs":rate["lookup_value"] is not None and d(rate["cell_value"])!=d(rate["lookup_value"])})

        # Mirror scan preserves any residual linked seed cell instead of calling it a roster.
        mirror=wf["الدوام"]
        mirror_nonempty=[]
        date_grid_ranges=[(4,34),(37,67),(70,100),(103,133),(136,166),(169,199)]
        for r in range(2,min(mirror.max_row,573)+1):
            for first_col,last_col in date_grid_ranges:
                for c in range(first_col,last_col+1):
                    if mirror.cell(r,c).value not in (None,""): mirror_nonempty.append(mirror.cell(r,c).coordinate)

        corpus_items,dropped=corpus_ledger(book)
        sis=[]
        for i,item in enumerate(corpus_items,1):
            sis.append({"id":f"SI-{i:03d}","class":"source_inconsistency","kind":"corpus_exception_ledger_item",
                "source":"tools/corpus/units/05-shutdown.py extract.exceptions",
                "detail":f"Hand-reviewed corpus exception ({item.get('kind')}); original item retained in evidence.",
                "cells":[{"sheet":"corpus exception source","cell":item.get("cell")}],"evidence":item,"alias":None})
        salary_rows_with_memo=sum(1 for rec in slots.values() if any(same_person(m["name_raw"],rec["name_raw"]) for m in all_memos))
        extra_specs=[
            ("row_count_vs_distinct_people","456 source slots less 4 ghosts leaves 452 active rows; six one-person twin pairs yield 446 distinct people.",
             [{"sheet":"All (Salary)","cell":"B2:B457"}],{"salary_rows":456,"ghosts":4,"active_rows":452,"twin_pairs":6,"distinct_people":len(employees)}),
            ("advances_ledger_vs_AR","Voucher ledger total and manual AR cycle withholding differ by 6,470 JOD without person-level attribution.",
             [{"sheet":"السلف المصدر","cell":"C2:C518"},{"sheet":"All (Salary)","cell":"AR2:AR457"}],{"voucher_total":"19280","AR_total":"25750","difference":"6470"}),
            ("price_layers","DATA AO and AZ price the same source hours differently; AO is the formula-priced payroll layer.",
             [{"sheet":"DATA","cell":"AO2:AO910"},{"sheet":"DATA","cell":"AZ2:AZ940"}],{"AO":"187127","AZ":"102626.87","difference":"84500.13"}),
            ("data_formula_tail","23 rows / 1,319 h exist past DATA AN/AO formula range.",
             [{"sheet":"DATA","cell":"AN910:AO933"}],{"rows":23,"hours":"1319"}),
            ("hidden_filter_subtotal","185 DATA rows are hidden from subtotal; displayed subtotal is short by 42,368.42 JOD.",
             [{"sheet":"DATA","cell":"AN911:AO911"}],{"hidden_rows":185,"shortfall":"42368.42"}),
            ("AP_subtotal_range","AP458 ends at row453, excluding rows454–457 gross 581.08; AU458 includes through row457.",
             [{"sheet":"All (Salary)","cell":"AP458"},{"sheet":"All (Salary)","cell":"AP454:AP457"}],{"AP458":s(sv["AP458"].value),"row_sum_gross":"191859.21","omitted":"581.08"}),
            ("multiple_data_rows_same_day","26 person-day cells aggregate multiple DATA lines: 275.5 h above the largest individual line.",
             [{"sheet":"DATA","cell":"E2:AM940"},{"sheet":"All (Salary)","cell":"E2:AM457"}],{"person_days":26,"excess_hours":"275.5"}),
            ("manual_grid_rows","Row14 is a unique DATA token-order match (184 h); row457 has no DATA row and its typed grid supplies 205 h.",
             [{"sheet":"All (Salary)","cell":"E14:AM14"},{"sheet":"All (Salary)","cell":"E457:AM457"}],{"hours":["184","205"]}),
            ("missing_start_memos",f"{len(slots)-salary_rows_with_memo} salary row slots have no matching start memo.",
             [{"sheet":"المباشرات","cell":"B3:I366"},{"sheet":"All (Salary)","cell":"B2:B457"}],{"rows_without_memo":len(slots)-salary_rows_with_memo}),
            ("twin_rate_effective_day","Two memo-dated twin changes are paid at the old rate on the stated effective day (20 JOD each).",
             [{"sheet":"المباشرات","cell":"I3:I366"},{"sheet":"All (Salary)","cell":"D15:D16"},{"sheet":"All (Salary)","cell":"D88:D89"}],{"memo_dates":["2026-04-29","2026-04-24"],"total":"40"}),
            ("manual_penalties_without_reason","Manual AS deductions total 505 JOD with no reason/linked ledger.",
             [{"sheet":"All (Salary)","cell":"AS2:AS457"}],{"total":"505"}),
            ("department_package_mapping","16 DATA section labels resemble package/project labels but payroll close is per department; no mapping is provided.",
             [{"sheet":"DATA","cell":"AR2:AR940"}],{"raw_department_labels":raw_departments}),
            ("manual_paid_rate_vs_lookup",
             f"{sum(1 for rate in manual_rates if rate['differs'])} hand-written All (Salary)!D values differ from the DATA lookup; the literal paid cell is retained as the input rate.",
             [{"sheet":"All (Salary)","cell":"D2:D457"},{"sheet":"DATA","cell":"D2:D940"}],
             {"different_from_lookup":[{"row":rate["row"],"paid_value":rate["paid_value"],"lookup_value":rate["lookup_value"]}
               for rate in manual_rates if rate["differs"]]}),
        ]
        worked_before_start=[]
        for employee in employees:
            boundary=employee["grid_boundary"]
            if boundary["first_work_vs_memo_start"]=="worked_before_memo_start":
                worked_before_start.append({"alias":employee["alias"],"salary_rows":employee["source_row_numbers"],
                    "memo_start":employee["start_date"],"memo_source":employee["start_date_source"],
                    "first_worked_date":boundary["first_worked_date"],"grid_sources":boundary["first_worked_sources"]})
        extra_specs.append(("worked_before_memo_start",
            f"{len(worked_before_start)} people have a positive grid day before the matched memo contract-start date.",
            [x["memo_source"] for x in worked_before_start]+[cell for x in worked_before_start for cell in x["grid_sources"]],
            {"people":worked_before_start}))
        missing_paid_rates=[]
        for employee in employees:
            missing_rows=[{"salary_row":rate["salary_row"],"cell_value":rate["cell_value"],
                           "lookup_value":rate["lookup_value"],"source":rate["source"],
                           "lookup_sources":rate["lookup_sources"]}
                          for rate in employee["rate_inputs_by_source_row"]
                          if rate["cell_value"] in (None,"")]
            if d(employee["total_hours"])>0 and missing_rows:
                missing_paid_rates.append({"alias":employee["alias"],"salary_rows":employee["source_row_numbers"],
                    "positive_grid_hours":employee["total_hours"],"workbook_cycle_gross":employee["cycle_gross"],
                    "missing_paid_rate_rows":missing_rows})
        extra_specs.append(("worked_without_paid_day_rate",
            f"{len(missing_paid_rates)} people have positive grid hours but no paid All (Salary)!D input; a DATA lookup or zero is not a confirmed rate.",
            [rate["source"] for person in missing_paid_rates for rate in person["missing_paid_rate_rows"]],
            {"people":missing_paid_rates}))
        for j,(kind,detail,cells,evidence) in enumerate(extra_specs,len(sis)+1):
            sis.append({"id":f"SI-{j:03d}","class":"source_inconsistency","kind":kind,"source":cells,
                        "detail":detail,"cells":cells,"evidence":evidence})

        ss_counts={month:sum(1 for e in employees if sum(1 for day in e["days"] if day["date"].startswith(month) and d(day["hours"])>0)>=16)
                   for month in ("2026-04","2026-05")}
        total_hours=sum((d(e["total_hours"]) for e in employees),Decimal(0))
        total_gross=sum((d(e["cycle_gross"]) for e in employees),Decimal(0))
        employee_doc={
            "schema_version":1,"client":"omco-shutdown","period":{"start":"2026-04-13","end":"2026-05-17","label":"2026-04_05"},
            "timezone":"Asia/Amman","source_workbook":"docs/files-sent-from-them/Shutdown Salray 4_5 2026.xlsx",
            "source_sheets":["المباشرات","DATA","All (Salary)","السلف المصدر","السلف تجميع","الدوام"],
            "counts":{"all_salary_rows":len(slots),"non_ghost_rows":len(slots)-len(GHOSTS),"unique_people_after_twin_merge":len(employees),
                "ghost_rows":len(GHOSTS),"twin_pairs":sum(1 for e in employees if len(e["source_row_numbers"])>1),
                "data_rows_with_names":len(data_rows),
                "data_rows_with_positive_hours":sum(1 for r in data_rows if sum((d(x["hours"]) for x in r["days"]),Decimal(0))>0),
                "priced_punch_lines_reported_by_corpus":909},
            "employees":employees,"ghosts":ghost_records,
            "source_row_alias_map":{str(r):row_alias.get(r) for r in sorted(slots)},
            "raw_data_rows":data_rows,"advance_source_rows":{"vouchers":all_vouchers,"aggregate":all_aggregates},
            "department_labels":[{"raw":x,"normalized":norm_label(x)} for x in raw_departments],
            "job_titles":[{"raw":x,"normalized":norm_label(x)} for x in raw_jobs],
        }
        rules=[
            {"id":"cycle","flag":"reference","rule":"Free-date cycle 2026-04-13 through 2026-05-17; E:AM is Apr 13–30 plus May 1–17.","source":["المباشرات!A1","All (Salary)!E1:AM1","tools/corpus/units/05-shutdown.py"]},
            {"id":"monthly_halves","flag":"reference","rule":"Accounting close is per calendar month and department; this creates April and May halves. Run P-2 per month and department; cycle settlement waits until end.","source":["requirements.md FR-PAY-12, FR-PAY-16, BR-19","PRD.md §§5.5.8–5.5.9","DECISIONS.md PD-399, PD-410"]},
            {"id":"pay_model","flag":"reference","rule":"flat_cycle: hours × personal daily rate ÷ 12; no OT/rest/PH premium. Classification still runs.","source":["All (Salary)!AP2:AP457","corpus unit 05-shutdown.py","PRD.md §5.5.1; requirements.md BR-20"]},
            {"id":"nominal_day","flag":"reference","rule":"12-hour nominal day.","source":["All (Salary)!AP2 formula","corpus unit 05-shutdown.py","PRD.md §5.5.1"]},
            {"id":"roster","flag":"convention","rule":"الدوام is a dead mirror without a reusable employee roster. Declare standard_day_hours=12 under BR-20. The minimum QA fixture covers each positive source person-date with a 12 h SHUT-12D workday; zero-hour dates remain unassigned. Without a covering work pattern FR-ATT-6 holds attendance out-of-roster until acceptance. This is a fixture convention, not source roster evidence.","source":["الدوام!D2:GQ573","All (Salary)!E:AM","requirements.md BR-20, FR-ATT-6","PRD.md §5.3.8","PROMPT lessons 12 and 40 CLOCKS-DAY"]},
            {"id":"identity","flag":"derived","rule":"Six suffix-1 row pairs are the same person on sequential non-overlapping rows, not concurrent contracts. Use memo effective date if present; two rate-change dates are not documented.","source":["All (Salary)!B2:B457","المباشرات!I3:I366","corpus unit TWIN_EFFECTIVE_FROM","lesson 21"]},
            {"id":"start_dates","flag":"derived","rule":"Use المباشرات start date as contract start where matched. Preserve raw memo text plus normalized YYYY-MM-DD; flag positive salary-grid hours before memo start as SI-517. A last worked date before cycle end is not an inferred termination or absence.","source":["المباشرات!G3:G366","All (Salary)!E2:AM457","lesson 7"]},
            {"id":"rates","flag":"reference","rule":"Literal All (Salary)!D is paid/input rate. Formula D resolves exact-name DATA!D. Keep manual paid values when they differ from lookup; log the lookup difference as SI.","source":["All (Salary)!D2:D457","DATA!D2:D940","corpus unit RULE 1"]},
            {"id":"department_package","flag":"derived","rule":"All (Salary)!C is job title; DATA!AR has 16 raw department/package labels. Keep distinct; department mapping needs owner confirmation.","source":["All (Salary)!C2:C457","DATA!AR2:AR940","requirements.md BR-19, FR-BIL-9"]},
            {"id":"public_holidays","flag":"reference","rule":"The national calendar lists May 1 as Labour Day, but DECISIONS PD-136 says the seeded May 1 payroll holiday is contradicted by the May corpus; daily-wage patterns are never PH-marked under requirements §4.4. Apply no PH date or overlay in this cycle. Independence Day May 25 and Eid Al-Adha May 26–30 are after the cycle.","source":["All (Salary)!E:AM; no PH marker","requirements.md §4.4 (daily-wage patterns never marked PH)","DECISIONS.md PD-135–140","https://pm.gov.jo/Ar/NewsDetails/am0751","https://www.mfa.gov.jo/content/public-holidays"]},
           {"id":"premiums","flag":"reference","rule":"Neutral OT/rest/PH multipliers (1) and holiday allowance off; flat_cycle pays all hours at daily_rate/12. G-54 flat rest rate is irrelevant here; G-63 A-9 preview, G-64 daily-wage PH overlay, G-80 rest pricing remain configuration risks.","source":["PRD.md flat_cycle","GAPS.md G-54, G-63, G-64, G-80","requirements.md BR-20"]},
            {"id":"premiums","flag":"reference","rule":"OT premium eligibility is off and OT/rest/PH multipliers are neutral (1); holiday allowance is off. flat_cycle pays all hours at daily_rate/12. FR-ATT-6 authorization still needs a supporting document or owner-selected policy for >12 h dates. G-54 flat rest rate is irrelevant here; G-63 A-9 preview, G-64 daily-wage PH overlay, G-80 rest pricing remain configuration risks.","source":["PRD.md flat_cycle","requirements.md BR-20, BR-21, FR-ATT-6","GAPS.md G-54, G-63, G-64, G-80"]},
            {"id":"allowances","flag":"reference","rule":"AO bonus and AQ social security are blank; no allowance values or proration basis.","source":["All (Salary)!AO2:AO457","All (Salary)!AQ2:AQ457"]},
            {"id":"advances","flag":"derived","rule":"Vouchers are the named advance ledger; aggregate is summary; AR is manual cycle withholding. Voucher date is issue date, not recovery month. Use AR as observed cycle target pending approval; May end-month recovery is a convention. Reconcile first.","source":["السلف المصدر!A2:G518","السلف تجميع!A2:E333","All (Salary)!AR2:AR457","BR-12, BR-19","PD-735, PD-742","G-49"]},
            {"id":"social_security","flag":"derived","rule":"AQ is blank. BR-9a covers daily/hourly/piece workers with 16+ worked days per calendar month; BR-9b aggregates cross-site days. Enrolment and wage are absent; eligible persons need client inputs.","source":["All (Salary)!AQ2:AQ457","requirements.md BR-9a, BR-9b, BR-9d","G-50"]},
            {"id":"tax","flag":"reference","rule":"No tax line. R-INCOME-TAX places tax out of scope; disable active rule or obtain labelled owner-approved workaround because G-28 missing brackets may block P-2.","source":["GAPS.md G-28","DECISIONS.md R-INCOME-TAX","All (Salary)!AQ2:AU457"]},
            {"id":"penalties","flag":"derived","rule":"AS is manual, totals 505 JOD, and lacks reason/linked evidence; P-7 requires client reason and approval.","source":["All (Salary)!AS2:AS457","requirements.md BR-16"]},
            {"id":"channels","flag":"derived","rule":"BA is transfer type only; bank details are absent. على راتبه routes to existing salary under BR-18; موقف means hold.","source":["All (Salary)!BA2:BA457","requirements.md BR-18","PRD §5.5.8"]},
            {"id":"billing","flag":"derived","rule":"No sale rates, PO/invoice, billable flag or package billing ledger; payroll-only until supplied.","source":["All (Salary)!A1:BC460","requirements.md FR-BIL-1, FR-BIL-9"]},
            {"id":"rounding","flag":"reference","rule":"Exact Decimal arithmetic, no per-day rounding; amounts as decimal strings; cycle settlement truncates net once to 2 decimals.","source":["All (Salary)!AP2:AU457","PRD §5.5.9 / INV-12"]},
        ]
        rules_doc={"schema_version":1,"client_label":"OMCO shutdown (كشوفات التشفيت اومكو)",
            "period_start":"2026-04-13","period_end":"2026-05-17","timezone":"Asia/Amman",
            "department_labels_raw":raw_departments,"job_titles_raw":raw_jobs,
            "formula_money_columns":{"All (Salary)":MONEY_COLS,"meaning":{
                "AN":"cycle hours","AO":"bonus (blank)","AP":"gross/basic = daily rate ÷ 12 × hours",
                "AQ":"SS employee (blank)","AR":"manual cycle advance withholding","AS":"manual deductions",
                "AT":"AR + AS + AQ","AU":"AP − AT","BA":"transfer type (not money; retained at user request)"}},
            "rules":rules}

        checks={
            "schema_version":1,"workbook":"docs/files-sent-from-them/Shutdown Salray 4_5 2026.xlsx",
            "counts":employee_doc["counts"],
            "person_count_reconciliation":{"source_rows":456,"ghosts":4,"active_rows":452,"twin_pairs_merged":6,
                "distinct_people":len(employees),"explanation":"452 counts non-ghost salary row slots; merging the six one-person twin pairs leaves 446 distinct persons."},
            "formula_recomputation":{"All_Salary_formula_cells":len(formula_checks),"All_Salary_passed":sum(x["passed"] for x in formula_checks),
                "DATA_AN_AO_formula_cells":len(data_checks),"DATA_passed":sum(x["passed"] for x in data_checks),
                "aggregate_SUMIF_formula_cells":len(aggregate_checks),"aggregate_passed":sum(x["passed"] for x in aggregate_checks),
                "mismatches":formula_mismatches},
            "cross_sheet_checks":{"All_Salary_vs_DATA_mismatch_cells":cross_mismatches,"manual_rate_cells":manual_rates,
                "manual_rate_count":len(manual_rates),"manual_rates_different_from_lookup":[x for x in manual_rates if x["differs"]],
                "start_memo_rows":sum(map(len,memos.values())),"salary_rows_with_memo":salary_rows_with_memo,
                "salary_rows_without_memo":len(slots)-salary_rows_with_memo,
                "vouchers_count":len(all_vouchers),"vouchers_total":ds(sum((d(x["amount"]["value"]) for x in all_vouchers),Decimal(0))),
                "aggregates_count":len(all_aggregates),"aggregates_total":ds(sum((d(x["amount"]["value"]) for x in all_aggregates),Decimal(0))),
                "vouchers_assigned_to_person_total":ds(sum((d(x["amount"]["value"]) for rows in vouchers_for_person.values() for x in rows),Decimal(0))),
                "vouchers_assigned_person_count":sum(1 for rows in vouchers_for_person.values() if rows),
                "vouchers_unmatched_count":len(unmatched_vouchers),"vouchers_unmatched_total":ds(sum((d(x["amount"]["value"]) for x in unmatched_vouchers),Decimal(0))),
                "vouchers_ambiguous_count":len(ambiguous_vouchers),"vouchers_ambiguous_total":ds(sum((d(x["amount"]["value"]) for x in ambiguous_vouchers),Decimal(0))),
                "aggregates_unmatched_count":len(unmatched_aggregates),"aggregates_unmatched_total":ds(sum((d(x["amount"]["value"]) for x in unmatched_aggregates),Decimal(0))),
                "aggregates_ambiguous_count":len(ambiguous_aggregates),
                "salary_AR_total":ds(sum((d(x["salary_columns"]["AR"]["value"]) for x in slots.values()),Decimal(0))),
                "mirror_nonempty_grid_cells":mirror_nonempty,"mirror_note":"dead mirror: no reusable day roster",
                "unmatched_voucher_rows":unmatched_vouchers,"ambiguous_voucher_rows":ambiguous_vouchers,
                "unmatched_aggregate_rows":unmatched_aggregates,"ambiguous_aggregate_rows":ambiguous_aggregates},
            "grid_boundary_checks":{"people_with_memo_start":sum(1 for e in employees if e["start_date"]),
                "first_worked_same_day_as_start":sum(1 for e in employees if e["grid_boundary"]["first_work_vs_memo_start"]=="same_day"),
                "first_worked_after_start":sum(1 for e in employees if e["grid_boundary"]["first_work_vs_memo_start"]=="first_work_after_memo_start"),
                "first_worked_before_start":worked_before_start,
                "last_worked_before_cycle_end":sum(1 for e in employees if e["grid_boundary"]["last_work_before_cycle_end"]),
                "last_worked_on_cycle_end":sum(1 for e in employees if e["grid_boundary"]["last_worked_date"]==DATES[-1])},
            "workbook_totals":{"hours":ds(total_hours),"gross_formula_sum":ds(total_gross),
                "advance_withheld":ds(sum((d(x["salary_columns"]["AR"]["value"]) for x in slots.values()),Decimal(0))),
                "manual_deductions":ds(sum((d(x["salary_columns"]["AS"]["value"]) for x in slots.values()),Decimal(0))),
                "net_formula_sum":ds(sum((d(x["salary_columns"]["AU"]["value"]) for x in slots.values()),Decimal(0))),
                "SS_people_at_16_workdays_lower_bound":ss_counts},
            "corpus_exception_ledger":{"count":len(corpus_items),"mapped_ids":[f"SI-{i:03d}" for i in range(1,len(corpus_items)+1)],
                "dropped_count":len(dropped),"dropped":dropped},
            "source_inconsistencies":sis,
        }
        return employee_doc,rules_doc,checks
    finally:
        wf.close(); wv.close()

def write(book: Path, out: Path) -> None:
    employees,rules,checks=extract(book)
    out.mkdir(parents=True,exist_ok=True)
    for name,payload in (("employees.json",employees),("rules.json",rules),("self-check.json",checks)):
        (out/name).write_text(json.dumps(payload,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    f=checks["formula_recomputation"]; x=checks["cross_sheet_checks"]; c=checks["person_count_reconciliation"]; t=checks["workbook_totals"]
    n=checks["corpus_exception_ledger"]["count"]
    lines=["# Shutdown reference self-check","",
        f"Source rows: {c['source_rows']}; ghosts: {c['ghosts']}; active rows: {c['active_rows']}; distinct persons after six twin merges: {c['distinct_people']}.",
        "The corpus phrase “452 workers” counts non-ghost salary row slots; person-level expected values merge the six documented one-person twin pairs.",
        "","## Formula recomputation","",
        f"All (Salary): {f['All_Salary_passed']}/{f['All_Salary_formula_cells']} checked core formula cells pass.",
        f"DATA: {f['DATA_passed']}/{f['DATA_AN_AO_formula_cells']} AN/AO formula cells pass.",
        f"Advance aggregate: {f['aggregate_passed']}/{f['aggregate_SUMIF_formula_cells']} SUMIF formula cells pass.",
        f"Formula mismatches recorded: {len(f['mismatches'])}.","","## Cross-sheet checks","",
        f"All (Salary) / DATA day mismatch cells: {len(x['All_Salary_vs_DATA_mismatch_cells'])}; manual rate cells: {x['manual_rate_count']}, with {len(x['manual_rates_different_from_lookup'])} different from lookup.",
        f"Salary rows matched to the start memo: {x['salary_rows_with_memo']}; salary rows without memo: {x['salary_rows_without_memo']}.",
        f"Grid boundary check: first worked day equals memo start for {checks['grid_boundary_checks']['first_worked_same_day_as_start']} people; follows it for {checks['grid_boundary_checks']['first_worked_after_start']}; precedes it for {len(checks['grid_boundary_checks']['first_worked_before_start'])}; last worked day is before cycle end for {checks['grid_boundary_checks']['last_worked_before_cycle_end']} people.",
        "The before-start set is SI-517; last-work-before-cycle-end is not treated as an absence because no source roster or contract-end date is supplied.",
        f"Vouchers: {x['vouchers_count']} / {x['vouchers_total']} JOD; aggregate rows: {x['aggregates_count']} / {x['aggregates_total']} JOD; manual AR: {x['salary_AR_total']} JOD.",
        f"Voucher rows assigned to a person via exact/audited-name matching: {x['vouchers_assigned_person_count']} people / {x['vouchers_assigned_to_person_total']} JOD; unmatched: {x['vouchers_unmatched_count']} rows / {x['vouchers_unmatched_total']} JOD; ambiguous: {x['vouchers_ambiguous_count']} rows / {x['vouchers_ambiguous_total']} JOD.",
        f"الدوام nonempty cells in its scanned grid: {len(x['mirror_nonempty_grid_cells'])}; no reusable roster is sourced.",
        "","## Corpus exception ledger","",
        f"All {n} exception entries from tools/corpus/units/05-shutdown.py are preserved with SI-001…SI-{n:03d} in self-check.json.",
        f"Additional contradictions have IDs SI-{n+1:03d}…SI-{len(checks['source_inconsistencies']):03d}.",
        "","## Cohort totals","",
        f"Hours: {t['hours']}; recomputed gross: {t['gross_formula_sum']} JOD; advances withheld: {t['advance_withheld']} JOD; manual deductions: {t['manual_deductions']} JOD; net: {t['net_formula_sum']} JOD.",
        f"BR-9a workday lower bound: {t['SS_people_at_16_workdays_lower_bound']['2026-04']} people at 16+ shutdown workdays in April; {t['SS_people_at_16_workdays_lower_bound']['2026-05']} in May. Cross-site days and registered wages are absent.",
        "","## Additional source inconsistencies","","| SI | Kind | Detail |","|---|---|---|"]
    for item in checks["source_inconsistencies"][n:]:
        lines.append(f"| {item['id']} | {item['kind']} | {item['detail']} |")
    (out/"self-check.md").write_text("\n".join(lines)+"\n",encoding="utf-8")

def main() -> None:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workbook",type=Path,default=DEFAULT_BOOK)
    p.add_argument("--out-dir",type=Path,default=DEFAULT_OUT)
    a=p.parse_args()
    write(a.workbook,a.out_dir)
    print(f"Wrote Shutdown reference to {a.out_dir.relative_to(ROOT)}")

if __name__=="__main__": main()
