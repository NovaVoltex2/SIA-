import { isSystemTemplate, LANGUAGES, SYSTEM_TEMPLATE_KEYS, TEMPLATE_KEYS } from './notification.types.js';
import { render, renderEmail, renderSms, TEMPLATES } from './templates.js';

const REF = 'SIA-2026-000123';

describe('notification templates', () => {
  it('exist for every key in English and French, and name the request ref', () => {
    for (const key of TEMPLATE_KEYS.filter((k) => !isSystemTemplate(k))) {
      for (const language of LANGUAGES) {
        const { title, body } = render(key, language, { ref: REF });
        expect(title.length).toBeGreaterThan(0);
        expect(body).toContain(REF);
      }
    }
  });

  it('interpolate nothing but {ref}', () => {
    for (const byLanguage of Object.values(TEMPLATES)) {
      for (const { title, body } of Object.values(byLanguage)) {
        const placeholders = `${title} ${body}`.match(/\{[^}]*\}/g) ?? [];
        expect(placeholders.every((p) => p === '{ref}')).toBe(true);
      }
    }
  });

  it('carry no case content, even when given more data than the ref', () => {
    // The data type allows only `ref`; extra fields smuggled in must not show up anywhere.
    const data = {
      ref: REF,
      description: 'landlord threatens me',
      category: 'gender-based-violence',
      studentName: 'Alice Example',
      providerName: 'Legal Clinic',
      message: 'private message body',
    } as unknown as { ref: string };
    const sensitive = /landlord|gender|violence|Alice|Legal Clinic|private message/i;
    for (const key of TEMPLATE_KEYS) {
      for (const language of LANGUAGES) {
        const email = renderEmail(key, language, data, 'https://sia.example.edu');
        expect(`${email.subject}\n${email.text}\n${email.html.value}`).not.toMatch(sensitive);
        expect(renderSms(key, language, data)).not.toMatch(sensitive);
      }
    }
  });

  it('link to the web app from emails when it is configured', () => {
    const email = renderEmail('referral.sent', 'fr', { ref: REF }, 'https://sia.example.edu/app');
    expect(email.subject).toBe('SIA: Nouvelle orientation');
    expect(email.text).toContain('https://sia.example.edu/notifications');
    expect(email.html.value).toContain('href="https://sia.example.edu/notifications"');
    expect(renderEmail('referral.sent', 'en', { ref: REF }).text).not.toContain('http');
  });

  it('escape the ref in HTML', () => {
    const email = renderEmail('message.new', 'en', { ref: '<b>x</b>' });
    expect(email.html.value).not.toContain('<b>x</b>');
    expect(email.html.value).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('have follow-up texts in both languages that name the ref and nothing else about the case', () => {
    const followUpKeys = TEMPLATE_KEYS.filter((key) => key.startsWith('follow_up.'));
    expect(followUpKeys).toHaveLength(8);
    for (const key of followUpKeys) {
      const en = render(key, 'en', { ref: REF });
      const fr = render(key, 'fr', { ref: REF });
      expect(en.body).toContain(REF);
      expect(fr.body).toContain(REF);
      expect(fr.body).not.toBe(en.body);
      // Only the ref is filled in; the rest is fixed text.
      expect(TEMPLATES[key].en.body.replace('{ref}', REF)).toBe(en.body);
    }
    expect(render('follow_up.resolved_check_in', 'en', { ref: REF }).title).toBe('Is your issue solved?');
    expect(render('follow_up.resolved_check_in', 'fr', { ref: REF }).title).toBe('Votre problème est-il réglé ?');
    expect(renderSms('follow_up.referral_sla', 'fr', { ref: REF })).toContain(REF);
  });

  it('have system texts (admins) in both languages with no placeholder, ref or number', () => {
    expect(SYSTEM_TEMPLATE_KEYS).toEqual(['whatsapp.session_lost', 'whatsapp.session_restored']);
    for (const key of SYSTEM_TEMPLATE_KEYS) {
      for (const language of LANGUAGES) {
        const template = TEMPLATES[key][language];
        expect(`${template.title} ${template.body}`).not.toMatch(/[{}]/);
        expect(`${template.title} ${template.body}`).not.toMatch(/\d{4,}/); // no phone number
        const { title, body } = render(key, language, { ref: '' });
        expect(title.length).toBeGreaterThan(0);
        expect(body).toBe(template.body);
      }
      expect(TEMPLATES[key].fr.body).not.toBe(TEMPLATES[key].en.body);
    }
    expect(render('whatsapp.session_lost', 'en', { ref: '' }).body).toMatch(/pair it again/);
  });

  it('keep SMS short', () => {
    for (const key of TEMPLATE_KEYS) {
      expect(renderSms(key, 'en', { ref: REF }).length).toBeLessThanOrEqual(160);
    }
  });
});
