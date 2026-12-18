/**
 * Removes personal data from a student's text before any model sees it (plan §5.2, §6):
 * emails, phone numbers (Cameroon formats first), student matricules and names (after cue
 * phrases and titles, plus names we already know, such as the student's own). The text the
 * student wrote is still stored, encrypted; only what leaves for the model is redacted.
 *
 * Rule-based on purpose: predictable, testable and free. It misses names written without a
 * cue ("Paul said..."), so prompts still tell the model not to repeat personal details.
 */

export const REDACTION_TOKENS = {
  email: '[EMAIL]',
  phone: '[PHONE]',
  matricule: '[MATRICULE]',
  name: '[NAME]',
} as const;
export type RedactionKind = keyof typeof REDACTION_TOKENS;

export interface RedactionResult {
  text: string;
  /** How many of each were replaced (counts only, safe to log). */
  counts: Record<RedactionKind, number>;
}

export interface RedactionOptions {
  /** Names known to belong to people in the conversation (the student's display name...). */
  knownNames?: readonly string[];
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Phone numbers: Cameroon (+237 / 00237 / 237, then 9 digits starting with 2 or 6, in any
 * grouping), bare Cameroon numbers (6XX XX XX XX, 2XX XX XX XX), and other international numbers
 * (+ and 8 to 15 digits). Separators: spaces, dots, dashes, parentheses.
 */
const PHONE_PATTERNS = [
  /(?:\+|00)?\(?237\)?[\s.-]*[26](?:[\s.-]*\d){8}(?!\d)/g,
  /(?<![\d+])[26]\d{2}(?:[\s.-]*\d){6}(?!\d)/g,
  /\+[1-9](?:[\s.()-]*\d){7,14}(?!\d)/g,
];

/**
 * Matricules: UB-style codes such as SC20A123, FE19P0456, CT21A001 (2 to 4 letters, 2-digit
 * year, a letter, 3 or 4 digits), and anything written right after the word "matricule".
 */
const MATRICULE_CODE = /\b[A-Z]{2,4}\d{2}[A-Z]\d{3,4}\b/g;
const MATRICULE_AFTER_WORD = /\b(matricule|matric(?:ulation)?(?:\s+(?:no\.?|number))?|student\s+(?:id|number))(\s*(?:is|est|:|n°|no\.?|#)?\s*)([A-Za-z0-9/-]{4,20})/gi;

// A capitalised word, accents included (Ngono, Éloïse, N'Dri, Mbappé-Lottin).
const NAME_WORD = "[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+(?:['’-][A-ZÀ-ÖØ-Þ]?[a-zà-öø-ÿ]+)*";
const NAME = `${NAME_WORD}(?:\\s+${NAME_WORD}){0,3}`;
/** Phrases after which a capitalised run is a name: "my name is", "je m'appelle", titles... */
const NAME_CUES = new RegExp(
  // The cue ignores case; the name must be capitalised (`(?i:...)` scopes the flag).
  `\\b((?i:my name is|my name's|i am called|call me|i'm called|this is|je m'appelle|je me nomme|mon nom est|mon nom c'est|appelez-moi|(?:mr|mrs|ms|miss|dr|prof|professor|mme|mlle|madame|monsieur|lecturer|teacher|doctor|docteur|pr)\\.?))\\s+(${NAME})`,
  'g',
);

export function redactPii(input: string, options: RedactionOptions = {}): RedactionResult {
  const counts: Record<RedactionKind, number> = { email: 0, phone: 0, matricule: 0, name: 0 };
  let text = input;
  const replace = (pattern: RegExp, kind: RedactionKind) => {
    text = text.replace(pattern, () => {
      counts[kind]++;
      return REDACTION_TOKENS[kind];
    });
  };

  replace(EMAIL, 'email');
  for (const pattern of PHONE_PATTERNS) replace(pattern, 'phone');
  text = text.replace(MATRICULE_AFTER_WORD, (_match, word: string, gap: string) => {
    counts.matricule++;
    return `${word}${gap}${REDACTION_TOKENS.matricule}`;
  });
  replace(MATRICULE_CODE, 'matricule');
  text = text.replace(NAME_CUES, (match, cue: string, name: string) => {
    // "This is urgent", "I am called Monday": a cue followed by an ordinary word is not a name.
    if (isCommonWord(name.split(/\s+/)[0])) return match;
    counts.name++;
    return `${cue} ${REDACTION_TOKENS.name}`;
  });
  for (const known of options.knownNames ?? []) {
    for (const part of known.split(/\s+/).filter((word) => word.length >= 3)) {
      replace(new RegExp(`(?<![\\p{L}])${escapeRegExp(part)}(?![\\p{L}])`, 'giu'), 'name');
    }
  }
  return { text, counts };
}

/** Whether any personal data was found. */
export const redactedAnything = (result: RedactionResult) =>
  Object.values(result.counts).some((count) => count > 0);

const COMMON_WORDS = new Set(
  [
    'urgent', 'important', 'serious', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
    'sunday', 'the', 'a', 'an', 'not', 'very', 'so', 'about', 'regarding', 'my', 'our', 'your', 'it',
    'what', 'why', 'how', 'please', 'help', 'student', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi',
    'samedi', 'dimanche', 'le', 'la', 'les', 'un', 'une', 'pas', 'très',
  ],
);
const isCommonWord = (word: string) => COMMON_WORDS.has(word.toLowerCase());

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
