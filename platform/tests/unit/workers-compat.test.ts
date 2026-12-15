/* What runs in Node here can still fail on Cloudflare Workers. fetch's redirect: 'error' is one such case: Node
   supports it, but Workers throws on it unless the fetch_redirect_error compatibility flag is on, so the Amazon
   client, Discord and webhooks would fail on every call while these tests pass. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

/** the compatibility_flags array in wrangler.jsonc (read with a regex: the file has comments, and a // inside a
    string would trip a naive comment stripper) */
function compatibilityFlags(): string[] {
  const text = fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8');
  const m = /"compatibility_flags"\s*:\s*\[([^\]]*)\]/.exec(text);
  if (!m) return [];
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

describe('Cloudflare Workers compatibility', () => {
  it("turns on fetch_redirect_error whenever the app calls fetch with redirect: 'error'", () => {
    const users = ['lib', 'app']
      .flatMap((d) => sourceFiles(path.join(root, d)))
      .filter((f) => /redirect:\s*['"]error['"]/.test(fs.readFileSync(f, 'utf8')));
    if (users.length) expect(compatibilityFlags()).toContain('fetch_redirect_error');
  });
});
