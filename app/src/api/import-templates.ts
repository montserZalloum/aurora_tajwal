import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import type {
  ArchiveImportTemplateInput,
  CreateImportPreviewInput,
  CreateImportTemplateInput,
  ImportPreviewRow,
  ImportResult,
  ImportTemplateListResponse,
  ImportTemplateRow,
  ImportTemplateSampleInspection,
  InspectImportTemplateSampleInput,
  ListImportTemplatesQuery,
  UpdateImportTemplateInput,
} from '@tajwal/contracts'
import { api, type ApiError, type DownloadedFile } from './client'
import { qs, useAmbientClient } from './query-plumbing'

export type {
  ArchiveImportTemplateInput,
  CreateImportPreviewInput,
  CreateImportTemplateInput,
  ImportPreviewRow,
  ImportResult,
  ImportTemplateListResponse,
  ImportTemplateRow,
  ImportTemplateSampleInspection,
  InspectImportTemplateSampleInput,
  ListImportTemplatesQuery,
  UpdateImportTemplateInput,
} from '@tajwal/contracts'

const KEYS = {
  all: () => ['attendance-import-templates'] as const,
  list: (includeArchived: boolean) => ['attendance-import-templates', 'list', includeArchived] as const,
}

export function useImportTemplates(
  params: ListImportTemplatesQuery = {},
): UseQueryResult<ImportTemplateListResponse, ApiError> {
  const { client, hasProvider } = useAmbientClient()
  const query = qs({ include_archived: params.include_archived })
  return useQuery<ImportTemplateListResponse, ApiError>(
    {
      queryKey: KEYS.list(params.include_archived ?? false),
      queryFn: () => api.get<ImportTemplateListResponse>(`/import-templates${query}`),
      enabled: hasProvider,
    },
    client,
  )
}

export function useCreateImportTemplate(): UseMutationResult<ImportTemplateRow, ApiError, CreateImportTemplateInput> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (body: CreateImportTemplateInput) => api.post<ImportTemplateRow>('/import-templates', body),
      onSuccess: () => void client.invalidateQueries({ queryKey: KEYS.all() }),
    },
    client,
  )
}

export function useUpdateImportTemplate(): UseMutationResult<
  ImportTemplateRow,
  ApiError,
  { id: string; body: UpdateImportTemplateInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body: UpdateImportTemplateInput }) =>
        api.patch<ImportTemplateRow>(`/import-templates/${id}`, body),
      onSuccess: () => void client.invalidateQueries({ queryKey: KEYS.all() }),
    },
    client,
  )
}

export function useArchiveImportTemplate(): UseMutationResult<
  ImportTemplateRow,
  ApiError,
  { id: string; body?: ArchiveImportTemplateInput }
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: ({ id, body }: { id: string; body?: ArchiveImportTemplateInput }) =>
        api.post<ImportTemplateRow>(`/import-templates/${id}/archive`, body ?? {}),
      onSuccess: () => void client.invalidateQueries({ queryKey: KEYS.all() }),
    },
    client,
  )
}

export function useDownloadImportTemplateSample(): UseMutationResult<DownloadedFile, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    { mutationFn: (id: string) => api.getFile(`/import-templates/${id}/sample`) },
    client,
  )
}

export type InspectImportTemplateSampleRequest = InspectImportTemplateSampleInput & { file: File }

function sampleInspectionForm(input: InspectImportTemplateSampleRequest): FormData {
  const form = new FormData()
  form.set('file', input.file)
  form.set('file_type', input.file_type)
  form.set('has_header', String(input.has_header))
  form.set('header_row', String(input.header_row))
  if (input.delimiter !== undefined) form.set('delimiter', input.delimiter)
  if (input.sheet_name !== undefined) form.set('sheet_name', input.sheet_name)
  if (input.sheet_index !== undefined) form.set('sheet_index', String(input.sheet_index))
  return form
}

export function useInspectImportTemplateSample(): UseMutationResult<
  ImportTemplateSampleInspection,
  ApiError,
  InspectImportTemplateSampleRequest
> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: InspectImportTemplateSampleRequest) =>
        api.postMultipart<ImportTemplateSampleInspection>('/import-templates/inspect-sample', sampleInspectionForm(input)),
    },
    client,
  )
}

export type CreateImportPreviewRequest = CreateImportPreviewInput & { file: File }

function previewForm(input: CreateImportPreviewRequest): FormData {
  const form = new FormData()
  form.set('file', input.file)
  form.set('template_id', input.template_id)
  if (input.device_id !== undefined) form.set('device_id', input.device_id)
  if (input.site_id !== undefined) form.set('site_id', input.site_id)
  return form
}

export function useCreateImportPreview(): UseMutationResult<ImportPreviewRow, ApiError, CreateImportPreviewRequest> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (input: CreateImportPreviewRequest) =>
        api.postMultipart<ImportPreviewRow>('/import-previews', previewForm(input)),
    },
    client,
  )
}

export function useConfirmImportPreview(): UseMutationResult<ImportResult, ApiError, string> {
  const { client } = useAmbientClient()
  return useMutation(
    {
      mutationFn: (id: string) => api.post<ImportResult>(`/import-previews/${id}/confirm`, {}),
      onSuccess: () => void client.invalidateQueries({ queryKey: ['imports'] }),
    },
    client,
  )
}
