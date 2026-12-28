/**
 * The invite email, English then French (the invitee's language isn't known yet). It says who
 * the platform is and links to the accept page; nothing about the inviter or the roles.
 */
export function renderInviteEmail(link: string, ttlHours: number) {
  const subject = 'Your SIA staff account invitation / Invitation à votre compte SIA';
  const text = [
    'You have been invited to create a staff account on SIA.',
    `Open this link to choose your name and password (it works for ${ttlHours} hours, once):`,
    link,
    "If you weren't expecting this, ignore this email.",
    '',
    'Vous êtes invité(e) à créer un compte personnel sur SIA.',
    `Ouvrez ce lien pour choisir votre nom et votre mot de passe (valable ${ttlHours} heures, une seule fois) :`,
    link,
    "Si vous n'attendiez pas ce message, ignorez-le.",
  ].join('\n');
  const html = [
    '<p>You have been invited to create a staff account on SIA.</p>',
    `<p><a href="${escapeHtml(link)}">Accept the invitation</a> (works for ${ttlHours} hours, once).</p>`,
    "<p>If you weren't expecting this, ignore this email.</p>",
    '<hr>',
    '<p>Vous êtes invité(e) à créer un compte personnel sur SIA.</p>',
    `<p><a href="${escapeHtml(link)}">Accepter l'invitation</a> (valable ${ttlHours} heures, une seule fois).</p>`,
    "<p>Si vous n'attendiez pas ce message, ignorez-le.</p>",
  ].join('\n');
  return { subject, text, html };
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
