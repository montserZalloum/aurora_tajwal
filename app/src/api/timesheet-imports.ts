import { useMutation } from '@tanstack/react-query'
import type {
  MapTimesheetImportInput,
  TimesheetImportHeader,
  TimesheetImportPreview,
  TimesheetImportResult,
  UploadTimesheetImportInput,
} from '@tajwal/contracts'
import { api } from './client'
import { useAmbientClient } from './query-plumbing'

export function useUploadTimesheetImport() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: UploadTimesheetImportInput & { file: File }) => {
        const form = new FormData()
        form.append('file', input.file)
        form.append('default_reason_code_id', input.default_reason_code_id)
        if (input.default_note?.trim()) form.append('default_note', input.default_note.trim())
        return api.postMultipart<TimesheetImportHeader>('/attendance/timesheet-imports', form)
      },
    },
    client,
  )
}

export function usePreviewTimesheetImport() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: { id: string } & MapTimesheetImportInput) =>
        api.put<TimesheetImportPreview>(`/attendance/timesheet-imports/${encodeURIComponent(input.id)}/preview`, {
          mapping: input.mapping,
        }),
    },
    client,
  )
}

export function useConfirmTimesheetImport() {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) =>
        api.post<TimesheetImportResult>(`/attendance/timesheet-imports/${encodeURIComponent(id)}/confirm`, {}),
    },
    client,
  )
}
