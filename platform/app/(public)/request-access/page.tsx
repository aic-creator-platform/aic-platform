import type { Metadata } from 'next';
import { CheckedInput, FieldError } from '@/components/ui/Form';
import { Icon } from '@/components/ui/Icon';
import { StepForm, StepView, Steps } from '@/components/ui/Steps';
import { requestAccess } from '@/lib/actions/forms';
import { OG_IMAGE } from '@/lib/site';

const DESCRIPTION =
  'For Amazon brands and agencies. Track creator sales by creator, campaign and placement, from the tracking link to the monthly statement.';

export const metadata: Metadata = {
  title: 'Request access: AIC Creator Platform',
  description: DESCRIPTION,
  openGraph: {
    type: 'website',
    siteName: 'AIC Creator Platform',
    locale: 'en_US',
    title: 'Request access: AIC Creator Platform',
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const RULES = {
  name: { error: 'Enter your name.' },
  work_email: { error: 'Enter an email we can reply to.' },
  you_are: { error: 'Choose one.', group: true },
  brand_registry: { error: 'Choose one.', group: true },
};

const YOU_ARE: [string, string][] = [
  ['brand', 'A brand'],
  ['agency', 'An agency'],
];

const REGISTRY: [string, string][] = [
  ['enrolled', 'Enrolled'],
  ['vendor', "We're a vendor"],
  ['not-yet', 'Not yet'],
  ['not-sure', 'Not sure'],
];

/* what happens after a request, in the order it happens */
const NEXT: [string, string][] = [
  ['i-check', 'The AIC team checks that your brand qualifies'],
  ['i-mail', 'They set up your account and email you an invite'],
  ['i-amazon', 'You connect Amazon Ads and see what each creator sells'],
];

function Picks({ name, options }: { name: string; options: [string, string][] }) {
  return (
    <div className="m-picks">
      {options.map(([value, label]) => (
        <label key={value} className="m-pick">
          <input type="radio" name={name} value={value} />
          {label}
        </label>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="t-public u-onNavy">
        <div className="u-container o-joinPage">
          <Steps initial="form">
            {/* one composed screen: the pitch on the left and a short form on the right */}
            <StepView step="form" className="o-join">
              <div className="o-join__intro">
                <h1 className="o-join__title">Request access to AIC</h1>
                <p className="o-join__lead">
                  For Amazon brands and agencies. Tell us about your brand, and the AIC team will set up your account.
                </p>
              </div>
              <ol className="o-join__next" aria-label="What happens next">
                {NEXT.map(([icon, text]) => (
                  <li key={text}>
                    <span className="a-iconTile">
                      <Icon name={icon} />
                    </span>
                    {text}
                  </li>
                ))}
              </ol>
              <StepForm className="o-join__card u-onLight" next="sent" rules={RULES} action={requestAccess}>
                <div className="m-fieldRow">
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ra-name">
                      Your name
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ra-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      aria-describedby="ra-name-err"
                    />
                    <FieldError name="name" id="ra-name-err" />
                  </div>
                  <div className="a-field">
                    <label className="a-field__label" htmlFor="ra-email">
                      Work email
                    </label>
                    <CheckedInput
                      className="a-input"
                      id="ra-email"
                      name="work_email"
                      type="email"
                      autoComplete="email"
                      aria-describedby="ra-email-err"
                    />
                    <FieldError name="work_email" id="ra-email-err" />
                  </div>
                </div>
                <div className="a-field">
                  <label className="a-field__label" htmlFor="ra-co">
                    Company name
                  </label>
                  <input className="a-input" id="ra-co" name="company_name" type="text" autoComplete="organization" />
                </div>
                <fieldset className="a-field" aria-describedby="ra-type-err">
                  <legend className="a-field__label">You are</legend>
                  <Picks name="you_are" options={YOU_ARE} />
                  <FieldError name="you_are" id="ra-type-err" />
                </fieldset>
                <fieldset className="a-field" aria-describedby="ra-br-help ra-br-err">
                  <legend className="a-field__label">Brand Registry</legend>
                  <Picks name="brand_registry" options={REGISTRY} />
                  <p className="a-field__help" id="ra-br-help">
                    Amazon Attribution works for brands enrolled in Brand Registry and for vendors.
                  </p>
                  <FieldError name="brand_registry" id="ra-br-err" />
                </fieldset>
                <button className="a-button -primary -block o-join__submit" type="submit">
                  Send request
                  <Icon name="i-arrow" className="a-svg a-button__arrow" />
                </button>
              </StepForm>
            </StepView>
            <StepView step="sent" className="o-joinDone">
              <h2 className="o-join__title" tabIndex={-1}>
                Thanks, your request is in
              </h2>
              <p className="o-join__lead">
                The AIC team will reply by email. If your brand qualifies, they&apos;ll set up your account and send you
                an invite to set your password.
              </p>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- plain anchor on purpose: every route loads in full (Home's load sequence runs from the head script) */}
              <a className="a-button -primary o-joinDone__home" href="/">
                Back to home
              </a>
            </StepView>
          </Steps>
        </div>
      </div>
    </main>
  );
}
