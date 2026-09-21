import { Code } from './Num'

type Props = {
  byId: ReadonlyMap<string, string>
  id: string | undefined
  isPending?: boolean
  className?: string
}

/**
 * A resolved name, never the raw id. An absent reference is «—»; an id the loaded catalogue
 * does not know is a data-integrity signal, so it is the one place the id still shows.
 */
export function Name({ byId, id, isPending = false, className }: Props) {
  if (!id) return <span className={className}>—</span>
  if (isPending) return <span className={className}>…</span>

  const name = byId.get(id)
  if (name) return <span className={className}>{name}</span>

  return (
    <span className={className}>
      غير معروف <Code className="text-slate-400">{id}</Code>
    </span>
  )
}
