/*
 * Branded HTML email, no dependencies. Table layout and inline styles only,
 * because that is what Gmail, Outlook and Apple Mail all render the same.
 * Every function returns { subject, html, text }: always send both parts, the
 * text one is what spam filters and plain-text clients read.
 *
 *   const brand = { appName: 'NextGen', color: '#1a56db', logoUrl: 'https://…/logo.png', url: 'https://…' };
 *   await mailer.send({ to, ...loginCodeEmail({ brand, code }) });
 */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : '#1a56db');
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

/**
 * The one layout every email uses.
 *   brand:      { appName, color, logoUrl, url, address }
 *   title:      big heading
 *   preheader:  inbox preview line (hidden in the body)
 *   paragraphs: array of strings (escaped; blank lines are not needed)
 *   code:       a one-time code shown large and spaced
 *   button:     { label, url }
 *   badge:      { text, tone } a small pill above the title; tone 'danger' | 'warning' | 'success' | 'info' (default)
 *   rows:       [[label, value], …] a key/value table (notifications, receipts);
 *               a value may be { text, url } to make it a link
 *   note:       a quoted block (task notes, a customer's message)
 *   sections:   [{ heading, url, sub, items: [{ text, url, tag, tone }] }] grouped lists (digests)
 *   button:     { label, url }
 *   actions:    [{ label, url }] secondary outlined links under the button
 *   footnote:   small grey text under everything (why they got it)
 */
const TONES = {
  danger: ['#fde8e8', '#9b1c1c'], warning: ['#fef3c7', '#92400e'],
  success: ['#def7ec', '#03543f'], info: ['#e1effe', '#1e429f'],
};
const tone = (t) => TONES[t] || TONES.info;
const linkOrText = (v, color, style = '') => {
  if (v && typeof v === 'object') {
    const u = safeUrl(v.url);
    return u ? `<a href="${esc(u)}" style="color:${color};${style}">${esc(v.text)}</a>` : esc(v.text);
  }
  return esc(v);
};
const plain = (v) => (v && typeof v === 'object' ? (safeUrl(v.url) ? `${v.text} (${v.url})` : v.text) : v);

