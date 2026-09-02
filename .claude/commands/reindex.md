---
description: Commit and push all working-tree changes, then rebuild the GitNexus index with embeddings
argument-hint: [optional commit message]
allowed-tools: Bash(git status:*), Bash(git diff:*), Bash(git add:*), Bash(git commit:*), Bash(git push:*), Bash(node .gitnexus/run.cjs:*), Bash(npx gitnexus:*)
---

## Current state

!`git status -sb`

The first line encodes the branch and its upstream: `## master...origin/master` means branch `master` tracking `origin/master`; `## master` with no `...` means no upstream; `## HEAD (no branch)` means detached.

## Task

Push everything in the working tree to the remote, then rebuild the GitNexus index with embeddings. Push **before** indexing so the index records the pushed commit and `gitnexus status` reports up-to-date.

### 1. Guard

If the status line shows `## HEAD (no branch)`, stop and tell the user the repo is in detached HEAD — do not commit.

### 2. Commit

If the working tree is clean, skip to step 4 and say so.

Otherwise stage everything including untracked files:

```
git add -A
```

Then review what got staged with `git diff --cached --stat` before committing.

Commit message: use `$ARGUMENTS` if provided. If not, write a concise message describing the actual staged changes — read the diff, don't guess.

### 3. Push

Push to the tracked upstream:

```
git push
```

If the branch has no upstream, use `git push -u origin HEAD` instead.

If the push is rejected as non-fast-forward, **stop** and report it. Do not force-push and do not rebase without asking.

### 4. Reindex

Run from the project root, with a 600000 ms timeout — local embedding generation is slow:

```
node .gitnexus/run.cjs analyze --embeddings
```

If `.gitnexus/run.cjs` is missing, fall back to `npx gitnexus analyze --embeddings`.

Note: `analyze` refreshes the gitnexus block in `CLAUDE.md` and `AGENTS.md`. If that leaves either file modified, mention it — those edits land *after* the commit and will show up as new working-tree changes.

### 5. Report

State in a few lines: the commit SHA and message pushed (or that the tree was clean), and the resulting node / edge / embedding counts from the analyze output.
