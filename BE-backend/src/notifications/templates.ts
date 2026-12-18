import { html, type SafeHtml } from '@nestjs/mail';
import type { Language, NotificationData, TemplateKey } from './notification.types.js';

/**
 * Notification texts, in English and French (Cameroon is bilingual).
 *
 * Rule: a notification says THAT something happened on a request, never WHAT. No category,
 * description, provider or student name, note or message text: emails sit in shared inboxes,
 * SMS show on lock screens and in operator logs. The request ref and a call to sign in is all.
 * `templates.spec.ts` fails on texts that interpolate anything but `{ref}`.
 */
interface Template {
  title: string;
  body: string;
}

export const TEMPLATES: Record<TemplateKey, Record<Language, Template>> = {
  'referral.consent_needed': {
    en: {
      title: 'Your consent is needed',
      body: 'A support service has been suggested for your request {ref}. Sign in to review it and decide whether to share your request.',
    },
    fr: {
      title: 'Votre consentement est requis',
      body: 'Un service d’accompagnement a été proposé pour votre demande {ref}. Connectez-vous pour l’examiner et décider de partager ou non votre demande.',
    },
  },
  'referral.sent': {
    en: {
      title: 'New referral',
      body: 'You have a new referral ({ref}). Sign in to view it.',
    },
    fr: {
      title: 'Nouvelle orientation',
      body: 'Vous avez reçu une nouvelle orientation ({ref}). Connectez-vous pour la consulter.',
    },
  },
  'referral.accepted': {
    en: {
      title: 'Update on your request',
      body: 'A support service has taken on your request {ref}. Sign in to view it.',
    },
    fr: {
      title: 'Mise à jour de votre demande',
      body: 'Un service d’accompagnement a pris en charge votre demande {ref}. Connectez-vous pour la consulter.',
    },
  },
  'referral.info_requested': {
    en: {
      title: 'More information requested',
      body: 'You have an update on your request {ref}: more information is needed. Sign in to reply.',
    },
    fr: {
      title: 'Informations complémentaires demandées',
      body: 'Votre demande {ref} a été mise à jour : des informations complémentaires sont nécessaires. Connectez-vous pour répondre.',
    },
  },
  'referral.declined': {
    en: {
      title: 'Update on your request',
      body: 'You have an update on your request {ref}. Our team will follow up. Sign in to view it.',
    },
    fr: {
      title: 'Mise à jour de votre demande',
      body: 'Votre demande {ref} a été mise à jour. Notre équipe assure le suivi. Connectez-vous pour la consulter.',
    },
  },
  'referral.redirected': {
    en: {
      title: 'Update on your request',
      body: 'You have an update on your request {ref}. Sign in to view it.',
    },
    fr: {
      title: 'Mise à jour de votre demande',
      body: 'Votre demande {ref} a été mise à jour. Connectez-vous pour la consulter.',
    },
  },
  'request.resolved': {
    en: {
      title: 'Request resolved',
      body: 'Your request {ref} has been marked as resolved. Sign in to confirm or tell us if you still need help.',
    },
    fr: {
      title: 'Demande résolue',
      body: 'Votre demande {ref} a été marquée comme résolue. Connectez-vous pour confirmer ou nous dire si vous avez encore besoin d’aide.',
    },
  },
  'request.escalated': {
    en: {
      title: 'Urgent: request escalated',
      body: 'Request {ref} has been escalated as an emergency. Sign in now to take it on.',
    },
    fr: {
      title: 'Urgent : demande escaladée',
      body: 'La demande {ref} a été escaladée en urgence. Connectez-vous maintenant pour la prendre en charge.',
    },
  },
  'message.new': {
    en: {
      title: 'New message',
      body: 'You have a new message about request {ref}. Sign in to read it.',
    },
    fr: {
      title: 'Nouveau message',
      body: 'Vous avez un nouveau message concernant la demande {ref}. Connectez-vous pour le lire.',
    },
  },
};

export interface RenderedNotification {
  title: string;
  body: string;
}

export function render(key: TemplateKey, language: Language, data: NotificationData): RenderedNotification {
  const template = TEMPLATES[key][language] ?? TEMPLATES[key].en;
  const fill = (text: string) => text.replaceAll('{ref}', data.ref);
  return { title: fill(template.title), body: fill(template.body) };
}

const SIGN_IN = { en: 'Sign in to SIA', fr: 'Se connecter à SIA' } as const;
const FOOTER = {
  en: 'You receive this because of your SIA notification settings. For your privacy, details are only shown after you sign in.',
  fr: 'Vous recevez ce message selon vos préférences de notification SIA. Pour votre confidentialité, les détails ne sont visibles qu’après connexion.',
} as const;

export interface RenderedEmail {
  subject: string;
  text: string;
  html: SafeHtml;
}

/** The email: subject `SIA: <title>`, the body, a sign-in link when `appUrl` is set. */
export function renderEmail(
  key: TemplateKey,
  language: Language,
  data: NotificationData,
  appUrl?: string,
): RenderedEmail {
  const { title, body } = render(key, language, data);
  const link = appUrl ? new URL('/notifications', appUrl).toString() : undefined;
  const text = [body, link && `${SIGN_IN[language]}: ${link}`, '', FOOTER[language]]
    .filter((line) => line !== undefined)
    .join('\n');
  return {
    subject: `SIA: ${title}`,
    text,
    html: html`<!doctype html>
<html lang="${language}"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1f2937">
<h2 style="margin:0 0 12px">${title}</h2>
<p>${body}</p>
${link && html`<p><a href="${link}">${SIGN_IN[language]}</a></p>`}
<p style="color:#6b7280;font-size:12px">${FOOTER[language]}</p>
</body></html>`,
  };
}

/** An SMS: one segment where possible (the body alone, prefixed with SIA). */
export function renderSms(key: TemplateKey, language: Language, data: NotificationData): string {
  return `SIA: ${render(key, language, data).body}`;
}
