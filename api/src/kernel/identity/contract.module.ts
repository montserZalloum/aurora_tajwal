import { Module } from '@nestjs/common'
import {
  ContractController,
  PersonContractController,
  SiteContractController,
} from './contract.controller.js'

/** kernel/identity, employment contracts (E-3). P1-T06 owns the controllers inside. */
@Module({
  controllers: [PersonContractController, ContractController, SiteContractController],
})
export class ContractModule {}
