import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import type { KnowledgeContentType } from './knowledge.types.js';

/** A run of text with where it came from: a paragraph or heading, on a page, under a heading. */
export interface TextBlock {
  text: string;
  page?: number;
  /** True for a heading line itself. */
  isHeading?: boolean;
}

/** Thrown for documents we can't read; the message is safe to store and show to admins. */
export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

/** Text blocks of a PDF (one per paragraph, with its page), DOCX (with headings) or text/Markdown file. */
export async function extractText(data: Buffer, contentType: KnowledgeContentType): Promise<TextBlock[]> {
  let blocks: TextBlock[];
  switch (contentType) {
    case 'application/pdf':
      blocks = await extractPdf(data);
      break;
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      blocks = await extractDocx(data);
      break;
    case 'text/markdown':
    case 'text/plain':
      blocks = extractPlain(data.toString('utf8'), contentType === 'text/markdown');
      break;
  }
  blocks = blocks.map((block) => ({ ...block, text: clean(block.text) })).filter((block) => block.text);
  if (!blocks.length) {
    throw new ExtractionError('No text found in the document (scanned PDFs need OCR, which is not supported)');
  }
  return blocks;
}

async function extractPdf(data: Buffer): Promise<TextBlock[]> {
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const result = await parser.getText();
    return result.pages.flatMap((page) =>
      paragraphs(page.text).map((text) => ({ text, page: page.num })),
    );
  } catch {
    throw new ExtractionError('The PDF could not be read');
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

async function extractDocx(data: Buffer): Promise<TextBlock[]> {
  let html: string;
  try {
    ({ value: html } = await mammoth.convertToHtml({ buffer: data }));
  } catch {
    throw new ExtractionError('The DOCX file could not be read');
  }
  const blocks: TextBlock[] = [];
  for (const [, tag, inner] of html.matchAll(/<(h[1-6]|p|li|td|th)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const text = decodeEntities(inner.replace(/<[^>]+>/g, ' '));
    blocks.push({ text, ...(tag.startsWith('h') && { isHeading: true }) });
  }
  return blocks;
}

function extractPlain(text: string, markdown: boolean): TextBlock[] {
  return paragraphs(text).flatMap((paragraph) => {
    if (!markdown) return [{ text: paragraph }];
    // A heading line starts its own block, even when no blank line follows it.
    const result: TextBlock[] = [];
    let rest: string[] = [];
    for (const line of paragraph.split('\n')) {
      const heading = /^#{1,6}\s+(.*)$/.exec(line.trim());
      if (heading) {
        if (rest.length) result.push({ text: rest.join('\n') });
        rest = [];
        result.push({ text: heading[1], isHeading: true });
      } else rest.push(line);
    }
    if (rest.length) result.push({ text: rest.join('\n') });
    return result;
  });
}

/** Splits on blank lines; a page of PDF text without blank lines is one paragraph. */
function paragraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function clean(text: string): string {
  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}
