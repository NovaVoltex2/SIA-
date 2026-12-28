import type { CannedText } from './agent.graph.js';
import type { ChatLanguage } from './language.js';
import { CRISIS_GUIDANCE } from './safety.js';

/** Fixed assistant texts. `{name}` placeholders are filled from the values given. */
const TEXTS: Record<CannedText, Record<ChatLanguage, string>> = {
  crisis: CRISIS_GUIDANCE,
  clarify_category: {
    en: 'I would like to connect you with the right service. Could you tell me a little more about what is happening (for example housing, fees, health, harassment or safety)?',
    fr: "J'aimerais vous orienter vers le bon service. Pouvez-vous m'en dire un peu plus sur ce qui se passe (par exemple logement, frais, santé, harcèlement ou sécurité) ?",
  },
  no_provider: {
    en: 'I could not find a verified service taking new requests for this right now. You can file a request from the app and the student rights office will take it from there.',
    fr: "Je n'ai pas trouvé de service vérifié qui accepte de nouvelles demandes pour cela en ce moment. Vous pouvez déposer une demande depuis l'application : le bureau des droits des étudiants prendra le relais.",
  },
  offer_providers: {
    en: 'These verified services can help with {category}:\n{providers}\nIf you agree, I will write a short summary of your situation and share it with the service you choose. Nothing is shared without your consent. Do you want me to do that?',
    fr: 'Ces services vérifiés peuvent vous aider ({category}) :\n{providers}\nSi vous êtes d’accord, je rédigerai un court résumé de votre situation et le partagerai avec le service de votre choix. Rien n’est partagé sans votre consentement. Voulez-vous que je le fasse ?',
  },
  consent_declined: {
    en: 'Understood: nothing has been shared. You can ask me again at any time, or browse the directory of services in the app.',
    fr: "C'est noté : rien n'a été partagé. Vous pouvez me redemander à tout moment, ou consulter l'annuaire des services dans l'application.",
  },
  request_created_review: {
    en: 'I have filed your request {ref}. Because the topic is sensitive, a member of the student rights office will review the summary before it is shared with {provider}. You will be told when it is sent.',
    fr: "J'ai déposé votre demande {ref}. Comme le sujet est sensible, un membre du bureau des droits des étudiants relira le résumé avant qu'il soit partagé avec {provider}. Vous serez informé(e) de l'envoi.",
  },
  request_shared: {
    en: 'Your request {ref} has been shared with {provider}. You can follow it and message them from your requests in the app.',
    fr: 'Votre demande {ref} a été partagée avec {provider}. Vous pouvez la suivre et leur écrire depuis vos demandes dans l’application.',
  },
  approval_rejected: {
    en: 'Your request {ref} has not been shared with {provider} yet: the student rights office will follow up with you directly.',
    fr: "Votre demande {ref} n'a pas encore été partagée avec {provider} : le bureau des droits des étudiants reviendra vers vous directement.",
  },
};

export function cannedText(key: CannedText, language: ChatLanguage, values: Record<string, string> = {}): string {
  return TEXTS[key][language].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}
