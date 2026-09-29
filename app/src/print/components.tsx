import { fmtDateTime } from '../lib/format'
import { Code, Num } from '../ui/Num'
import type { PrintPayload } from './types'

export function PrintHeader({ payload }: { payload: PrintPayload }) {
  const title = payload.layout?.title_ar ?? payload.info.template_name_ar
  return (
    <header className="mb-4 border-b-2 border-slate-700 pb-3">
      {/* The template's Arabic name is the report's identity; the raw template key is internal jargon. */}
      <p className="text-[10px] font-semibold text-slate-500">تقرير تاجوال · {payload.info.template_name_ar}</p>
      <h1 className="mt-1 text-xl font-bold text-slate-900">{title}</h1>
      <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-1.5 text-[10px] sm:grid-cols-4">
        <div>
          <dt className="text-slate-500">معرّف التشغيل</dt>
          {/* A-25: run id and generation time are volatile; the exporter blanks this band so the
              rasterised baseline is deterministic (the unique run id otherwise differs each render). */}
          <dd data-volatile><Code>{payload.info.id}</Code></dd>
        </div>
        <div>
          <dt className="text-slate-500">إصدار القالب</dt>
          <dd><Num value={String(payload.info.template_version)} kind="int" /></dd>
        </div>
        <div>
          <dt className="text-slate-500">وقت الإنشاء (بتوقيت عمّان)</dt>
          <dd data-volatile><Code>{fmtDateTime(payload.info.generated_at)}</Code></dd>
        </div>
        {payload.info.period_ref && (
          <div>
            <dt className="text-slate-500">الفترة</dt>
            <dd><Code>{payload.info.period_ref}</Code></dd>
          </div>
        )}
      </dl>
    </header>
  )
}

export function PrintShell({ payload, children }: { payload: PrintPayload; children: React.ReactNode }) {
  // W3-5: the calendar strip is always landscape, whatever the payload's column count says.
  const orientation = payload.kind === 'calendar'
    ? 'landscape'
    : payload.layout?.orientation ?? (payload.columns.length > 6 ? 'landscape' : 'portrait')
  return (
    <main
      data-print-page
      data-orientation={orientation}
      className="print-document mx-auto min-h-screen max-w-[1100px] bg-white p-5 text-slate-900"
      dir="rtl"
    >
      <PrintHeader payload={payload} />
      {children}
      <footer className="mt-5 border-t border-slate-200 pt-2 text-[9px] text-slate-500">
        <span>عدد الصفوف في التقرير: </span><Num value={String(payload.total_row_count)} kind="int" />
      </footer>
    </main>
  )
}
