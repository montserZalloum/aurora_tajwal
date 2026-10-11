import type { Dispatch, SetStateAction } from 'react'
import { Plus, X } from 'lucide-react'
import { Badge } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Checkbox, Input, Select } from '../../ui/Field'
import { TESTIDS } from '../../testids'

export type TierDraft = {
  sequence: number
  fromDay: number
  toDay: number | null
  pct: string
  conditionKind: string
  evidenceRequired: boolean
}

export const KNOWN_CONDITIONS: { value: string; label: string }[] = [
  { value: 'none', label: 'بلا شرط' },
  { value: 'hospitalised', label: 'دخول مستشفى' },
  { value: 'medical_committee', label: 'قرار لجنة طبية' },
]

type Props = {
  tiers: TierDraft[]
  setTiers: Dispatch<SetStateAction<TierDraft[]>>
  scope: 'create' | 'edit'
}

export function LeaveTierEditor({ tiers, setTiers, scope }: Props) {
  const prefix = scope === 'create' ? 'a7-create-tier' : 'a7-tier'
  const addId = scope === 'create' ? 'a7-create-add-tier' : 'a7-add-tier'

  function update(sequence: number, patch: Partial<TierDraft>) {
    setTiers((prev) => prev.map((row) => (row.sequence === sequence ? { ...row, ...patch } : row)))
  }

  function add() {
    setTiers((prev) => {
      const last = prev.at(-1)
      if (!last) return [initialTier()]
      const nextFrom = last.toDay === null ? last.fromDay + 14 : last.toDay + 1
      const next = { ...initialTier(), sequence: last.sequence + 1, fromDay: nextFrom }
      return [
        ...prev.slice(0, -1),
        ...(last.toDay === null ? [{ ...last, toDay: nextFrom - 1 }] : [last]),
        next,
      ]
    })
  }

  function remove(sequence: number) {
    setTiers((prev) => prev.filter((row) => row.sequence !== sequence).map((row, index) => ({ ...row, sequence: index + 1 })))
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700">شرائح الإجازة</span>
        <Button data-testid={addId} variant="ghost" icon={<Plus className="w-3.5 h-3.5" />} onClick={add}>
          إضافة شريحة
        </Button>
      </div>
      {tiers.length === 0 ? (
        <div className="text-center py-4 text-xs text-slate-500">أضف شريحة واحدة على الأقل لإكمال نوع الإجازة.</div>
      ) : (
        <div className="overflow-x-auto">
          <table
            data-testid={scope === 'create' ? TESTIDS.a7.createTierTable : undefined}
            className="w-full text-xs border-collapse"
          >
            <thead>
              <tr className="bg-slate-50 text-[10px] text-slate-600 border-b border-slate-200">
                <th className="p-2 text-right font-semibold">تسلسل</th>
                <th className="p-2 text-right font-semibold">من يوم</th>
                <th className="p-2 text-right font-semibold">إلى يوم</th>
                <th className="p-2 text-right font-semibold">النسبة</th>
                <th className="p-2 text-right font-semibold">الشرط</th>
                <th className="p-2 text-right font-semibold">المستند المساند</th>
                <th className="p-2 w-8" />
              </tr>
            </thead>
            <tbody>
              {tiers.map((row) => {
                const conditions = KNOWN_CONDITIONS.some((condition) => condition.value === row.conditionKind)
                  ? KNOWN_CONDITIONS
                  : [{ value: row.conditionKind, label: row.conditionKind }, ...KNOWN_CONDITIONS]
                return (
                  <tr key={row.sequence} className="border-b border-slate-100 hover:bg-slate-50/60">
                    <td className="p-2 num font-bold text-slate-500">{row.sequence}</td>
                    <td className="p-2">
                      <Input
                        data-testid={scope === 'edit' ? 'a7-tier-from' : `${prefix}-from`}
                        numeric type="number" value={row.fromDay}
                        onChange={(e) => update(row.sequence, { fromDay: Number(e.target.value) })}
                        className="w-16"
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        data-testid={scope === 'edit' ? 'a7-tier-to' : `${prefix}-to`}
                        numeric type="number" value={row.toDay ?? ''} placeholder="مفتوح"
                        onChange={(e) => update(row.sequence, { toDay: e.target.value ? Number(e.target.value) : null })}
                        className="w-16"
                      />
                    </td>
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        <Input
                          data-testid={scope === 'edit' ? 'a7-tier-percentage' : `${prefix}-percentage`}
                          numeric type="number" min="0" max="100" step="0.01" value={row.pct}
                          onChange={(e) => update(row.sequence, { pct: e.target.value })}
                          className="w-20"
                        />
                        <span className="text-[10px] text-slate-400">%</span>
                      </div>
                    </td>
                    <td className="p-2">
                      <Select
                        data-testid={scope === 'edit' ? 'a7-tier-condition' : `${prefix}-condition`}
                        value={row.conditionKind}
                        onChange={(e) => update(row.sequence, { conditionKind: e.target.value })}
                        className="text-[11px] w-36"
                      >
                        {conditions.map((condition) => (
                          <option key={condition.value} value={condition.value}>{condition.label}</option>
                        ))}
                      </Select>
                      {row.conditionKind !== 'none' && (
                        <Badge tone="purple" className="mt-1">
                          {KNOWN_CONDITIONS.find((condition) => condition.value === row.conditionKind)?.label ?? '—'}
                        </Badge>
                      )}
                    </td>
                    <td className="p-2">
                      <Checkbox
                        data-testid={scope === 'edit' ? 'a7-tier-evidence' : `${prefix}-evidence`}
                        checked={row.evidenceRequired}
                        onChange={(e) => update(row.sequence, { evidenceRequired: e.target.checked })}
                        label="مستند مطلوب"
                      />
                    </td>
                    <td className="p-2">
                      <IconButton
                        data-testid={scope === 'edit' ? 'a7-tier-remove' : `${prefix}-remove`}
                        icon={<X className="w-3.5 h-3.5" />}
                        onClick={() => remove(row.sequence)}
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export function initialTier(): TierDraft {
  return { sequence: 1, fromDay: 1, toDay: null, pct: '100.00', conditionKind: 'none', evidenceRequired: true }
}
