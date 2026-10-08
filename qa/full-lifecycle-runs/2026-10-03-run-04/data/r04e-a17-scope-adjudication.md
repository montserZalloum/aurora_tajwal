# R04E A-17 person-scope adjudication

Source of scope values: Delta 7 owner ruling for the r04e user-account setup. This note preserves those supplied scope facts beside the one-read-per-role API evidence; it is not presented as an additional API or SQL read.

- U-112 active data_scope: legal_entity 000… plus site dd8151… (الفوسفات — الشيدية).
- A-17 target site: QA Phosphate R04 Site, 01M41FVHEA60H1WKWB174C2E6Z.
- The QA R04 site row is absent from U-112's active scope. If U-112 is intended to act on this QA site, the setup seed/snapshot needs an active data_scope row with scope_kind=site and scope_ref=01M41FVHEA60H1WKWB174C2E6Z.
- No scope grant was made through SQL or otherwise in this run.
- One read per role: U-112's GET /api/persons?page=1&limit=500 returned 39 rows with none of QA-E01–QA-E04; U-140's same endpoint returned 176 rows including all four. See data/r04e-a17-person-scope-probe.json:1-48.
- The written rule says data scopes are resolved per user and applied as mandatory predicates to every operations/money query: docs/PRD.md:927-930,2344.
- Verdict: U-112's employee-picker omission is environment/setup; it matches the current per-user scope. The missing row belongs in the test seed/snapshot only if the actor is intended to cover the QA R04 site.
