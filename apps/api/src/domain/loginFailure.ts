interface MailLoginError {
  code?: unknown;
  responseCode?: unknown;
  authenticationFailed?: unknown;
}

/** True when the mail server answered and refused the name or password. */
const refused = (error: unknown): boolean => {
  const { code, responseCode, authenticationFailed } = (error ?? {}) as MailLoginError;
  return code === 'EAUTH' || responseCode === 535 || authenticationFailed === true;
};

/** What went wrong with a mailbox login, in words the user can act on. */
export function explainLogin(
  kind: 'SMTP' | 'IMAP',
  host: string,
  error: unknown,
): { message: string; code: string } {
  if (!refused(error)) {
    return {
      message: `Could not reach the ${kind} server ${host}. Check the host and the port.`,
      code: `${kind}_UNREACHABLE`,
    };
  }
  const google = /(^|\.)(gmail|google|googlemail)\.com$/i.test(host);
  return {
    message: google
      ? 'Google rejected this login. Use a 16-letter App Password made in this same Google account, not your normal password. A school or work account may not allow it.'
      : `The ${kind} server rejected this login.`,
    code: `${kind}_LOGIN_REJECTED`,
  };
}
