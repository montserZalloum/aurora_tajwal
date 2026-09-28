import { useState } from 'react'
import { Check, Copy, Send } from 'lucide-react'
import { Modal } from './Modal'
import { Button } from './Button'
import { Code } from './Num'
import { fmtDateTime } from '../lib/format'
import { buildInvitationLink } from '../lib/invitation-link'
import { TESTIDS } from '../testids'
import type { InvitationIssued } from '../api/users'

/**
 * The one screen an invitation's token is ever visible on. `InvitationIssued`'s own
 * comment says why: returned ONCE by the server, only its hash is stored, nothing reads
 * it back — so `useInviteUser` and `useResendInvitation` both open this on success, and
 * closing it is the point of no return. Resending mints a DIFFERENT token and makes a
 * new one of these; it does not recover this one.
 */
export function InvitationLinkModal({
  issued,
  onClose,
  'data-testid': testId,
  linkTestId,
  copyTestId,
  doneTestId = TESTIDS.dialog.confirm,
}: {
  issued: InvitationIssued | null
  onClose: () => void
  'data-testid'?: string
  linkTestId?: string
  copyTestId?: string
  doneTestId?: string
}) {
  const [copied, setCopied] = useState(false)
  if (!issued) return null

  const link = buildInvitationLink(issued.user.id, issued.token)

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard access can be refused (insecure context, permission, private mode).
      // The field below stays focusable/selectable either way, so this is not the only
      // way to get the link out.
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`رابط الدعوة — ${issued.user.display_name}`}
      icon={<Send className="w-4 h-4" />}
      data-testid={testId ?? TESTIDS.dialog.invitationLink}
      footer={<Button data-testid={doneTestId} variant="primary" onClick={onClose}>تم</Button>}
    >
      <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
        هذا الرابط يظهر مرة واحدة فقط ولا يمكن استرجاعه بعد إغلاق هذه النافذة. انسخه الآن
        وأرسله إلى {issued.user.display_name} ({issued.user.login}) بالطريقة المناسبة
        (واتساب، حضورياً، ...). عند الحاجة لاحقاً، زر «توليد رابط دعوة جديد» يولّد رابطاً
        آخر ويُلغي هذا الرابط.
      </div>
      <div className="flex items-center gap-2">
        <input
          data-testid={linkTestId}
          readOnly
          aria-label="رابط الدعوة"
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 text-[11px] num border border-slate-300 rounded px-2 py-1.5 bg-slate-50 text-slate-700"
        />
        <Button
          data-testid={copyTestId}
          variant={copied ? 'success' : 'secondary'}
          icon={copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          onClick={copyLink}
        >
          {copied ? 'تم النسخ' : 'نسخ'}
        </Button>
      </div>
      <div className="text-[10px] text-slate-500">
        صالح حتى <Code>{fmtDateTime(issued.expiresAt)}</Code>
      </div>
    </Modal>
  )
}
