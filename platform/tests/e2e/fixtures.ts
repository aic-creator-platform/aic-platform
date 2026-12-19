/* The suite's `test` and `expect`. Every page.goto also waits until React has hydrated the page, so a click can
   never land before its handler exists. A full parallel run can click sooner than any person would.

   Every page.goto to /admin, /brand or /creator first loads that area's signed-in session (made once by
   auth.setup.ts through the real sign-in form), so each spec opens its screen as the right role. A spec that signs
   in itself (access.spec.ts) turns that off with test.use({ autoSession: false }). */
import { readFileSync } from 'node:fs';
import { test as base, expect, type BrowserContext } from '@playwright/test';

type Role = 'admin' | 'brand' | 'creator';

export const SESSIONS: Record<Role, string> = {
  admin: 'lee@aic.example',
  brand: 'ana@haverly.example',
  creator: 'imani@mail.example',
};

const STATE: Record<Role, string> = {
  admin: 'tests/e2e/.auth/admin.json',
  brand: 'tests/e2e/.auth/brand.json',
  creator: 'tests/e2e/.auth/creator.json',
};

/** put a role's signed-in session on the context (the cookies the real sign-in set in auth.setup.ts) */
export async function signInAs(context: BrowserContext, _baseURL: string, role: Role) {
  const state = JSON.parse(readFileSync(STATE[role], 'utf8')) as {
    cookies: Parameters<BrowserContext['addCookies']>[0];
  };
  await context.clearCookies();
  await context.addCookies(state.cookies);
}

function areaOf(url: string): Role | null {
  const path = url.startsWith('http') ? new URL(url).pathname : url;
  const m = /^\/(admin|brand|creator)(?:\/|$|\?|#)/.exec(path);
  return m ? (m[1] as Role) : null;
}

export const test = base.extend<{ autoSession: boolean }>({
  autoSession: [true, { option: true }],
  page: async ({ page, autoSession, baseURL }, run) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const role = autoSession ? areaOf(url) : null;
      if (role) await signInAs(page.context(), baseURL ?? new URL(page.url()).origin, role);
      const response = await goto(url, options);
      /* React puts its props key on <body> when it commits the hydrated root, after every control inside it */
      await page.waitForFunction(
        () => !!document.body && Object.keys(document.body).some((k) => k.startsWith('__reactProps$')),
      );
      /* and the page itself has taken the loading bar's place (components/chrome/PageLoading.tsx) */
      await page.waitForFunction(() => !document.querySelector('.o-pageLoading'));
      return response;
    };
    await run(page);
  },
});

export { expect };
