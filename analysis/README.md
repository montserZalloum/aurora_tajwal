# Analysis Findings — Requirements Discovery (16 Aug 2026)

Cell-level evidence base behind `docs/requirements.md` and the 16 Aug rewrite of `docs/left-questions.md`. Produced by a five-agent forensic pass over all customer docs, all 13 Excel/PDF files, and all 12 verification units. English; Arabic domain terms quoted verbatim. Every claim carries a file/sheet/cell or script reference.

| File | Covers |
|---|---|
| `docs-analysis.md` | All 9 Markdown docs: full v3 requirements inventory with confidence tags; v1→v3 evolution (changed/reversed/silently-dropped rules); the customer answer ledger; the three question-numbering systems; untracked gaps; contradictions; the acceptance-case bank. |
| `excel-05-analysis.md` | The six month-4/5 payroll workbooks (GAS, Cementra ×2, Golden, Maint, Shutdown): workbook architecture, extracted formulas, per-site parameter matrix, insurance-threshold tables, payment channels, parallel sheets, the shutdown cycle, data-quality catalog. |
| `excel-07-analysis.md` | The five July payroll workbooks (JPMC, Phosphate, Cementra Other, Tadamon, AMCO xlsx+PDF) plus both fingerprint files (BioTime Transaction export, Attarat FILO): ingestion interface specs, the Phosphate yearly-roster/6h-transition-day decode (س6), punch pathologies, July parameter matrix. |
| `verification-analysis.md` | All 12 verification-scripts units: reverse-engineered formulas per site, the ~200 hand-override exception ledger, sabotage-test coverage, cross-unit synthesis tables (pay rules, insurance as coded), contradiction ledger, verified-vs-assumed, limitations. |
| `questions-adjudication.md` | Per-question adjudication of the 13 then-open questions against all evidence: verdicts, evidence tables, the four new primary-source checks (س1/س10), refined Arabic wordings, and the 16 new questions (س49–س64). |
| `scripts/` | The Python helpers used for the Excel forensics and adjudication checks (`adjudication_checks.py`, `formula_patterns.py`, `biotime_analysis.py`, …). They need a venv with `openpyxl`, `xlrd`, `pandas` — no system python here has them. |

Reading order for a newcomer: `docs/requirements.md` first (the consolidation), then dip into these for evidence. Internal paths of the form `analysis/...` in these files were rewritten from the original session scratchpad locations.
