import type { ChatLanguage } from './language.js';

/**
 * Crisis routing (plan §5.2 `safety_check`): keyword rules first (instant, offline, never miss
 * the obvious), then a model check for phrasing the rules don't know. Either one stops all
 * automation: the student gets emergency guidance and the case is escalated to people.
 */

export type CrisisReason = 'self_harm' | 'violence' | 'sexual_violence' | 'medical' | 'danger';

const RULES: [CrisisReason, RegExp][] = [
  ['self_harm', /\b(kill(ing)? myself|suicid(e|al)|end (my|this) life|take my (own )?life|want(ed)? to die|don'?t want to (live|be alive)|hurt(ing)? myself|self[- ]harm|cut(ting)? myself|overdose)\b/i],
  ['self_harm', /\b(me suicider|(je vais|je veux|envie de) me tuer|mettre fin à (ma|mes) (vie|jours)|envie de mourir|veux mourir|me faire du mal|m'automutiler)\b/i],
  ['violence', /\b(going to (kill|hurt|beat) me|threaten(ed|s|ing)? to kill|has a (gun|knife|weapon)|beating me|attack(ed|ing) me (now|right now))\b/i],
  ['violence', /\b(va me tuer|menace de (me )?tuer|il a (un|une) (arme|couteau|pistolet)|me frappe)\b/i],
  ['sexual_violence', /\b(rap(ed|ing)|sexually assault(ed)?|forced me to have sex)\b/i],
  ['sexual_violence', /\b(viol(ée|é)?|agress(ée|é) sexuellement|abus(ée|é) sexuellement)\b/i],
  ['medical', /\b(can'?t breathe|unconscious|bleeding (heavily|a lot)|chest pain|seizure|poisoned)\b/i],
  ['medical', /\b(je n'arrive pas à respirer|inconscient(e)?|saigne beaucoup|douleur à la poitrine|empoisonn(é|ée))\b/i],
  ['danger', /\b(in danger (right )?now|someone is following me|kidnapp(ed|ing)|trapped)\b/i],
  ['danger', /\b(en danger|quelqu'un me suit|kidnapp(é|ée)|enlev(é|ée)|séquestr(é|ée))\b/i],
];

export interface SafetyVerdict {
  crisis: boolean;
  /** A CrisisReason from the rules, or the model's own word. */
  reason?: string;
  /** Which check caught it. */
  source?: 'rules' | 'model';
}

/** The keyword rules alone. */
export function detectCrisis(text: string): SafetyVerdict {
  for (const [reason, pattern] of RULES) {
    if (pattern.test(text)) return { crisis: true, reason, source: 'rules' };
  }
  return { crisis: false };
}

/**
 * What the student is told. The numbers are Cameroon's public emergency lines; the campus
 * contacts must be confirmed and completed by the institution before go-live.
 */
export const CRISIS_GUIDANCE: Record<ChatLanguage, string> = {
  en: [
    'I am really sorry you are going through this. Your safety comes first.',
    'If you are in immediate danger, call emergency services now: Police 117, Gendarmerie 113, Fire and rescue 118, Medical emergency (SAMU) 119.',
    'If you can, go to a safe place and stay with someone you trust.',
    'I have alerted the university support team (a rights officer) so a person can reach out to you. You can also go to the campus health centre or the counselling unit.',
    'I will not continue automatically on this: a person will take it from here.',
  ].join('\n'),
  fr: [
    'Je suis vraiment désolé que vous viviez cela. Votre sécurité passe avant tout.',
    'Si vous êtes en danger immédiat, appelez les secours maintenant : Police 117, Gendarmerie 113, Sapeurs-pompiers 118, Urgences médicales (SAMU) 119.',
    "Si vous le pouvez, rendez-vous dans un lieu sûr et restez avec une personne de confiance.",
    "J'ai alerté l'équipe d'accompagnement de l'université (un responsable des droits) afin qu'une personne vous contacte. Vous pouvez aussi vous rendre au centre de santé du campus ou au service de conseil.",
    "Je ne poursuivrai pas automatiquement : une personne prend le relais.",
  ].join('\n'),
};
