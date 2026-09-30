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

# Code lookup order (owner, 30 Sep 2026)

For a plain-language "where is X handled / defined / enforced" question, this order overrides the GitNexus block's `query` rule above (benchmark: GitNexus `query` found 1 of 10 such questions; see `.claude/skills/jev-explore/SKILL.md`):

1. **Jev** — `node .claude/skills/jev-explore/jev-explore.mjs "<question>" --top 5`.
2. **Read the top 5** and answer from them; never answer from the ranking alone.
3. **Explore** agent if those files don't answer it.
4. **GitNexus `context` / `impact`** once the symbol or area is known, and always before an edit, as the block above requires. Use GitNexus `query` only with keyword-style searches.

GitNexus no longer rebuilds on a Stop hook; rebuild by hand with `node .gitnexus/run.cjs analyze --embeddings 0` when the index is stale.

# QA orchestration — standing rules (owner, 29 Sep 2026)

When you plan, delegate or review Tajwal QA (lifecycle runs, QP-n programmes, fix retests), load `.claude/skills/tajwal-qa-orchestration/SKILL.md` first. Core rules:
- **Choose the worker model per delegated task yourself:** `gpt-6-luna/high` for routine execution with existing actions, porting, evidence, simple fixes; `gpt-6-sol/medium` for new flows/actions, unfamiliar UI/code, product-vs-harness or oracle investigation; `gpt-6-luna/max` only when deeper reasoning is genuinely required. Escalate a luna/high lane that fails the same step 3× for reasoning reasons to sol/medium (same thread). State the choice and reason per lane.
- **QA lanes use `@tajwal/e2e/actions`** (`tools/e2e/ACTIONS.md`); reuse before rewrite; missing reusable actions are added to the library and merged to main after review.
- **Evidence proportionality**, **harness vs product classification**, and **no loss of business coverage** — as in the skill.
