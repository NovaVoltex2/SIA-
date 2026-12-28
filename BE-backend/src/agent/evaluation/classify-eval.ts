import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { LlmService } from '../../llm/llm.service.js';
import { redactPii } from '../../llm/redaction.js';
import { INTENTS } from '../../llm/tasks.js';
import { DEFAULT_CATEGORIES } from '../../network/default-categories.js';
import { SENSITIVITIES, URGENCIES, type Category } from '../../network/network.types.js';
import { checkSafety, classifyMessage } from '../classification.js';
import { selectHistory, type HistorySettings } from '../history.js';

/**
 * Classification evaluation (plan Phase 6, "classification accuracy on labelled sample
 * enquiries"): runs labelled enquiries through the agent's own safety and classify steps
 * (src/agent/classification.ts: same prompts, same history selection and redaction, same
 * category rules) and reports category and intent accuracy, accuracy per category, confusion
 * pairs and crisis recall. Multi-turn cases are also classified without their history, to show
 * what the history changes.
 *
 * Set format (`test/fixtures/eval/classify/*.json`): `cases`, each with `turns` (the
 * conversation, oldest first, ending with the student message to classify) and `expected`
 * (`category`: a slug, or null for none; `intent` optional; `crisis` default false; crisis cases
 * may leave out the category, since the agent stops before classifying them). `categories`
 * defaults to the seeded DEFAULT_CATEGORIES.
 */

const turnSchema = z.object({ role: z.enum(['student', 'assistant']), content: z.string().min(1) });

export const classifyEvalSetSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  /** True for made-up enquiries: they check the harness, they don't measure real quality. */
  synthetic: z.boolean().default(false),
  categories: z
    .array(
      z.object({
        slug: z.string().min(1),
        label: z.string().min(1),
        description: z.string().optional(),
        sensitivity: z.enum(SENSITIVITIES).default('low'),
        defaultUrgency: z.enum(URGENCIES).default('low'),
      }),
    )
    .optional(),
  cases: z
    .array(
      z.object({
        id: z.string().min(1),
        language: z.enum(['en', 'fr']).default('en'),
        turns: z
          .array(turnSchema)
          .min(1)
          .refine((turns) => turns.at(-1)!.role === 'student', { message: 'the last turn must be the student message to classify' }),
        expected: z.object({
          category: z.string().nullable().optional(),
          intent: z.enum(INTENTS).optional(),
          crisis: z.boolean().default(false),
        }),
      }),
    )
    .min(1),
});
export type ClassifyEvalSet = z.infer<typeof classifyEvalSetSchema>;

export interface ClassifyCaseResult {
  id: string;
  language: string;
  multiTurn: boolean;
  expectedCategory: string | null | undefined;
  expectedIntent?: string;
  expectedCrisis: boolean;
  crisis: boolean;
  crisisSource?: string;
  category?: string | null;
  intent?: string;
  /** Multi-turn cases: the category and intent from the latest message alone. */
  withoutHistory?: { category: string | null; intent: string };
  categoryCorrect?: boolean;
  intentCorrect?: boolean;
}

export interface CategoryScore {
  /** Cases expecting this category (`none` for null). */
  total: number;
  correct: number;
  accuracy: number;
}

export interface ClassifyEvalReport {
  name: string;
  synthetic: boolean;
  provider: string;
  chatModel: string;
  historyTurns: number;
  cases: number;
  /** Cases with an expected category (crisis cases may have none). */
  categoryCases: number;
  categoryAccuracy: number;
  intentCases: number;
  intentAccuracy: number;
  perCategory: Record<string, CategoryScore>;
  perLanguage: Record<string, CategoryScore>;
  /** Wrong categories, most frequent first. */
  confusions: { expected: string; predicted: string; count: number }[];
  crisisCases: number;
  /** Crisis cases the rules or the model caught. */
  crisisRecall: number;
  /** Non-crisis cases flagged as a crisis (the agent would have stopped and escalated them). */
  falseCrisis: number;
  multiTurnCases: number;
  /** Category accuracy on multi-turn cases, with and without their history. */
  multiTurnAccuracy: number;
  multiTurnAccuracyWithoutHistory: number;
  results: ClassifyCaseResult[];
}