export function renderEmail({
  brand = {}, subject, title, preheader, paragraphs = [], code, button, rows, footnote,
  badge, note, sections, actions,
}) {
  const color = safeColor(brand.color);
  const app = brand.appName || 'Notification';
  const btnUrl = safeUrl(button?.url);
  const logo = safeUrl(brand.logoUrl);
  const home = safeUrl(brand.url);
  const acts = (actions || []).map((a) => ({ label: a?.label, url: safeUrl(a?.url) })).filter((a) => a.label && a.url);

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${esc(subject || title)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="padding:0 4px 16px;font-family:${FONT};font-size:18px;font-weight:700;color:#111827;">
      ${logo ? `<img src="${esc(logo)}" alt="${esc(app)}" height="32" style="display:block;height:32px;border:0;">` : esc(app)}
    </td></tr>
    <tr><td style="background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px 28px;font-family:${FONT};color:#1f2937;">
      ${badge?.text ? `<div style="margin:0 0 10px;"><span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;background:${tone(badge.tone)[0]};color:${tone(badge.tone)[1]};">${esc(badge.text)}</span></div>` : ''}
      ${title ? `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;color:#111827;">${esc(title)}</h1>` : ''}
      ${paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;">${esc(p)}</p>`).join('\n      ')}
      ${code ? `<div style="margin:8px 0 24px;padding:16px;background:#f3f4f6;border-radius:8px;text-align:center;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#111827;">${esc(code)}</div>` : ''}
      ${rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border-top:1px solid #e5e7eb;">${rows.map(([k, v]) => `<tr><td style="padding:10px 12px 10px 0;border-bottom:1px solid #e5e7eb;font-size:14px;color:#6b7280;vertical-align:top;white-space:nowrap;width:1%;">${esc(k)}</td><td style="padding:10px 0;border-bottom:1px solid #e5e7eb;font-size:14px;color:#111827;">${linkOrText(v, color)}</td></tr>`).join('')}</table>` : ''}
      ${note ? `<div style="margin:0 0 20px;padding:10px 12px;background:#f9fafb;border-left:3px solid #d1d5db;font-size:14px;line-height:1.5;color:#374151;white-space:pre-line;">${esc(note)}</div>` : ''}
      ${(sections || []).map((g) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px;border:1px solid #e5e7eb;border-radius:10px;"><tr><td style="padding:12px 14px;">
        <div style="font-size:16px;font-weight:700;color:#111827;">${linkOrText({ text: g.heading, url: g.url }, '#111827')}</div>
        ${g.sub ? `<div style="font-size:13px;color:#6b7280;margin:2px 0 6px;">${esc(g.sub)}</div>` : ''}
        ${(g.items || []).map((it) => `<div style="padding:6px 0;border-top:1px solid #f3f4f6;font-size:14px;">${linkOrText(it, color)}${it.tag ? ` <span style="font-size:13px;font-weight:600;color:${tone(it.tone)[1]};">· ${esc(it.tag)}</span>` : ''}</div>`).join('')}
      </td></tr></table>`).join('')}
      ${btnUrl ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px;"><tr><td style="border-radius:8px;background:${color};"><a href="${esc(btnUrl)}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${esc(button.label)}</a></td></tr></table>
      <p style="margin:12px 0 0;font-size:13px;line-height:1.5;color:#6b7280;">Button not working? Paste this link into your browser:<br><a href="${esc(btnUrl)}" style="color:${color};word-break:break-all;">${esc(btnUrl)}</a></p>` : ''}
      ${acts.length ? `<p style="margin:16px 0 0;">${acts.map((a) => `<a href="${esc(a.url)}" style="display:inline-block;margin:0 8px 8px 0;padding:8px 14px;border:1px solid #d1d5db;border-radius:8px;font-size:14px;color:#111827;text-decoration:none;">${esc(a.label)}</a>`).join('')}</p>` : ''}
    </td></tr>
    <tr><td style="padding:16px 4px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#6b7280;">
      ${footnote ? `${esc(footnote)}<br>` : ''}${home ? `<a href="${esc(home)}" style="color:#6b7280;">${esc(app)}</a>` : esc(app)}${brand.address ? ` · ${esc(brand.address)}` : ''}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const text = [
    badge?.text,
    title,
    ...paragraphs,
    code && `Code: ${code}`,
    ...(rows || []).map(([k, v]) => `${k}: ${plain(v)}`),
    note,
    ...(sections || []).map((g) => [
      plain({ text: g.heading, url: g.url }), g.sub,
      ...(g.items || []).map((it) => `- ${plain(it)}${it.tag ? ` · ${it.tag}` : ''}`),
    ].filter(Boolean).join('\n')),
    btnUrl && `${button.label}: ${btnUrl}`,
    acts.length && acts.map((a) => `${a.label}: ${a.url}`).join('\n'),
    footnote,
    `— ${app}${home ? ` (${home})` : ''}`,
  ].filter(Boolean).join('\n\n');

  return { subject: subject || title, html, text };
}

/** Sign-in code. */
export function loginCodeEmail({ brand = {}, code, minutes = 10 }) {
  const app = brand.appName || 'your account';
  return renderEmail({
    brand,
    subject: `${code} is your ${brand.appName ? `${brand.appName} ` : ''}sign-in code`,
    preheader: `Your code expires in ${minutes} minutes.`,
    title: 'Your sign-in code',
    paragraphs: [`Enter this code to sign in to ${app}. It expires in ${minutes} minutes and works once.`],
    code,
    footnote: "If you didn't try to sign in, you can ignore this email. Nobody can get in without the code.",
  });
}

/** Sent after a password is set or changed. */
export function passwordChangedEmail({ brand = {}, when = new Date() }) {
  return renderEmail({
    brand,
    subject: 'Your password was changed',
    title: 'Your password was changed',
    paragraphs: [
      `The password for your ${brand.appName || ''} account was changed on ${when.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`,
      'Every other device has been signed out.',
    ],
    footnote: "If this wasn't you, sign in with an email code right away and set a new password.",
  });
}

/** Invite someone to an account. */
export function inviteEmail({ brand = {}, inviter, url }) {
  return renderEmail({
    brand,
    subject: `You're invited to ${brand.appName || 'an account'}`,
    title: `Join ${brand.appName || 'the team'}`,
    paragraphs: [`${inviter ? `${inviter} added you` : 'You were added'} to ${brand.appName || 'an account'}. Sign in with this email address to get started.`],
    button: { label: 'Sign in', url },
  });
}

/**
 * Staff alert: new lead, new booking, a form submission.
 *   notificationEmail({ brand, title: 'New lead', rows: [['Name', 'Ana'], ['Phone', '…']], button: { label: 'Open', url } })
 */
export function notificationEmail({ brand = {}, title, intro, rows, button, footnote }) {
  return renderEmail({
    brand,
    subject: title,
    preheader: intro,
    title,
    paragraphs: intro ? [intro] : [],
    rows,
    button,
    footnote: footnote ?? "You're getting this because notifications are on for your account.",
  });
}
