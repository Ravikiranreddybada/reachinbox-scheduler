/**
 * How SupMail marks the emails it sends, so replies and seed-inbox copies can be matched back.
 * Emails sent before the rename (ADR 0008) used the ReachInbox names, and they still match.
 */
export const MESSAGE_ID_DOMAIN = 'supmail.local';
export const EMAIL_ID_HEADER = 'X-SupMail-Email-Id';
export const CAMPAIGN_ID_HEADER = 'X-SupMail-Campaign-Id';

/** Header name on emails sent before the rename. Read only, never written. */
export const LEGACY_EMAIL_ID_HEADER = 'X-ReachInbox-Email-Id';

/** Every header that can carry our email ID, newest first. */
export const EMAIL_ID_HEADERS = [EMAIL_ID_HEADER, LEGACY_EMAIL_ID_HEADER] as const;

export const messageIdFor = (emailId: string) => `<${emailId}@${MESSAGE_ID_DOMAIN}>`;

/** Our email IDs inside a Message-ID, In-Reply-To or References value, old or new domain. */
const OWN_ID = /<?([a-z0-9]{20,40})@(?:supmail|reachinbox)\.local>?/gi;
export const ownEmailIds = (value: string) => [...value.matchAll(OWN_ID)].map((match) => match[1]!);
