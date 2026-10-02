import json
from pathlib import Path

run = Path("/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03")
source = json.loads((run / "data/qa-source-data.json").read_text())
generated = json.loads((run / "data/ac1-sql-readback.json").read_text())
actual_by_alias = {row["alias"]: row for row in generated["employees"]}

result = []
for employee in source["employees"]:
    actual = actual_by_alias[employee["alias"]]
    mismatches = []
    for day in actual["rosterDaySchedule"]:
        source_hours = float(employee["roster_hours_by_date"][day["date"]])
        generated_hours = day["roster_seconds"] / 3600
        if source_hours != generated_hours:
            mismatches.append({
                "date": day["date"],
                "source_hours": source_hours,
                "generated_hours": generated_hours,
                "source_kind": "rest" if source_hours == 0 else "work",
                "generated_kind": day["day_kind"],
                "pattern": day["pattern_code"],
                "boundary_split": day["boundary_split"],
            })
    result.append({"employee": employee["alias"], "mismatch_count": len(mismatches), "mismatches": mismatches})

print(json.dumps(result, indent=2, ensure_ascii=False))
