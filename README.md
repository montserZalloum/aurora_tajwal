# Tajwal

Workforce, attendance, payroll and billing for a Jordanian manpower contractor.

- **What the system must do** — `docs/requirements.md`
- **How it is built** — `docs/PRD.md`
- **The build plan** — [`docs/phases/README.md`](docs/phases/README.md) (phases P0–P8, one
  implementation session each). Start there: it names the session protocol
  (`docs/phases/ORCHESTRATION.md`), the repo-wide rules every implementer follows
  (`docs/phases/CONVENTIONS.md`), the recorded decisions (`docs/phases/DECISIONS.md`)
  and the live progress (`docs/phases/STATUS.md`).
- **The 81 screens** — `docs/screens.md`; the design law is `design-guidelines.md`.

## Layout

```
api/        NestJS modular monolith — one deployable (PRD §2.3)
app/        the React SPA, wired to the API screen by screen
packages/   contracts (Zod schemas, Money/Hours) · seed-data (the reference dataset)
tools/      lint:money and the other build-time checks
ops/        backup, restore, production compose
docs/       requirements, PRD, screens, phases, meeting analyses
```

## Getting started

```bash
cp .env.example .env
pnpm install
pnpm db:up          # PostgreSQL 16 in docker (dev + test databases)
pnpm db:migrate
pnpm db:seed
pnpm dev            # api on :3000, app on :5173
```

`pnpm gate` (typecheck · lint · lint:money · tests) must be green on every commit.
`pnpm gate:phase <n>` runs a phase's gate specs and prints its manual checklist.
