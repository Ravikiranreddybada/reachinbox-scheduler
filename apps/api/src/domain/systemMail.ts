/**
 * How account mail, such as a password reset, can leave this server. A test
 * server (Ethereal) and the stream stub deliver nothing, so they do not count:
 * the app then says it cannot send instead of claiming that it did.
 */
export interface SystemMailSettings {
  DELIVERY_TRANSPORT: string;
  ETHEREAL_HOST: string;
  ETHEREAL_USER?: string;
  SYSTEM_MAIL_FROM?: string;
  SYSTEM_SMTP_HOST?: string;
  SYSTEM_SMTP_USER?: string;
  SYSTEM_SMTP_PASSWORD?: string;
}

export const isCaptureHost = (host: string) => /(^|\.)ethereal\.email$/i.test(host);

export function systemMailRoute(
  settings: SystemMailSettings,
): { own: boolean; from: string } | null {
  const own = Boolean(
    settings.SYSTEM_SMTP_HOST && settings.SYSTEM_SMTP_USER && settings.SYSTEM_SMTP_PASSWORD,
  );
  const real =
    own || (settings.DELIVERY_TRANSPORT !== 'stream' && !isCaptureHost(settings.ETHEREAL_HOST));
  const from =
    settings.SYSTEM_MAIL_FROM ?? (own ? settings.SYSTEM_SMTP_USER : settings.ETHEREAL_USER);
  return real && from ? { own, from } : null;
}
