import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { loadEnv } from './platform/env.js'
import { AppModule } from './app.module.js'
import { configureApp } from './platform/http/bootstrap.js'
import { startDryRunWorker, stopDryRunQueue } from './kernel/rules/dry-run.job.js'

// The repo-root .env, loaded through the same helper the migration CLIs, the seed
// and the test harness use. Nest's ConfigModule looks in the process's cwd, which is
// api/ when the server is started from there — so it found nothing, and the first
// database call failed with "missing environment variable DATABASE_URL" at request
// time rather than at boot. One env path, used by everything.
loadEnv()

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  // The same chain the test harness installs (api/test/support/app.ts) — a
  // convention that is green in the gate and absent here would be worse than
  // no convention at all.
  configureApp(app)
  // The route enqueues only; a live worker must be ready before the API listens.
  await startDryRunWorker()
  app.enableShutdownHooks()
  const port = Number(process.env.PORT ?? 3000)
  await app.listen(port)
  process.once('SIGTERM', () => { void stopDryRunQueue() })
  process.once('SIGINT', () => { void stopDryRunQueue() })
  // eslint-disable-next-line no-console
  console.log(`tajwal api listening on http://localhost:${port}/api`)
}

void bootstrap()
