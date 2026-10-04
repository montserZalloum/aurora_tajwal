import { Module } from '@nestjs/common'
import { ContractAllowanceController } from './contract-allowance.controller.js'
import {
  ContractController,
  EmploymentContractWorkPackageOptionsController,
  PersonContractController,
  SiteContractController,
} from './contract.controller.js'

/** kernel/identity, employment contracts (E-3). P1-T06 owns the controllers inside;
 *  E2E-R02-003 adds the recurring-allowance verbs under the same `/contracts` resource. */
@Module({
  controllers: [
    PersonContractController,
    ContractController,
    EmploymentContractWorkPackageOptionsController,
    SiteContractController,
    ContractAllowanceController,
  ],
})
export class ContractModule {}
