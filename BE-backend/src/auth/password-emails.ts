import { escapeHtml } from '../common/escape-html.js';

/** Password emails, English then French: accounts don't store a language. */

export function renderPasswordResetEmail(link: string) {
  return {
    subject: 'Reset your SIA password / Réinitialisez votre mot de passe SIA',
    text: [
      'Someone asked to reset the password of your SIA account.',
      'Open this link to choose a new one (it works for 1 hour, once):',
      link,
      "If it wasn't you, ignore this email: your password hasn't changed.",
      '',
      'Une réinitialisation du mot de passe de votre compte SIA a été demandée.',
      'Ouvrez ce lien pour en choisir un nouveau (valable 1 heure, une seule fois) :',
      link,
      "Si ce n'était pas vous, ignorez ce message : votre mot de passe n'a pas changé.",
    ].join('\n'),
    html: [
      '<p>Someone asked to reset the password of your SIA account.</p>',
      `<p><a href="${escapeHtml(link)}">Choose a new password</a> (works for 1 hour, once).</p>`,
      "<p>If it wasn't you, ignore this email: your password hasn't changed.</p>",
      '<hr>',
      '<p>Une réinitialisation du mot de passe de votre compte SIA a été demandée.</p>',
      `<p><a href="${escapeHtml(link)}">Choisir un nouveau mot de passe</a> (valable 1 heure, une seule fois).</p>`,
      "<p>Si ce n'était pas vous, ignorez ce message : votre mot de passe n'a pas changé.</p>",
    ].join('\n'),
  };
}

export function renderPasswordChangedEmail() {
  const en = "The password of your SIA account was just changed, and every device was signed out. If it wasn't you, reset your password now and tell an administrator.";
  const fr = "Le mot de passe de votre compte SIA vient d'être modifié et tous les appareils ont été déconnectés. Si ce n'était pas vous, réinitialisez-le immédiatement et prévenez un administrateur.";
  return {
    subject: 'Your SIA password was changed / Votre mot de passe SIA a été modifié',
    text: `${en}\n\n${fr}`,
    html: `<p>${en}</p>\n<hr>\n<p>${fr}</p>`,
  };
}
