import { Module } from '@nestjs/common'
import { MergeCandidateController, MergeController } from './merge.controller.js'

/** kernel/identity, duplicate merge (E-5, FR-EMP-5). P1-T08 owns the controllers inside. */
@Module({ controllers: [MergeCandidateController, MergeController] })
export class MergeModule {}
