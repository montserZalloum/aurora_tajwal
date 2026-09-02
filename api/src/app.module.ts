import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { HealthController } from './platform/http/health.controller.js'

/**
 * The modular monolith's root (PRD §2.3). Modules are added phase by phase:
 * P0 brings platform, kernel/rules, kernel/audit, kernel/iam and kernel/org's
 * `legal_entity`. The dependency law — one `index.ts` per module, no cross-module
 * foreign keys except to identity and org, `classification` never imports
 * `payroll` — is enforced in CI (CONVENTIONS.md §1).
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [HealthController],
})
export class AppModule {}
