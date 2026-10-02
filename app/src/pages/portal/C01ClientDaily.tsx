import type { ScreenDef } from '../../nav/screens'
import { ClientApprovalPage } from './ClientApprovalPage'

export default function C01ClientDaily({ screen }: { screen: ScreenDef }) {
  return <ClientApprovalPage screen={screen} kind="daily" />
}
