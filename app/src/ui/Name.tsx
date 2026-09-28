import { Code } from './Num'
import type { TestIdProps } from '../testids'

type Props = TestIdProps & {
  byId: ReadonlyMap<string, string>
  id: string | undefined
  isPending?: boolean
  className?: string
}

/**
 * A resolved name, never the raw id. An absent reference is «—»; an id the loaded catalogue
 * does not know is a data-integrity signal, so it is the one place the id still shows.
 */
export function Name({ byId, id, isPending = false, className, 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }: Props) {
  const attrs = { 'data-testid': testId, 'data-row-key': rowKey, 'data-col-key': colKey }
  if (!id) return <span {...attrs} className={className}>—</span>
  if (isPending) return <span {...attrs} className={className}>…</span>

  const name = byId.get(id)
  if (name) return <span {...attrs} className={className}>{name}</span>

  return (
    <span {...attrs} className={className}>
      غير معروف <Code className="text-slate-400">{id}</Code>
    </span>
  )
}
