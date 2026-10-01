import type { ScreenDef } from '../../nav/screens'
import { ClientApprovalPage } from './ClientApprovalPage'

export default function C02ClientMonthly({ screen }: { screen: ScreenDef }) {
  return <ClientApprovalPage screen={screen} kind="monthly" />
}
