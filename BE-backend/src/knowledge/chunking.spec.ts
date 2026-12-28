import { chunkBlocks } from './chunking.js';

const words = (n: number, word = 'lorem') => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ');

describe('chunkBlocks', () => {
  it('keeps a short document in one chunk with its page range and heading', () => {
    const chunks = chunkBlocks([
      { text: 'Fees', isHeading: true, page: 1 },
      { text: 'Tuition is paid at the bursary.', page: 1 },
      { text: 'Late payment has a penalty.', page: 2 },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ index: 0, page: 1, pageEnd: 2, heading: 'Fees' });
    expect(chunks[0].text).toBe('Fees\n\nTuition is paid at the bursary.\n\nLate payment has a penalty.');
  });

  it('splits near the target size and overlaps consecutive chunks', () => {
    const blocks = Array.from({ length: 30 }, (_, i) => ({ text: `Paragraph ${i}. ${words(40, `p${i}w`)}.` }));
    const chunks = chunkBlocks(blocks, { targetTokens: 200, overlapTokens: 90 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(200 + 10);
    // The last paragraph of a chunk opens the next one.
    for (let i = 1; i < chunks.length; i++) {
      const previousLast = chunks[i - 1].text.split('\n\n').at(-1)!;
      expect(chunks[i].text.startsWith(previousLast)).toBe(true);
    }
    // Every paragraph is somewhere.
    const all = chunks.map((chunk) => chunk.text).join('\n');
    for (let i = 0; i < 30; i++) expect(all).toContain(`Paragraph ${i}.`);
  });

  it('splits a paragraph longer than the target by sentences, then by words', () => {
    const long = Array.from({ length: 20 }, (_, i) => `Sentence ${i} ${words(20)}.`).join(' ');
    const chunks = chunkBlocks([{ text: long }, { text: words(400, 'x') }], { targetTokens: 120, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(4);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(125);
  });

  it('tracks the heading each chunk falls under', () => {
    const chunks = chunkBlocks(
      [
        { text: 'Housing', isHeading: true },
        { text: words(150, 'h') },
        { text: 'Counselling', isHeading: true },
        { text: words(150, 'c') },
      ],
      { targetTokens: 220, overlapTokens: 0 },
    );
    expect(chunks.map((chunk) => chunk.heading)).toEqual(['Housing', 'Counselling']);
    expect(chunks[1].text.startsWith('Counselling')).toBe(true);
  });

  it('returns nothing for no blocks', () => {
    expect(chunkBlocks([])).toEqual([]);
  });
});
