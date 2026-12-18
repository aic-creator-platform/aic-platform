/* AIC Creator Platform: an error's message safe to log or store. Its own module (no imports) so the auth setup can
   use it without importing the action helpers, which import the auth setup themselves. */

/** Drizzle's "Failed query: ... params: ..." carries the bound values (emails, ciphertext, session tokens), so take
    the database's own message from the cause, and drop anything after "params:". */
export function safeErrorMessage(err: unknown): string {
  const e = err as { message?: string; cause?: { message?: string; code?: string } };
  const raw = e?.cause?.message ?? e?.message ?? String(err);
  return raw
    .split(/\s*params:/i)[0]
    .replace(/Failed query:[\s\S]*/i, 'database query failed')
    .slice(0, 300);
}
