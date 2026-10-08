# R04E Delta 9 build, typecheck and migration checks

| Command | Exit/result |
|---|---|
| rtk proxy pnpm install --prefer-offline | 0; already up to date. |
| rtk proxy pnpm -C packages/contracts build | 0. |
| rtk proxy pnpm -C app build | 0; rebuilt after the test ID additions, Vite chunk-size warning only. |
| NO_COLOR=1 rtk proxy pnpm -C api typecheck | 0; 0 errors. |
| rtk proxy pnpm -C tools/e2e typecheck | 0. |
| guarded DATABASE_URL=... pnpm -C api db:migrate | up to date; 177 migrations, max version 1159. |
| guarded API /api/health and app /login | HTTP 200 each. |
