import { NotFoundException } from '@nestjs/common'
import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import type { UploadedFile } from './index.js'

/**
 * The two things every controller in this directory needs and neither of them belongs in
 * four copies.
 *
 * `MultipartPart` is declared structurally rather than as `Express.Multer.File`: multer
 * ships inside `@nestjs/platform-express` and `@types/multer` is not a dependency of this
 * workspace, so naming the global type would add one for four fields. These four are all
 * the upload path reads.
 */
export type MultipartPart = {
  buffer: Buffer
  mimetype: string
  originalname?: string
  size: number
}

/**
 * The bytes half of the upload, as the `ObjectStore` port wants it. A missing part is a
 * 422 and not a crash: the endpoint is multipart, and a client that posted JSON to it has
 * made an ordinary mistake with an ordinary remedy.
 *
 * The `Uint8Array` is a VIEW over multer's Buffer and not a copy — a 10 MB ceiling makes
 * that affordable, and copying would double the peak for no benefit; nothing downstream
 * mutates it.
 */
export function multipartPart(part: MultipartPart | undefined): UploadedFile {
  if (!part) {
    throw new DomainError({
      code: DOMAIN_ERROR_CODES.ValidationFailed,
      status: 422,
      messageAr: 'لم يصل ملف مع الطلب',
      messageEn: 'this endpoint is multipart and carried no file part named "file"',
      details: {
        fields: [
          {
            path: 'file',
            code: 'required',
            message_en: 'a multipart part named "file" is required',
            message_ar: 'الملف مطلوب',
          },
        ],
      },
    })
  }
  return {
    bytes: new Uint8Array(part.buffer.buffer, part.buffer.byteOffset, part.buffer.byteLength),
    // The PART's own header. A client-declared type is a claim; the stored object is the
    // fact, and `assertUploadable` reads this one.
    contentType: part.mimetype,
    originalName: part.originalname ?? null,
  }
}

/**
 * The repositories throw `… does not exist` for a row that is not there — the same shape
 * `person.controller.ts` translates, and translated the same way here so a 404 is a 404
 * on every route in this module.
 */
export function notFound(error: unknown): never {
  if (error instanceof Error && error.message.includes('does not exist')) {
    throw new NotFoundException(error.message)
  }
  throw error
}
