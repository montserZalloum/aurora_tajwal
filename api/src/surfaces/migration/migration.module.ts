import { Module, type OnModuleInit } from '@nestjs/common'
import { registerFinancialAccountReader } from '../../kernel/identity/index.js'
import { OpeningBalanceController } from './opening-balance.controller.js'
import { createFinancialAccountService } from './financial-account.service.js'

/** Phase 8's opening-balance HTTP routes (spec §4, R-14). */
@Module({ controllers: [OpeningBalanceController] })
export class MigrationModule implements OnModuleInit {
  onModuleInit(): void {
    registerFinancialAccountReader((personId, context) =>
      createFinancialAccountService().read(personId, context),
    )
  }
}
