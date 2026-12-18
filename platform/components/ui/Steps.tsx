'use client';
/* AIC Creator Platform: step flows (onboarding, password reset, request access, application, invite).

   <Steps> holds the step on screen; one <StepView> shows at a time. A step moves on when its form passes its
   checks and its action answers OK (<StepForm>), or when a step button's action does (<StepButton>, Connect
   Amazon Ads). After a move the new step's heading takes focus and the page goes back to the top. The progress
   list follows (<StepItem>, <StepSr>): done, current and not started. `fromUrl` opens a step from the link
   (?step=2 opens Connect, ?closed the closed invite). The data-steps and data-step-view attributes stay, because
   the stylesheet styles them. */
import { useOnce } from '@/lib/hooks/useOnce';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type FormEvent,
  type ReactNode,
} from 'react';
import { fieldsOf, send, submit } from '@/lib/actions';
import type { Answer, Fields } from '@/lib/actions/forms';
import { cx } from '@/lib/cx';
import { useFormCheck, type Rule } from '@/lib/hooks/useFormCheck';
import { prefersReducedMotion } from '@/lib/hooks/useMedia';
import { useSearch } from '@/lib/hooks/useUrl';
import { FormCheckProvider } from './Form';

type Ctx = {
  current: string;
  /** a step has moved since load (the progress list switches from its first paint to the live state) */
  moved: boolean;
  /** the step whose heading should take focus once it shows */
  focusing: string | null;
  done: () => void;
  go: (step: string) => void;
  /** the placements picked in a step form, once one is sent (creator onboarding shows only their links) */
  picked: string[] | null;
  setPicked: (p: string[]) => void;
  order: string[];
};

const StepsContext = createContext<Ctx | null>(null);

export function useSteps(): Ctx {
  const c = useContext(StepsContext);
  if (!c) throw new Error('step parts go inside <Steps>');
  return c;
}

const NONE: Record<string, Rule> = {};

const SR: Record<'done' | 'now' | 'later', string> = { done: ', Done', now: ', Current step', later: ', Not started' };

export function Steps({
  initial,
  order = [],
  fromUrl = [],
  children,
}: {
  initial: string;
  /** the steps of the progress list, in order */
  order?: string[];
  /** a query parameter that opens a step: { param, value } (value omitted: the parameter is present) */
  fromUrl?: { param: string; value?: string; step: string }[];
  children: ReactNode;
}) {
  const [current, setCurrent] = useState(initial);
  const [moved, setMoved] = useState(false);
  const [focusing, setFocusing] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[] | null>(null);
  const search = useSearch();
  const applied = useRef(false);

  const go = (step: string) => {
    setCurrent(step);
    setMoved(true);
    setFocusing(step);
  };

  /* the link's step, once the real query is known (the first render matches the prerendered page) */
  useEffect(() => {
    if (applied.current || !search) return;
    applied.current = true;
    const q = new URLSearchParams(search);
    const hit = fromUrl.find((r) => (r.value === undefined ? q.get(r.param) !== null : q.get(r.param) === r.value));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the query is only known after hydration
    if (hit) go(hit.step);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the query arrives
  }, [search]);

  return (
    <StepsContext.Provider
      value={{ current, moved, focusing, done: () => setFocusing(null), go, picked, setPicked, order }}
    >
      {children}
    </StepsContext.Provider>
  );
}

/** one step's view; when it becomes the step on screen, its heading takes focus and the page goes to the top */
export function StepView({
  step,
  as: As = 'div',
  children,
  ...rest
}: ComponentPropsWithoutRef<'div'> & { step: string; as?: 'div' | 'section' }) {
  const s = useSteps();
  const ref = useRef<HTMLDivElement>(null);
  const on = s.current === step;
  useEffect(() => {
    if (!on || s.focusing !== step) return;
    const el = ref.current;
    if (!el) return;
    window.scrollTo(0, 0);
    (el.querySelector<HTMLElement>('h1, h2') ?? el).focus();
    s.done();
  }, [on, s, step]);
  const props = { ...rest, 'data-step-view': step, hidden: !on, children };
  return As === 'section' ? <section {...props} ref={ref} /> : <div {...props} ref={ref} />;
}

