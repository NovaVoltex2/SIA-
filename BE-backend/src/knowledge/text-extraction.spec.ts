import { buildDocx, buildPdf } from '../../test/support/documents.js';
import { ExtractionError, extractText } from './text-extraction.js';

describe('extractText', () => {
  it('reads a PDF page by page', async () => {
    const blocks = await extractText(buildPdf(['First page text', 'Second page text']), 'application/pdf');
    expect(blocks).toEqual([
      { text: 'First page text', page: 1 },
      { text: 'Second page text', page: 2 },
    ]);
  });

  it('reads a DOCX with its headings', async () => {
    const blocks = await extractText(
      buildDocx(['# Housing rules', 'Hostel fees are due in October.', 'Visitors leave by 10 pm & sign in.']),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(blocks).toEqual([
      { text: 'Housing rules', isHeading: true },
      { text: 'Hostel fees are due in October.' },
      { text: 'Visitors leave by 10 pm & sign in.' },
    ]);
  });

  it('reads Markdown headings and plain-text paragraphs', async () => {
    const markdown = Buffer.from('# Fees\nPay at the bursary.\n\n## Deadlines\n\nBy 30 October.');
    expect(await extractText(markdown, 'text/markdown')).toEqual([
      { text: 'Fees', isHeading: true },
      { text: 'Pay at the bursary.' },
      { text: 'Deadlines', isHeading: true },
      { text: 'By 30 October.' },
    ]);
    expect(await extractText(Buffer.from('One.\n\n\nTwo   words.'), 'text/plain')).toEqual([
      { text: 'One.' },
      { text: 'Two words.' },
    ]);
  });

  it('refuses empty and unreadable files with a safe message', async () => {
    await expect(extractText(Buffer.from('  \n '), 'text/plain')).rejects.toBeInstanceOf(ExtractionError);
    await expect(extractText(Buffer.from('%PDF-1.4 garbage'), 'application/pdf')).rejects.toThrow(/could not be read/);
    await expect(
      extractText(Buffer.from('PK nope'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ).rejects.toThrow(/could not be read/);
  });
});
