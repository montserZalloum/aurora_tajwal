#!/usr/bin/env python
"""Full analysis of Transaction_July_2026.xlsx (BioTime punch export)."""
import openpyxl, re, datetime
from collections import Counter, defaultdict

wb = openpyxl.load_workbook("/Users/montaser/projects/corex-customers/tajwal/docs/files-sent-from-them/Transaction_July_2026.xlsx", data_only=True, read_only=True)
ws = wb["20260804"]
emp_re = re.compile(r"Employee:\s*(.*?)\[(\d+)\]\s*Position:\s*\[(.*?)\]\s*Department:\s*(.*?)\[(\d+)\]")

employees = {}
cur = None
punches = []  # (emp_id, date, time, state, serial, device)
state_counter = Counter()
device_counter = Counter()
for row in ws.iter_rows(min_row=1, max_row=ws.max_row):
    cells = {c.column: c.value for c in row if hasattr(c, "column")}
    a = cells.get(1)
    if isinstance(a, str) and a.startswith("Employee:"):
        m = emp_re.search(a)
        if m:
            cur = m.group(2)
            employees[cur] = {"name": m.group(1).strip().rstrip(",").strip(), "dept": m.group(4).strip(), "dept_id": m.group(5)}
        continue
    if a in (None, "Transaction", "Date") or (isinstance(a, str) and a.startswith("From")):
        continue
    d = a if isinstance(a, datetime.datetime) else None
    if d is None and isinstance(a, str):
        try: d = datetime.datetime.strptime(a, "%Y-%m-%d")
        except ValueError: continue
    t = cells.get(2)
    state = cells.get(3)
    serial = cells.get(8); dev = cells.get(9)
    state_counter[state] += 1
    device_counter[(serial, dev)] += 1
    if isinstance(t, str):
        hh, mm = map(int, t.split(":"))
        dt = d.replace(hour=hh, minute=mm)
    elif isinstance(t, datetime.time):
        dt = d.replace(hour=t.hour, minute=t.minute)
    else:
        dt = d
    punches.append((cur, dt, state, dev))

print(f"EMPLOYEES: {len(employees)}")
for eid, e in sorted(employees.items(), key=lambda kv: int(kv[0])):
    cnt = sum(1 for p in punches if p[0] == eid)
    print(f"  [{eid}] {e['name']} | dept={e['dept']}[{e['dept_id']}] | punches={cnt}")
print("\nSTATES:", dict(state_counter))
print("DEVICES:", {f"{s}/{d}": n for (s, d), n in device_counter.items()})
print("DATE RANGE:", min(p[1] for p in punches).date(), "->", max(p[1] for p in punches).date())

# per-employee chronological pathology scan
print("\n--- PATHOLOGIES ---")
dup_ct = one_min = unpaired = 0
aug_shifts = 0
for eid in employees:
    ps = sorted([p for p in punches if p[0] == eid], key=lambda p: p[1])
    prev = None
    stack = None  # pending Check In
    for (e, dt, st, dev) in ps:
        if prev and (dt - prev[1]).total_seconds() <= 3*60 and st == prev[2]:
            dup_ct += 1
            print(f"  DUP<3min [{eid}] {employees[eid]['name'][:20]}: {prev[1]} & {dt} both {st} ({dev})")
        if prev and prev[2] == "Check In" and st == "Check Out" and 0 <= (dt - prev[1]).total_seconds() <= 5*60:
            one_min += 1
            print(f"  SHORT-PAIR<=5min [{eid}] {employees[eid]['name'][:20]}: in {prev[1]} out {dt}")
        if st == "Check In":
            if stack is not None:
                unpaired += 1
                print(f"  UNPAIRED-IN [{eid}] {employees[eid]['name'][:20]}: in {stack} never closed before in {dt}")
            stack = dt
        else:
            if stack is None:
                unpaired += 1
                print(f"  UNPAIRED-OUT [{eid}] {employees[eid]['name'][:20]}: out {dt} with no open in")
            else:
                dur = (dt - stack).total_seconds()/3600
                if dur > 16:
                    print(f"  LONG-SHIFT>16h [{eid}] {employees[eid]['name'][:20]}: {stack} -> {dt} ({dur:.1f}h)")
                if stack.date() != dt.date():
                    if dt.month == 8:
                        aug_shifts += 1
                        print(f"  CROSS-INTO-AUG [{eid}] {employees[eid]['name'][:20]}: {stack} -> {dt}")
            stack = None
        prev = (e, dt, st, dev)
    if stack is not None:
        unpaired += 1
        print(f"  TRAILING-IN [{eid}] {employees[eid]['name'][:20]}: open in {stack} at end")
print(f"\nTOTALS: dup={dup_ct} short_pairs={one_min} unpaired={unpaired} cross_into_aug={aug_shifts}")

# midnight crossing count overall
cross = 0
for eid in employees:
    ps = sorted([p for p in punches if p[0] == eid], key=lambda p: p[1])
    stack = None
    for (e, dt, st, dev) in ps:
        if st == "Check In": stack = dt
        elif stack is not None:
            if stack.date() != dt.date(): cross += 1
            stack = None
print("midnight-crossing paired shifts:", cross)
wb.close()
