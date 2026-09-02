import { Module } from '@nestjs/common'
import { DisbursementController } from './disbursement.controller.js'
import { DocumentController, PersonDocumentController } from './document.controller.js'
import { OnboardingController } from './onboarding.controller.js'
import { UnresolvedBadgeController } from './unresolved-badge.controller.js'

/** kernel/identity, field onboarding (E-7) and bulk mobilization (E-8).
 * P1-T10 owns the controllers inside. */
@Module({
  controllers: [
    OnboardingController,
    PersonDocumentController,
    DocumentController,
    DisbursementController,
    UnresolvedBadgeController,
  ],
})
export class OnboardingModule {}
