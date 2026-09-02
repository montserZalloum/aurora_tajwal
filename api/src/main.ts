import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module.js'
import { configureApp } from './platform/http/bootstrap.js'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  // The same chain the test harness installs (api/test/support/app.ts) — a
  // convention that is green in the gate and absent here would be worse than
  // no convention at all.
  configureApp(app)
  const port = Number(process.env.PORT ?? 3000)
  await app.listen(port)
  // eslint-disable-next-line no-console
  console.log(`tajwal api listening on http://localhost:${port}/api`)
}

void bootstrap()
