/** Small text helpers shared by the fake models, chunking and evaluation. */

/** About 4 characters per token for English and French: good enough for budgets. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have how i if in into is it its ' +
    'me my no not of on or our please so than that the their them then there these they this to was we were ' +
    'what when where which who why will with would you your about any some get got just also am im ive ' +
    'le la les un une des du de et est en au aux ce ces cette dans par pour pas que qui sur son sa ses mon ma ' +
    'mes je tu il elle nous vous ils elles ne se avec comment quoi quand ou où'
  ).split(' '),
);

/** Lowercase words without accents or stopwords, lightly stemmed (plural and -ing/-ed endings). */
export function tokenize(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .map(stem);
}

function stem(word: string): string {
  let stemmed = word;
  if (stemmed.length > 5 && stemmed.endsWith('ing')) stemmed = stemmed.slice(0, -3);
  else if (stemmed.length > 4 && stemmed.endsWith('ed')) stemmed = stemmed.slice(0, -2);
  else if (stemmed.length > 4 && stemmed.endsWith('ies')) stemmed = `${stemmed.slice(0, -3)}y`;
  else if (stemmed.length > 3 && stemmed.endsWith('s') && !stemmed.endsWith('ss')) stemmed = stemmed.slice(0, -1);
  // allocate / allocated / allocates / allocating all end up as "allocat".
  if (stemmed.length > 4 && stemmed.endsWith('e')) stemmed = stemmed.slice(0, -1);
  return stemmed;
}

/** Share of `query`'s distinct words found in `text` (0..1). */
export function overlap(query: string, text: string): number {
  const wanted = new Set(tokenize(query));
  if (!wanted.size) return 0;
  const present = new Set(tokenize(text));
  let hits = 0;
  for (const word of wanted) if (present.has(word)) hits++;
  return hits / wanted.size;
}

/** Sentences, keeping their final punctuation. */
export function sentences(text: string): string[] {
  return (text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
}
