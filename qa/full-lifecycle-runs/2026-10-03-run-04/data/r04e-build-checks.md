# R04E build and typecheck results

Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04`, HEAD `d9217596e8b57b4fa50ecba1ff53ffb41227e3c3` (main `abc1962c` merged).

| Exact command | Exit | Result |
|---|---:|---|
| `rtk proxy pnpm install --prefer-offline` | 0 | All six workspace projects already up to date; completed in 97 ms. |
| `rtk proxy pnpm -C packages/contracts build` | 0 | `$ tsc -b`. |
| `rtk proxy pnpm -C app typecheck` | 0 | `$ tsc -b`. |
| `rtk proxy pnpm -C tools/e2e typecheck` | 0 | `$ tsc --noEmit -p tsconfig.json`. |
| `NO_COLOR=1 rtk proxy pnpm -C api typecheck` | 0 | `$ tsc -p tsconfig.json --noEmit`; no diagnostics. |

No source files in `wt-r04` were changed during this retest.


## Delta 8 rebuild/typecheck verification (merged PD-679/PD-678)

| Exact command | Exit | Result |
|---|---:|---|
| rtk proxy pnpm install --prefer-offline | 0 | Up to date. |
| rtk proxy pnpm -C packages/contracts build | 0 | Contracts built. |
| rtk proxy pnpm -C app build | 0 | App bundle rebuilt before restart. |
| NO_COLOR=1 rtk proxy pnpm -C api typecheck | 0 | 0 errors. |
