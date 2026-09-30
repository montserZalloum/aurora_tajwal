---
name: jev-explore
description: Find where something lives in the code or docs fast. Jev (TypeSafe, via OpenRouter) scores the repo's source files and docs for relevance and you open only the top few. Use when the user asks where something is handled, defined or enforced ("where is leave approval enforced?", "what stops a manager seeing other teams?", "which PD ruling covers X?"), or says "/jev-explore <question>". Not for callers or blast radius — that is GitNexus impact/context.
---

# Jev explore

Find code by asking Jev which files matter, instead of reading around.

## Lookup order (adopted 30 Sep)

1. **Jev** — run it with the question in plain language.
2. **Read the top 5** it returns and answer from them. Say which files you read.
3. **Explore fallback** — if those files don't answer it, launch an Explore agent with the question.
4. **GitNexus `context` / `impact`** once the symbol or area is known, and always before an edit (CLAUDE.md rules). Use GitNexus `query` only with keyword-style searches, never a plain-language question.

## Run

```bash
node .claude/skills/jev-explore/jev-explore.mjs "<question in the user's words>" --top 5
```

It reads `OPENROUTER_API_KEY` from the env or `~/.zshrc`. ~1 s and ~$0.006 per question (6 parallel calls).

## Read the result correctly

- There is **no confidence label**: on the benchmark, misses scored as high as hits. Step 2 is the check — never answer from the ranking alone.
- The right file is often in the top 5 but not first; read all five before deciding.
- Rankings vary a little between runs.
- Jev sees only paths + exported names / markdown headings — never file bodies. Files whose names don't say what they do can be missed; that's what the Explore fallback is for.

## Benchmark (30 Sep, 10 "where is X" questions)

Top-5 hits: Jev 7.7 (avg of 3 runs), Explore 6, GitNexus `query` 1. Jev + Explore together found all 10. Richer cards and a second scoring pass did not help. Data in the session scratchpad (`bench.tsv`, `sweep.jsonl`).

## Scope

Scans `api/src`, `app/src`, `packages/*/src` (tests and `out/` excluded) and `docs/`, `qa/` markdown. Sends paths and symbol names to OpenRouter/TypeSafe, not file contents.
