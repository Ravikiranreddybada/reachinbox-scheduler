/**
 * The API sends people back with a code in the address, never a sentence: an
 * address can be written by anyone, so only these texts are ever shown.
 */
const TEXTS = new Map([
  ['google_not_configured', 'Google sign-in is not set up on this server. Use email and password.'],
  ['google_failed', 'Google sign-in failed. Please try again.'],
  ['slack_failed', 'Slack connection failed. Please try again.'],
  ['role_denied', 'Your role in this workspace does not allow this.'],
  ['google_mailbox_not_configured', 'Google sign-in is not set up on this server.'],
  ['google_mailbox_cancelled', 'Google sign-in was cancelled.'],
  [
    'google_mailbox_failed',
    'Google did not connect. Allow every permission on the Google page, and in testing mode add this address as a test user, then try again.',
  ],
  ['microsoft_mailbox_not_configured', 'Microsoft sign-in is not set up on this server.'],
  ['microsoft_mailbox_cancelled', 'Microsoft sign-in was cancelled.'],
  [
    'microsoft_mailbox_failed',
    'Microsoft did not connect. Ask your administrator to allow SMTP AUTH for this mailbox, then try again.',
  ],
]);

export function redirectError(code: string | null): string {
  if (!code) return '';
  return TEXTS.get(code) ?? 'Something went wrong. Please try again.';
}
