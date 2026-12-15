'use client';
/* AIC Creator Platform: sign in. The role is invisible: signIn (lib/actions) answers with the account's home,
   chosen in lib/auth.ts from the account's role. A malformed email or an empty password gets the one
   error line, and focus goes back to the email. The server checks the password and sets the session cookie
   (httpOnly: the page never sees it); a good sign in goes to ?next= (where proxy.ts sent the visitor from) when the
   role may open it, otherwise to the role's home. A refused one shows the server's line. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { fieldsOf } from '@/lib/actions';
import { signIn, signInProviders } from '@/lib/actions/forms';
import { landingFor } from '@/lib/auth';
import { EMAIL } from '@/lib/hooks/useFormCheck';
import { useSearchParam } from '@/lib/hooks/useUrl';

const NO_ACCOUNT =
  'There’s no AIC account for that email. Use the email your invite went to, or sign in with your password.';

/** what each ?error= from Google or Discord means for the person (codes from Better Auth, which adds its own error
    to the errorCallbackURL; signup_disabled is an email with no account here, since nobody signs up this way) */
const OAUTH_ERRORS: Record<string, string> = {
  signup_disabled: NO_ACCOUNT,
  'no-account': NO_ACCOUNT,
  access_denied: 'Sign in was cancelled. Try again, or use your password.',
  account_not_linked:
    'That account’s email isn’t verified, so it can’t be used to sign in. Verify it there, or use your password.',
  email_doesn_t_match: 'That account uses a different email from your AIC account. Use your password.',
  state_mismatch: 'That sign in took too long or was opened twice. Try again.',
  state_not_found: 'That sign in took too long or was opened twice. Try again.',
  invalid_callback_request: 'That sign in took too long or was opened twice. Try again.',
};

const MISMATCH = "That email and password don't match. Try again, or reset your password.";

export function SignInForm() {
  const email = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const next = useSearchParam('next');
  const oauthError = useSearchParam('error');
  const [providers, setProviders] = useState<('google' | 'discord')[]>([]);

  // Google and Discord show only when AIC has set them up
  useEffect(() => {
    void signInProviders({}).then(
      (a) => setProviders(a.providers),
      () => {},
    );
  }, []);

  async function social(provider: 'google' | 'discord') {
    const res = await fetch('/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // back through /signed-in, which sends each person to their own area (or the page they asked for)
      body: JSON.stringify({
        provider,
        callbackURL: '/signed-in' + (next ? '?next=' + encodeURIComponent(next) : ''),
        // no error of our own here: Better Auth appends ?error=<code>, and a second error= would hide it
        errorCallbackURL: '/sign-in' + (next ? '?next=' + encodeURIComponent(next) : ''),
      }),
    });
    const body = (await res.json().catch(() => null)) as { url?: string } | null;
    if (res.ok && body?.url) window.location.assign(body.url);
    else
      setError(
        "We couldn't reach " + (provider === 'google' ? 'Google' : 'Discord') + '. Try again, or use your password.',
      );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = fieldsOf(e.currentTarget);
    if (
      !EMAIL.test(
        String(fields.email ?? '')
          .trim()
          .toLowerCase(),
      ) ||
      !fields.password
    ) {
      setError(MISMATCH);
      email.current?.focus();
      return;
    }
    setError('');
    let answer: Awaited<ReturnType<typeof signIn>>;
    try {
      answer = await signIn(fields);
    } catch {
      answer = { ok: false, error: "We couldn't reach the server. Check your connection and try again." };
    }
    if (!answer.ok) {
      setError(answer.error);
      email.current?.focus();
      return;
    }
    window.location.assign(landingFor(answer.role, next));
  }

  return (
    <div className="o-auth__fields">
      {/* Google and Discord first, each in its own colours; then "or", then email and password */}
      {providers.length > 0 && (
        <>
          <div className="o-auth__social">
            {providers.map((p) => (
              <button key={p} className={'a-oauth -' + p} type="button" onClick={() => social(p)}>
                {p === 'google' ? <GoogleMark /> : <DiscordMark />}
                {'Continue with ' + (p === 'google' ? 'Google' : 'Discord')}
              </button>
            ))}
          </div>
          <p className="o-auth__or">
            <span>or</span>
          </p>
        </>
      )}
      <form className="o-auth__fields" method="post" noValidate onSubmit={onSubmit}>
        <div className="a-field">
          <label className="a-field__label" htmlFor="si-email">
            Email
          </label>
          <input
            ref={email}
            className="a-input"
            id="si-email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </div>
        <div className="a-field">
          <span className="a-field__label">
            <label htmlFor="si-pw">Password</label>
            <a className="a-link" href="/forgot-password">
              Forgot password?
            </a>
          </span>
          <PasswordInput
            id="si-pw"
            name="password"
            autoComplete="current-password"
            required
            aria-describedby="si-err"
          />
        </div>
        <p className="m-formStatus -fail" id="si-err" role="alert">
          {error ||
            (oauthError
              ? (OAUTH_ERRORS[oauthError] ?? 'That sign in didn’t work. Try again, or sign in with your password.')
              : '')}
        </p>
        <button className="a-button -primary -block" type="submit">
          Sign in with email
        </button>
      </form>
    </div>
  );
}

/** Google's "G", in its four colours, as Google asks sign-in buttons to show it */
function GoogleMark() {
  return (
    <svg className="a-oauth__mark" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** Discord's mark, in its blurple */
function DiscordMark() {
  return (
    <svg className="a-oauth__mark" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#5865F2"
        d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.61 1.26a18.27 18.27 0 0 0-5.49 0 12.64 12.64 0 0 0-.62-1.26.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.36 1.22 1.99a.08.08 0 0 0 .09.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42z"
      />
    </svg>
  );
}
