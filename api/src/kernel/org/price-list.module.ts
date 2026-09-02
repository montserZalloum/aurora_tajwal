import { Module } from '@nestjs/common'
import { PriceListController } from './price-list.controller.js'

/** kernel/org, price lists (A-4). P1-T04 owns the controllers inside. See `lookups.module.ts`. */
@Module({ controllers: [PriceListController] })
export class PriceListModule {}