/** a step's form: its checks (rules by field name), then its action; on OK the next step */
export function StepForm({
  next,
  rules = NONE,
  action,
  picks = false,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<'form'>, 'onSubmit' | 'onInput' | 'action'> & {
  next: string;
  rules?: Record<string, Rule>;
  action?: (f: Fields) => Promise<Answer>;
  /** the form's `placements` boxes are the picks later steps follow */
  picks?: boolean;
}) {
  const s = useSteps();
  const check = useFormCheck(rules);
  const [busy, once] = useOnce();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!check.check(form)) return;
    const fields = fieldsOf(form);
    void once(async () => {
      if (action && !(await submit(action, fields))) return;
      if (picks) s.setPicked(([] as string[]).concat(fields.placements ?? []));
      s.go(next);
    });
  };
  return (
    <FormCheckProvider value={check}>
      <form noValidate method="post" {...rest} aria-busy={busy} onSubmit={onSubmit} onInput={check.onInput}>
        {children}
      </form>
    </FormCheckProvider>
  );
}

/** a button that sends an action (with fixed `fields`, such as an invite token) and moves on (Accept invite) */
export function StepButton({
  next,
  action,
  fields,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<'button'>, 'onClick'> & {
  next: string;
  action?: (f: Fields) => Promise<Answer>;
  fields?: Fields;
}) {
  const s = useSteps();
  const [busy, once] = useOnce();
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      onClick={() => void once(async () => (!action || (await submit(action, fields))) && s.go(next))}
    >
      {children}
    </button>
  );
}

/** brand onboarding: Connect Amazon Ads waits for Amazon, then the profile step. The wait is at least
    1.6s from the press (300ms with reduced motion), however quickly the action answers. */
export function ConnectStep({
  next,
  action,
  fields = {},
  laterHref,
}: {
  next: string;
  /** answers { ok, url } when connecting starts: the browser goes to url (Amazon's consent page) */
  action?: (f: Fields) => Promise<Answer>;
  fields?: Fields;
  laterHref: string;
}) {
  const s = useSteps();
  const [waiting, setWaiting] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const connect = async () => {
    setWaiting(true);
    if (action) {
      const a = await send(action, fields);
      if (a.ok && 'url' in a && typeof a.url === 'string') {
        window.location.assign(a.url);
        return;
      }
      if (!a.ok) {
        setWaiting(false);
        window.dispatchEvent(new CustomEvent('aic:action-error', { detail: a.error }));
        return;
      }
    }
    const started = Date.now();
    const wait = prefersReducedMotion() ? 300 : 1600;
    timer.current = window.setTimeout(
      () => {
        setWaiting(false);
        s.go(next);
      },
      Math.max(0, wait - (Date.now() - started)),
    );
  };
  return (
    <>
      <p className="m-formStatus" role="status">
        {waiting ? 'Waiting for Amazon to confirm' : ''}
      </p>
      <div className="o-auth__acts">
        <button className="a-button -primary" type="button" disabled={waiting} onClick={connect}>
          Connect Amazon Ads
        </button>
        <a className="a-button -secondary" href={laterHref}>
          Do this later
        </a>
      </div>
    </>
  );
}

const ItemContext = createContext<'done' | 'now' | 'later' | null>(null);

/** one item of a progress list. Before any move it keeps its first paint (`startNow`, and StepSr's `start`) */
export function StepItem({
  step,
  className,
  startNow = false,
  children,
}: {
  step: string;
  className: string;
  startNow?: boolean;
  children: ReactNode;
}) {
  const s = useSteps();
  const at = s.order.indexOf(s.current);
  const k = s.order.indexOf(step);
  const state: 'done' | 'now' | 'later' = at < 0 ? 'done' : k < at ? 'done' : k === at ? 'now' : 'later';
  return (
    <ItemContext.Provider value={s.moved ? state : null}>
      <li
        className={
          s.moved
            ? cx(className, state === 'done' && 'is-done', state === 'now' && 'is-now')
            : cx(className, startNow && 'is-now')
        }
        aria-current={s.moved && state === 'now' ? 'step' : undefined}
      >
        {children}
      </li>
    </ItemContext.Provider>
  );
}

/** the item's state for screen readers (", Current step"); `start` is its text before any move */
export function StepSr({ start = '' }: { start?: string }) {
  const state = useContext(ItemContext);
  return <span className="sr-only">{state ? SR[state] : start}</span>;
}

/** whether a placement was left out of the picks sent earlier in the flow (none are, until a pick is sent) */
export function useLeftOut(placement: string): boolean {
  const s = useSteps();
  return !!s.picked && !s.picked.includes(placement);
}
