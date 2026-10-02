# Lane B metrics input

This run was driven through the interactive QA executor. It did not produce a
Codex-delegate `result.json` or `item.completed` event stream. `events.jsonl` is
therefore intentionally empty; no command, duration, model, or failure events
were fabricated. The benchmark reports those fields as unavailable/zero as
appropriate. The run stopped at the pre-import A-9 gate, so `--cases 0` counts
completed attendance business cases; configuration setup and action smoke
cases are listed separately in `REPORT.md`.
