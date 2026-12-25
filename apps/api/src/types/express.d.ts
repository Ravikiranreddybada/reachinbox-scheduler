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
      /** The scope of the API key, when the request came with one. */
      keyScope?: import('../lib/roles.js').KeyScope;
    }
  }
}

export {};
