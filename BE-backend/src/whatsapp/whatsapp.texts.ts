/**
 * SIA's fixed WhatsApp texts, English then French (Cameroon is bilingual). They never repeat
 * what the student wrote and never contain case details: anyone holding the phone can read them.
 * Emergency numbers are deliberately not hard-coded: add the institution's verified numbers here.
 */

const where = (webAppUrl?: string) => webAppUrl ?? 'the SIA web app';
const ou = (webAppUrl?: string) => webAppUrl ?? "l'application web SIA";

export const WhatsAppTexts = {
  /** An unknown number wrote. */
  onboarding: (webAppUrl?: string) =>
    [
      'Hello, this is SIA (Student Intelligence & Assistance).',
      `To use SIA on WhatsApp, link this number to your account: sign in at ${where(webAppUrl)}, open your profile, choose "Link WhatsApp", then send here: LINK 123456 (with your code).`,
      'If you are in immediate danger, contact the emergency services or campus security now.',
      '',
      "Bonjour, ici SIA (Student Intelligence & Assistance).",
      `Pour utiliser SIA sur WhatsApp, liez ce numéro à votre compte : connectez-vous sur ${ou(webAppUrl)}, ouvrez votre profil, choisissez « Lier WhatsApp », puis envoyez ici : LIER 123456 (avec votre code).`,
      'En cas de danger immédiat, contactez maintenant les secours ou la sécurité du campus.',
    ].join('\n'),

  linked: () =>
    [
      'This WhatsApp number is now linked to your SIA account. You can write to us here.',
      '',
      'Ce numéro WhatsApp est maintenant lié à votre compte SIA. Vous pouvez nous écrire ici.',
    ].join('\n'),

  invalidCode: () =>
    [
      'This code is not valid or has expired. Ask for a new one in the SIA web app (it works for 10 minutes), then send: LINK 123456',
      '',
      "Ce code n'est pas valide ou a expiré. Demandez-en un nouveau dans l'application web SIA (valable 10 minutes), puis envoyez : LIER 123456",
    ].join('\n'),

  rateLimited: () =>
    [
      'Too many wrong codes. Please wait an hour and try again with a new code.',
      '',
      'Trop de codes erronés. Veuillez patienter une heure puis réessayer avec un nouveau code.',
    ].join('\n'),

  /** The default reply until the AI agent answers (InboundMessageHandler). */
  acknowledgement: (webAppUrl?: string) =>
    [
      `Thank you, SIA has received your message. Automatic answers on WhatsApp are coming soon; meanwhile, you can ask for help and follow your requests at ${where(webAppUrl)}.`,
      'If you are in immediate danger, contact the emergency services or campus security now.',
      '',
      `Merci, SIA a bien reçu votre message. Les réponses automatiques sur WhatsApp arrivent bientôt ; en attendant, vous pouvez demander de l'aide et suivre vos demandes sur ${ou(webAppUrl)}.`,
      'En cas de danger immédiat, contactez maintenant les secours ou la sécurité du campus.',
    ].join('\n'),

  /** A file the student sent couldn't be kept (type or size). */
  mediaRejected: () =>
    [
      'We could not keep the file you sent (only PDF, Word, text and JPEG/PNG/WebP/HEIC images up to 10 MB). You can attach files to a request in the web app.',
      '',
      "Nous n'avons pas pu conserver le fichier envoyé (uniquement PDF, Word, texte et images JPEG/PNG/WebP/HEIC jusqu'à 10 Mo). Vous pouvez joindre des fichiers à une demande dans l'application web.",
    ].join('\n'),
} as const;
