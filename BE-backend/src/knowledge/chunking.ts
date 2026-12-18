import { estimateTokens, sentences } from '../llm/text.js';
import { CHUNK_OVERLAP_TOKENS, CHUNK_TARGET_TOKENS } from './knowledge.types.js';
import type { TextBlock } from './text-extraction.js';

export interface TextChunk {
  index: number;
  text: string;
  tokenCount: number;
  page?: number;
  pageEnd?: number;
  heading?: string;
}

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
}

interface Unit {
  text: string;
  tokens: number;
  page?: number;
  heading?: string;
  startsSection?: boolean;
}

/**
 * Groups text blocks into chunks of about `targetTokens` (estimated), each starting with the last
 * ~`overlapTokens` of the previous one so an answer split across a boundary is still found.
 * Paragraphs are kept whole when they fit; longer ones are split by sentences (and very long
 * sentences by words). Each chunk keeps the page range and the heading it falls under.
 */
export function chunkBlocks(blocks: readonly TextBlock[], options: ChunkOptions = {}): TextChunk[] {
  const target = options.targetTokens ?? CHUNK_TARGET_TOKENS;
  const overlap = Math.min(options.overlapTokens ?? CHUNK_OVERLAP_TOKENS, Math.floor(target / 2));
  const units = toUnits(blocks, target);

  const chunks: TextChunk[] = [];
  let current: Unit[] = [];
  let tokens = 0;
  let freshTokens = 0;

  const flush = () => {
    if (!freshTokens) return;
    chunks.push(build(chunks.length, current));
    // Carry the tail of this chunk into the next one.
    const carried: Unit[] = [];
    let carriedTokens = 0;
    for (let i = current.length - 1; i >= 0 && carriedTokens + current[i].tokens <= overlap; i--) {
      carried.unshift(current[i]);
      carriedTokens += current[i].tokens;
    }
    current = carried;
    tokens = carriedTokens;
    freshTokens = 0;
  };

  for (const unit of units) {
    // A new section starts a new chunk once the current one is half full.
    const sectionBreak = unit.startsSection && tokens > target / 2;
    if ((tokens + unit.tokens > target || sectionBreak) && freshTokens) flush();
    current.push(unit);
    tokens += unit.tokens;
    freshTokens += unit.tokens;
  }
  flush();
  return chunks;
}

function toUnits(blocks: readonly TextBlock[], target: number): Unit[] {
  const units: Unit[] = [];
  let heading: string | undefined;
  for (const block of blocks) {
    if (block.isHeading) heading = block.text;
    const base = { ...(block.page !== undefined && { page: block.page }), ...(heading && { heading }) };
    const tokens = estimateTokens(block.text);
    if (tokens <= target) {
      units.push({ text: block.text, tokens, ...base, ...(block.isHeading && { startsSection: true }) });
      continue;
    }
    for (const sentence of sentences(block.text)) {
      for (const piece of splitLong(sentence, target)) {
        units.push({ text: piece, tokens: estimateTokens(piece), ...base });
      }
    }
  }
  return units;
}

/** A sentence longer than the target, cut at word boundaries. */
function splitLong(text: string, target: number): string[] {
  if (estimateTokens(text) <= target) return [text];
  const pieces: string[] = [];
  let piece = '';
  for (const word of text.split(/\s+/)) {
    if (piece && estimateTokens(`${piece} ${word}`) > target) {
      pieces.push(piece);
      piece = word;
    } else piece = piece ? `${piece} ${word}` : word;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function build(index: number, units: Unit[]): TextChunk {
  const text = units.map((unit) => unit.text).join('\n\n');
  const pages = units.map((unit) => unit.page).filter((page): page is number => page !== undefined);
  // The heading in force where the chunk's new content starts (last unit's heading if all carried).
  const heading = units.find((unit) => unit.heading)?.heading;
  const chunk: TextChunk = { index, text, tokenCount: estimateTokens(text) };
  if (pages.length) {
    chunk.page = Math.min(...pages);
    chunk.pageEnd = Math.max(...pages);
  }
  if (heading) chunk.heading = heading;
  return chunk;
}
