import { describe, expect, it } from 'vitest'
import { classificationInputHash, type ClassificationInputHashMaterial } from '../../../src/operations/classification/input-hash.js'

const material: ClassificationInputHashMaterial = {
  attendanceRecordId: 'ATT-HASH-1',
  entryDate: '2026-09-30',
  actualSeconds: 28_800,
  sourceFlag: 'device',
  status: 'paired',
  outOfRoster: false,
  inAt: null,
  outAt: null,
  roster: { kind: 'work', seconds: 28_800 },
  rosterSource: { kind: 'pattern_assignment', id: 'PATTERN-1' },
  standardDaySeconds: null,
  standardDayApplied: false,
  recognisedPublicHoliday: false,
  classificationSource: 'roster_comparison',
  midnightSplitApplied: false,
  midnightSplitSource: null,
  resolvedRuleIds: {
    classification_source: 'RULE-CS',
    midnight_ph: 'RULE-MIDNIGHT',
    ot_authorization: 'RULE-OT-AUTH',
    ot_rule: 'RULE-OT',
    rest_day_multiplier: 'RULE-REST',
    ph_multiplier: 'RULE-PH',
    qualifying_day: 'RULE-QUALIFY',
  },
  ruleSetId: 'RULE-SET-1',
  ruleSetVersion: 4,
  classifierVersion: 1,
  authorisedSeconds: 0,
  unauthorisedSeconds: 0,
  authorisationId: null,
}

describe('classification input hash versioning', () => {
  it('changes the digest when only the classifier implementation version changes', () => {
    expect(classificationInputHash(material)).not.toBe(
      classificationInputHash({ ...material, classifierVersion: material.classifierVersion + 1 }),
    )
  })
})
