import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'

/** The A-7 message shared by the editor validation and the P-5 approval guard. */
export function missingLeaveTierScheduleError(nameAr: string, leaveTypeId?: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr:
      `نوع الإجازة «${nameAr}» بلا شرائح إعداد — أضف شريحة في A-7 «أنواع الإجازات»؛ ` +
      'نسبة 0٪ الصريحة صالحة للإجازة غير المدفوعة',
    messageEn:
      `leave type ${nameAr} has no configured tier schedule; add a tier in A-7 Leave Types. ` +
      'An explicit 0% tier is valid for intentionally unpaid leave.',
    details: {
      ...(leaveTypeId === undefined ? {} : { leave_type_id: leaveTypeId }),
      fix_link: '/admin/leave-types',
      configuration: 'leave_tier',
    },
  })
}

/** OD-6 F-05: approval is a final state; the API has no revoke transition. */
export function approvedLeaveIsFinalError(leaveRequestId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr: 'الإجازة المعتمدة نهائية ولا يمكن إلغاؤها أو تعديل قرارها',
    messageEn: 'approved leave is final and cannot be cancelled or have its decision changed',
    details: { leave_request_id: leaveRequestId, status: 'approved' },
  })
}
