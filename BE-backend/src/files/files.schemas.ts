import { z } from 'zod';
import { ATTACHMENT_CONTENT_TYPES, MAX_ATTACHMENT_BYTES } from './files.types.js';

/** What the browser declares before uploading; the presigned PUT is signed for exactly this. */
export const uploadUrlSchema = z.strictObject({
  filename: z.string().trim().min(1).max(255),
  contentType: z.enum(ATTACHMENT_CONTENT_TYPES, {
    error: `must be one of: ${ATTACHMENT_CONTENT_TYPES.join(', ')}`,
  }),
  size: z
    .number()
    .int()
    .min(1, 'the file is empty')
    .max(MAX_ATTACHMENT_BYTES, `must be at most ${MAX_ATTACHMENT_BYTES} bytes`),
});
export type UploadUrlInput = z.infer<typeof uploadUrlSchema>;
