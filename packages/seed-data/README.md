# `@tajwal/seed-data`

The deterministic reference dataset (PD-7). Moved verbatim from `app/src/data` in
P0-T01. One dataset serves three consumers:

- `api/db/seed/*` loads it into the dev database (`pnpm db:seed`);
- `api/test` derives cohorts from it (`SeedCohortSource`, P0-T12);
- every `app/` screen that is not yet wired keeps importing it through
  `app/src/data`, which is now a re-export.

It is fake data with real magnitudes — 650 permanent staff, the 456-worker
shutdown surge, JOD to 3 decimals — because the client clicks through the
prototype and must recognise it. Nothing here is business logic; the rules
engine and the money code live in `packages/contracts` and `api/`.
