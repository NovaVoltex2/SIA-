import { buildDocx, buildPdf } from '../support/documents.js';
import type { FixtureDocument } from './knowledge-docs.js';

/** The fixture document as file bytes. */
export function fixtureFile(doc: FixtureDocument): Buffer {
  switch (doc.contentType) {
    case 'application/pdf':
      return buildPdf(doc.content);
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return buildDocx(doc.content);
    case 'text/markdown':
      return Buffer.from(doc.content.map((line) => (line.startsWith('# ') ? `\n${line}\n` : line)).join('\n'));
  }
}
