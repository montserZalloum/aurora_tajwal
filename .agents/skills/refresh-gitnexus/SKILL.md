---
name: refresh-gitnexus
description: Refresh this project's GitNexus index with semantic embeddings when the user invokes refresh-gitnexus or asks to refresh GitNexus embeddings.
---

# Refresh GitNexus

Run the project-local GitNexus analyzer from the repository root:

```bash
node .gitnexus/run.cjs analyze --embeddings
```

After it completes, verify the index with:

```bash
node .gitnexus/run.cjs status
```

Report the result and any error clearly. Do not use `--watch` with `--embeddings`; GitNexus does not support that combination. If the project-local runner is missing, follow the recovery instructions in `.agents/skills/gitnexus-cli/SKILL.md`.
