declare global {
  namespace Express {
    interface Request {
      userId?: string;
      /** The signed-in person. userId is the active workspace. */
      accountId?: string;
      /** The signed-in person's role in the active workspace. */
      role?: import('../lib/roles.js').Role;
      /** True when an API key, not a session, made this request. */
      viaApiKey?: boolean;
      /** Set for a browser session. See assertStillAllowed. */
      session?: { jti: string; issuedAt: number };
      /** Set for a request with an API key. */
      apiKeyId?: string;
      /** The scope of the API key, when the request came with one. */
      keyScope?: import('../lib/roles.js').KeyScope;
    }
  }
}

export {};
