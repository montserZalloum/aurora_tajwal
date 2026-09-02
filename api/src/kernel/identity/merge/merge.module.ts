import { Module } from '@nestjs/common'

/** kernel/identity, duplicate merge (E-5, FR-EMP-5). P1-T08 owns the controllers inside. */
@Module({ controllers: [] })
export class MergeModule {}
