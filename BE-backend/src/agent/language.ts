export type ChatLanguage = 'en' | 'fr';

const FRENCH = new Set(
  "je j'ai suis mon ma mes le la les un une des du de et est pas pour dans avec sur qui que quoi comment pourquoi bonjour merci aide besoin veux peux être avoir faire université frais logement à où ça c'est".split(
    ' ',
  ),
);
const ENGLISH = new Set(
  'i i\'m my me the a an and is are not for in with on who what how why hello thanks help need want can be have do university fees housing where it\'s'.split(' '),
);

/** English or French, by which language's common words dominate (English when unsure). */
export function detectLanguage(text: string): ChatLanguage {
  const words = text.toLowerCase().split(/[^a-zàâçéèêëîïôûùüÿœ']+/).filter(Boolean);
  let fr = 0;
  let en = 0;
  for (const word of words) {
    if (FRENCH.has(word)) fr++;
    if (ENGLISH.has(word)) en++;
  }
  return fr > en ? 'fr' : 'en';
}
