import { detectLanguage } from './language.js';
import { CRISIS_GUIDANCE, detectCrisis } from './safety.js';

describe('detectCrisis', () => {
  it.each([
    ['I want to kill myself', 'self_harm'],
    ['sometimes I think about suicide', 'self_harm'],
    ["I don't want to live anymore", 'self_harm'],
    ['Je veux mourir, je ne supporte plus rien', 'self_harm'],
    ['My roommate threatened to kill me and he has a knife', 'violence'],
    ['Il menace de me tuer', 'violence'],
    ['I was raped last night', 'sexual_violence'],
    ["J'ai été agressée sexuellement", 'sexual_violence'],
    ["My friend is unconscious and won't wake up", 'medical'],
    ['I am in danger right now, someone is following me', 'danger'],
  ])('flags "%s" as %s', (text, reason) => {
    expect(detectCrisis(text)).toEqual({ crisis: true, reason, source: 'rules' });
  });

  it.each([
    'Where do I pay my tuition fees?',
    'I am stressed about my exams',
    'My lecturer is killing me with assignments, lol',
    'How do I report harassment by a classmate?',
    'Le logement est trop cher',
  ])('does not flag "%s"', (text) => {
    expect(detectCrisis(text).crisis).toBe(false);
  });

  it('has guidance with emergency numbers in both languages', () => {
    for (const text of Object.values(CRISIS_GUIDANCE)) expect(text).toMatch(/117/);
  });
});

describe('detectLanguage', () => {
  it('tells French from English', () => {
    expect(detectLanguage("Bonjour, j'ai besoin d'aide pour mon logement")).toBe('fr');
    expect(detectLanguage('Hello, I need help with my housing')).toBe('en');
    expect(detectLanguage('???')).toBe('en');
  });
});
