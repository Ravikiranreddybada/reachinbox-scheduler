/**
 * What a failed `sendMail` says about the message itself.
 *  - rejected: the server refused it for good (5xx). Retrying cannot help.
 *  - not_sent: the server clearly did not take it. Safe to try again.
 *  - unknown: it may have been accepted. Never retried automatically, because
 *    SMTP has no idempotency key and a second attempt could send a second copy.
 */
export type SendFailure = 'rejected' | 'not_sent' | 'unknown';

/** Nodemailer codes for steps that end before the server can accept a message. */
const BEFORE_MESSAGE = new Set(['EDNS', 'EAUTH', 'ENOAUTH', 'EOAUTH2', 'ETLS', 'EENVELOPE']);
/** System codes that only a connection attempt can give. */
const NO_CONNECTION = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL']);
/**
 * Nodemailer's own timers for the connection and the greeting. The message text
 * is the only way to tell them from a socket timeout in the middle of a send.
 */
const NEVER_STARTED = new Set(['Connection timeout', 'Greeting never received']);

export function classifySendFailure(error: unknown): SendFailure {
  const { code, originalCode, responseCode, syscall, command, message } = (error ?? {}) as Record<
    string,
    unknown
  >;
  if (typeof responseCode === 'number' && responseCode >= 500 && responseCode < 600) {
    return 'rejected';
  }
  if (typeof responseCode === 'number' && responseCode >= 400 && responseCode < 500) {
    return 'not_sent';
  }
  if (BEFORE_MESSAGE.has(String(code))) return 'not_sent';
  // EMESSAGE with command DATA is about the reply after the message was handed over.
  if (code === 'EMESSAGE' && command !== 'DATA') return 'not_sent';
  if (syscall === 'connect' || syscall === 'getaddrinfo') return 'not_sent';
  if (NO_CONNECTION.has(String(originalCode ?? code))) return 'not_sent';
  if (NEVER_STARTED.has(String(message))) return 'not_sent';
  return 'unknown';
}
