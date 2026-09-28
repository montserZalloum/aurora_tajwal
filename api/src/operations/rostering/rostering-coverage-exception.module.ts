import { Module } from '@nestjs/common'
import { CoverageExceptionController } from './coverage-exception.controller.js'

/**
 * 0745 — the temporary roster coverage exception (R-12): propose · preview · request ·
 * approve · reject · revoke · cancel · list. A module of its own, beside (not inside) the
 * flip's, because the two are different domain acts: the flip moves a contract onto another
 * pattern for good; a coverage exception redistributes a bounded window's hours and ends.
 */
@Module({ controllers: [CoverageExceptionController] })
export class RosteringCoverageExceptionModule {}
