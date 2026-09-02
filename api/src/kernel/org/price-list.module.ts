import { Module } from '@nestjs/common'

/** kernel/org, price lists (A-4). P1-T04 owns the controllers inside. See `lookups.module.ts`. */
@Module({ controllers: [] })
export class PriceListModule {}
