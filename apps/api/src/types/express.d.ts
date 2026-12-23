declare global {
  namespace Express {
    interface Request {
      userId?: string;
      /** The signed-in person. userId is the active workspace. */
      accountId?: string;
    }
  }
}

export {};