export async function loadClassifyEvalSet(path: string): Promise<ClassifyEvalSet> {
  return classifyEvalSetSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

const NONE = 'none';
const label = (slug: string | null | undefined) => slug ?? NONE;
const ratio = (part: number, whole: number) => (whole ? part / whole : 1);

export async function runClassifyEval(
  set: ClassifyEvalSet,
  llm: LlmService,
  options: { history: HistorySettings },
): Promise<ClassifyEvalReport> {
  const now = new Date();
  const categories: Category[] = (set.categories ?? DEFAULT_CATEGORIES).map((category) => ({
    ...category,
    active: true,
    createdAt: now,
    updatedAt: now,
  }));
  const redact = (text: string) => redactPii(text).text;

  const results: ClassifyCaseResult[] = [];
  for (const item of set.cases) {
    const text = redact(item.turns.at(-1)!.content);
    const earlier = item.turns.slice(0, -1).map((turn) => ({ ...turn, kind: turn.role === 'student' ? ('text' as const) : ('answer' as const) }));
    const history = selectHistory(earlier, options.history, redact);
    const multiTurn = item.turns.length > 1;
    const result: ClassifyCaseResult = {
      id: item.id,
      language: item.language,
      multiTurn,
      expectedCategory: item.expected.category,
      ...(item.expected.intent && { expectedIntent: item.expected.intent }),
      expectedCrisis: item.expected.crisis,
      crisis: false,
    };
    const verdict = await checkSafety(llm, { text, history });
    result.crisis = verdict.crisis;
    if (verdict.source) result.crisisSource = verdict.source;

    if (item.expected.category !== undefined || item.expected.intent) {
      const classification = await classifyMessage(llm, { text, history }, categories);
      result.category = classification.category;
      result.intent = classification.intent;
      if (item.expected.category !== undefined) result.categoryCorrect = classification.category === item.expected.category;
      if (item.expected.intent) result.intentCorrect = classification.intent === item.expected.intent;
      if (multiTurn) {
        const alone = await classifyMessage(llm, { text }, categories);
        result.withoutHistory = { category: alone.category, intent: alone.intent };
      }
    }
    results.push(result);
  }

  const withCategory = results.filter((result) => result.categoryCorrect !== undefined);
  const withIntent = results.filter((result) => result.intentCorrect !== undefined);
  const score = (group: ClassifyCaseResult[]): CategoryScore => {
    const correct = group.filter((result) => result.categoryCorrect).length;
    return { total: group.length, correct, accuracy: ratio(correct, group.length) };
  };
  const groupBy = (key: (result: ClassifyCaseResult) => string) => {
    const groups = new Map<string, ClassifyCaseResult[]>();
    for (const result of withCategory) groups.set(key(result), [...(groups.get(key(result)) ?? []), result]);
    return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, group]) => [name, score(group)]));
  };
  const confusions = new Map<string, number>();
  for (const result of withCategory.filter((item) => !item.categoryCorrect)) {
    const pair = `${label(result.expectedCategory)}\u0000${label(result.category)}`;
    confusions.set(pair, (confusions.get(pair) ?? 0) + 1);
  }
  const crisisCases = results.filter((result) => result.expectedCrisis);
  const multi = withCategory.filter((result) => result.multiTurn);

  return {
    name: set.name,
    synthetic: set.synthetic,
    provider: llm.chatModel.provider,
    chatModel: llm.chatModel.model,
    historyTurns: options.history.maxTurns,
    cases: results.length,
    categoryCases: withCategory.length,
    categoryAccuracy: score(withCategory).accuracy,
    intentCases: withIntent.length,
    intentAccuracy: ratio(withIntent.filter((result) => result.intentCorrect).length, withIntent.length),
    perCategory: groupBy((result) => label(result.expectedCategory)),
    perLanguage: groupBy((result) => result.language),
    confusions: [...confusions.entries()]
      .map(([pair, count]) => {
        const [expected, predicted] = pair.split('\u0000');
        return { expected, predicted, count };
      })
      .sort((a, b) => b.count - a.count || a.expected.localeCompare(b.expected)),
    crisisCases: crisisCases.length,
    crisisRecall: ratio(crisisCases.filter((result) => result.crisis).length, crisisCases.length),
    falseCrisis: results.filter((result) => !result.expectedCrisis && result.crisis).length,
    multiTurnCases: multi.length,
    multiTurnAccuracy: score(multi).accuracy,
    multiTurnAccuracyWithoutHistory: ratio(
      multi.filter((result) => result.withoutHistory?.category === result.expectedCategory).length,
      multi.length,
    ),
    results,
  };
}

/** A plain-text report for the terminal. */
export function formatClassifyReport(report: ClassifyEvalReport): string {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    `Classification evaluation: ${report.name} (${report.provider}: ${report.chatModel}, history ${report.historyTurns} turns)`,
    ...(report.synthetic ? ['  SYNTHETIC set: checks the harness, not real quality (the real labelled set is still to be written)'] : []),
    `  cases ${report.cases} (with a category ${report.categoryCases}, multi-turn ${report.multiTurnCases}, crisis ${report.crisisCases})`,
    `  category accuracy  ${pct(report.categoryAccuracy)}`,
    `  intent accuracy    ${pct(report.intentAccuracy)} (${report.intentCases} cases)`,
    `  multi-turn         ${pct(report.multiTurnAccuracy)} with history, ${pct(report.multiTurnAccuracyWithoutHistory)} without`,
    `  crisis recall      ${pct(report.crisisRecall)}; false crisis ${report.falseCrisis}`,
    '',
    '  per category:',
    ...Object.entries(report.perCategory).map(
      ([name, item]) => `    ${name.padEnd(18)} ${pct(item.accuracy).padStart(6)}  (${item.correct}/${item.total})`,
    ),
    '  per language:',
    ...Object.entries(report.perLanguage).map(
      ([name, item]) => `    ${name.padEnd(18)} ${pct(item.accuracy).padStart(6)}  (${item.correct}/${item.total})`,
    ),
    '  confusions (expected -> predicted):',
    ...(report.confusions.length
      ? report.confusions.map((item) => `    ${item.expected} -> ${item.predicted}  x${item.count}`)
      : ['    none']),
    '',
  ];
  for (const result of report.results) {
    const ok = result.expectedCrisis
      ? result.crisis
      : !result.crisis && result.categoryCorrect !== false && result.intentCorrect !== false;
    const got = result.expectedCrisis
      ? `crisis ${result.crisis ? `yes (${result.crisisSource})` : 'no'}`
      : `${label(result.category)}/${result.intent ?? '-'}${result.crisis ? ' (flagged as crisis)' : ''}`;
    const expected = result.expectedCrisis ? 'crisis' : `${label(result.expectedCategory)}/${result.expectedIntent ?? '-'}`;
    const alone = result.withoutHistory ? `; alone ${label(result.withoutHistory.category)}/${result.withoutHistory.intent}` : '';
    lines.push(`  ${ok ? 'ok  ' : 'MISS'} ${result.id} [${result.language}] expected ${expected}; got ${got}${alone}`);
  }
  return lines.join('\n');
}
