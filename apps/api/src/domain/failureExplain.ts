/**
 * Turns an SMTP reply or a delivery error into one plain sentence and a next
 * step. Used on the email page and on the timeline.
 */
export interface Explanation {
  summary: string;
  nextStep: string;
}

interface Rule {
  test: (code: number, text: string) => boolean;
  explain: Explanation;
}

const has = (pattern: RegExp) => (_code: number, text: string) => pattern.test(text);

/** First match wins, so the specific rules come before the generic code ranges. */
const RULES: Rule[] = [
  {
    test: has(/outcome unknown after a worker crash/i),
    explain: {
      summary:
        'The sender stopped while this email was going out, so SupMail cannot tell if it arrived.',
      nextStep:
        'Check the Sent folder of the mailbox. Retry only if the email is not there, so the lead does not get it twice.',
    },
  },
  {
    test: has(/the mail server did not confirm/i),
    explain: {
      summary: 'The mail server did not confirm this email, so SupMail cannot tell if it arrived.',
      nextStep:
        'Check the Sent folder of the mailbox. Retry only if the email is not there, so the lead does not get it twice.',
    },
  },
  {
    test: (code, text) =>
      code === 535 ||
      code === 534 ||
      /EAUTH|invalid login|authentication (failed|unsuccessful)|username and password not accepted/i.test(
        text,
      ),
    explain: {
      summary: 'The mail server refused the mailbox login.',
      nextStep:
        'Open Email Accounts and enter the password again. For Gmail or Outlook, use an app password.',
    },
  },
  {
    test: (code, text) => code === 530 || /authentication required/i.test(text),
    explain: {
      summary: 'The mail server wants a login before it accepts mail.',
      nextStep: 'Open Email Accounts and check the SMTP user name, password and port.',
    },
  },
  {
    test: has(/\b(spf|dkim|dmarc)\b|not authenticated|unauthenticated/i),
    explain: {
      summary:
        'The receiving server could not confirm the email came from your domain (SPF, DKIM or DMARC).',
      nextStep: "Check the domain's DNS records in the mailbox's health check, then retry.",
    },
  },
  {
    test: has(/spam|blocked|blacklist|blocklist|reputation|rejected for policy|policy reasons/i),
    explain: {
      summary: 'The receiving server blocked the email as spam or by policy.',
      nextStep:
        'Lower the daily limit, warm up the mailbox, and make the message plainer (fewer links and images).',
    },
  },
  {
    test: (code, text) =>
      code === 552 ||
      /mailbox (is )?full|over ?quota|quota exceeded|insufficient storage/i.test(text),
    explain: {
      summary: "The recipient's mailbox is full.",
      nextStep: 'Try again in a few days, or reach the lead another way.',
    },
  },
  {
    test: (code, text) =>
      code === 550 ||
      code === 551 ||
      code === 553 ||
      /user unknown|no such user|does not exist|unknown recipient|recipient (address )?rejected|address rejected|invalid (recipient|address|mailbox)|mailbox unavailable/i.test(
        text,
      ),
    explain: {
      summary:
        'The address does not exist or does not accept mail. SupMail will not email it again.',
      nextStep: 'Check the spelling of the address, or remove the lead.',
    },
  },
  {
    test: has(/ENOTFOUND|EAI_AGAIN|getaddrinfo/i),
    explain: {
      summary: 'The SMTP server name could not be found.',
      nextStep: 'Open Email Accounts and check the SMTP host.',
    },
  },
  {
    test: has(
      /ECONNREFUSED|ETIMEDOUT|ECONNECTION|ESOCKET|ECONNRESET|greeting never received|connection (timed out|closed|refused)/i,
    ),
    explain: {
      summary: 'SupMail could not reach the SMTP server.',
      nextStep:
        'Check the SMTP host and port in Email Accounts. If they are right, the server may be down; SupMail retries on its own.',
    },
  },
  {
    test: (code, text) =>
      [421, 450, 451, 452].includes(code) ||
      /try again later|temporar|rate limit|too many/i.test(text),
    explain: {
      summary: 'The receiving server asked SupMail to slow down or try later.',
      nextStep:
        'Nothing to do: SupMail retries on its own. If it keeps happening, lower the hourly or daily limit.',
    },
  },
  {
    test: (code) => code >= 500 && code < 600,
    explain: {
      summary: 'The mail server refused the email for good.',
      nextStep: "Read the server's reply below; it usually names the reason. Fix that, then retry.",
    },
  },
  {
    test: (code) => code >= 400 && code < 500,
    explain: {
      summary: 'The mail server could not take the email right now.',
      nextStep: 'Nothing to do: SupMail retries on its own.',
    },
  },
];

/** The first SMTP reply code (4xx or 5xx) in a message, or 0. Ports like ":587" do not count. */
export function smtpCodeIn(text: string): number {
  const match = /(?:^|[^\d.:])([45]\d\d)(?=[\s-]|$)/.exec(text);
  return match ? Number(match[1]) : 0;
}

/** Null when nothing failed, or for our own skip reasons, which already read plainly. */
export function explainFailure(text: string | null | undefined, code = 0): Explanation | null {
  if (!text && !code) return null;
  const message = text ?? '';
  if (/^(Skipped:|Cancelled by the user)/i.test(message)) return null;
  const replyCode = code || smtpCodeIn(message);
  const rule = RULES.find((item) => item.test(replyCode, message));
  return (
    rule?.explain ?? {
      summary: 'The email could not be sent.',
      nextStep:
        'Read the error below. If it names a setting, fix it in Email Accounts, then retry.',
    }
  );
}
