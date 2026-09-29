<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **aurora_tajwal** (62283 symbols, 142290 relationships, 1096 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/aurora_tajwal/context` | Codebase overview, check index freshness |
| `gitnexus://repo/aurora_tajwal/clusters` | All functional areas |
| `gitnexus://repo/aurora_tajwal/processes` | All execution flows |
| `gitnexus://repo/aurora_tajwal/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->

# QA / Playwright work — standing rules for every agent

Full rules: `.claude/skills/tajwal-qa-orchestration/SKILL.md`. In short, when you drive the Tajwal UI:
- **Use the business actions in `tools/e2e/actions/`** (contract + catalogue: `tools/e2e/ACTIONS.md`). Search them, then earlier `qa/*-runs/*/scripts/`, before writing any Playwright code. Generalise an existing action instead of writing a second one.
- **A missing reusable action goes into the library** (per the contract, with a smoke case and a catalogue row), not into a run folder as a one-off script. Missing `data-testid`s are added in the app (no permission needed) with a text fallback kept in the action.
- **Evidence proportional to what it proves:** screenshot/SQL read-back/JSON at setup checkpoints, important transitions, business outcomes compared with the oracle, refusals, suspected defects and final verification; full traces only for defect repros and the highest-risk cases. No before/after pairs for navigation, no SQL after every click, one journey row per case. Never drop a business case to save time.
- **Classify every non-PASS:** product | harness | environment | uncertain. Repeated selector/timing failures mean "fix the shared action", not "patch the scenario again" — and never file a harness failure as a product defect.
- Report the actions you added or changed.
