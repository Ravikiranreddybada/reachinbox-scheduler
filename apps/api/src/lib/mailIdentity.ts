/**
 * How SupMail marks the emails it sends, so replies and seed-inbox copies can be matched back.
 * Emails sent before the rename (ADR 0008) used the ReachInbox names, and they still match.
 */
export const EMAIL_ID_HEADER = 'X-SupMail-Email-Id';
export const CAMPAIGN_ID_HEADER = 'X-SupMail-Campaign-Id';

/** Header name on emails sent before the rename. Read only, never written. */
export const LEGACY_EMAIL_ID_HEADER = 'X-ReachInbox-Email-Id';

/** Every header that can carry our email ID, newest first. */
export const EMAIL_ID_HEADERS = [EMAIL_ID_HEADER, LEGACY_EMAIL_ID_HEADER] as const;

/**
 * The sender's own domain, so the ID is a real one. "sm-" marks it as ours,
 * whatever the domain is.
 */
export const messageIdFor = (emailId: string, senderEmail: string) =>
  `<sm-${emailId}@${senderEmail.slice(senderEmail.lastIndexOf('@') + 1)}>`;

/** Our email IDs inside a Message-ID, In-Reply-To or References value, new or old form. */
const OWN_ID = /\bsm-([a-z0-9]{20,40})@|\b([a-z0-9]{20,40})@(?:supmail|reachinbox)\.local\b/gi;
export const ownEmailIds = (value: string) =>
  [...value.matchAll(OWN_ID)].map((match) => (match[1] ?? match[2])!);
