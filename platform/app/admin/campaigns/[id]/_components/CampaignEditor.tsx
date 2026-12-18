'use client';
/* AIC Creator Platform: the campaign's details on its admin page: name, product details and photo link, dates, and
   the brief creators read (brief, do's, don'ts, what to post; one per line). Save changes writes them all
   (lib/server/records.ts updateCampaign). The product can only change before any link is made. Below, the
   campaign's state: end it today, archive it, or reopen it. */
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { DatePicker } from '@/components/ui/DatePicker';
import { fieldsOf, submit } from '@/lib/actions';
import { setCampaignState, updateCampaign } from '@/lib/actions/forms';
import type { AdminCampaign } from '@/lib/data/admin';

function Lines({
  id,
  name,
  label,
  help,
  value,
}: {
  id: string;
  name: string;
  label: string;
  help: string;
  value: string[];
}) {
  return (
    <div className="a-field">
      <label className="a-field__label" htmlFor={id}>
        {label} <span className="a-field__tag">Optional</span>
      </label>
      <textarea
        className="a-input"
        id={id}
        name={name}
        rows={4}
        defaultValue={value.join('\n')}
        aria-describedby={id + '-help'}
      />
      <p className="a-field__help" id={id + '-help'}>
        {help}
      </p>
    </div>
  );
}

export function CampaignEditor({ c }: { c: AdminCampaign }) {
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  /* the page reads the campaign again after every change, so the form, this panel and the header always agree */
  const state = c.state;
  const endsToday = state === 'Live' && c.endsOn === new Date().toISOString().slice(0, 10);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const ok = await submit(updateCampaign, fieldsOf(e.currentTarget));
    setBusy(false);
    if (!ok) return;
    toast('Saved. Creators see the new details on the campaign’s page and invite.');
    router.refresh();
  }

  async function change(next: 'end' | 'archive' | 'reopen') {
    setBusy(true);
    const ok = await submit(setCampaignState, { campaign: c.id, state: next });
    setBusy(false);
    if (!ok) return;
    setAsking(false);
    router.refresh();
    toast(
      next === 'end'
        ? 'The campaign ends today.'
        : next === 'archive'
          ? 'Archived. Creators and the brand no longer see it as open, and no new links are made for it.'
          : 'Reopened. The campaign is live again.',
    );
  }

  return (
    <>
      <form className="m-card o-campEdit" noValidate onSubmit={save} aria-labelledby="ce-title">
        <h2 className="o-settings__title" id="ce-title">
          Campaign details
        </h2>
        <input type="hidden" name="campaign" value={c.id} />
        <div className="a-field">
          <label className="a-field__label" htmlFor="ce-name">
            Campaign name
          </label>
          <input className="a-input" id="ce-name" name="campaign_name" type="text" defaultValue={c.name} required />
        </div>
        <div className="m-fieldRow">
          <div className="a-field">
            <label className="a-field__label" htmlFor="ce-pname">
              Product name
            </label>
            <input
              className="a-input"
              id="ce-pname"
              name="product_name"
              type="text"
              defaultValue={c.productName === c.productAsin ? '' : c.productName}
              placeholder={c.productAsin ? 'Shown as ' + c.productAsin + ' until named' : ''}
            />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor="ce-pline">
              Product line <span className="a-field__tag">Optional</span>
            </label>
            <input className="a-input" id="ce-pline" name="product_line" type="text" defaultValue={c.productLine} />
          </div>
        </div>
        <div className="a-field">
          <label className="a-field__label" htmlFor="ce-product">
            Amazon product
          </label>
          <input
            className="a-input"
            id="ce-product"
            name="amazon_product"
            type="text"
            defaultValue={c.productAsin}
            readOnly={c.links > 0}
            aria-describedby="ce-product-help"
          />
          <p className="a-field__help" id="ce-product-help">
            {c.links > 0
              ? 'Creators already have links to this product, so it can’t change. To promote another product, create a new campaign.'
              : 'Paste the product page link or its ASIN. Every tracking link in this campaign points here.'}
          </p>
        </div>
        <div className="a-field">
          <label className="a-field__label" htmlFor="ce-image">
            Product image link <span className="a-field__tag">Optional</span>
          </label>
          <input
            className="a-input"
            id="ce-image"
            name="image"
            type="url"
            inputMode="url"
            defaultValue={c.image}
            placeholder="https://m.media-amazon.com/images/I/…jpg"
            aria-describedby="ce-image-help"
          />
          <p className="a-field__help" id="ce-image-help">
            On the product page on Amazon, right-click the main photo and copy the image address. Creators see it on the
            invite and the campaign page.
          </p>
        </div>
        <div className="m-fieldRow">
          <div className="a-field">
            <label className="a-field__label" htmlFor="ce-start">
              Starts
            </label>
            <DatePicker id="ce-start" name="starts" defaultValue={c.startsOn} />
          </div>
          <div className="a-field">
            <label className="a-field__label" htmlFor="ce-end">
              Ends <span className="a-field__tag">Optional</span>
            </label>
            <DatePicker
              id="ce-end"
              name="ends"
              key={c.endsOn}
              defaultValue={c.endsOn || undefined}
              optional
              placeholder="No end date"
            />
          </div>
        </div>
        <div className="a-field">
          <label className="a-field__label" htmlFor="ce-brief">
            Brief <span className="a-field__tag">Optional</span>
          </label>
          <textarea
            className="a-input"
            id="ce-brief"
            name="brief"
            rows={5}
            defaultValue={c.brief}
            aria-describedby="ce-brief-help"
          />
          <p className="a-field__help" id="ce-brief-help">
            What the campaign is about and what you want creators to say. Shown on the invite and the campaign page.
          </p>
        </div>
        <Lines id="ce-dos" name="dos" label="Do’s" help="One per line." value={c.dos} />
        <Lines id="ce-donts" name="donts" label="Don’ts" help="One per line." value={c.donts} />
        <Lines
          id="ce-deliv"
          name="deliverables"
          label="What to post"
          help="One per line, for example: 2 Reels a week with the ManyChat keyword."
          value={c.deliverables}
        />
        <div className="m-card__actions">
          <button type="submit" className="a-button -primary" disabled={busy}>
            Save changes
          </button>
        </div>
      </form>

      <section className="m-card o-campEdit" aria-labelledby="cs-title">
        <h2 className="o-settings__title" id="cs-title">
          Campaign state
        </h2>
        <p className="o-settings__body">
          {state === 'Archived'
            ? 'Archived: hidden from lists, and no new links are made. Sales from links already clicked still count.'
            : state === 'Ended'
              ? 'Ended. Every sale Amazon still reports on its links counts towards the creators’ statements.'
              : endsToday
                ? 'Today is its last day.'
                : 'Ending a campaign keeps its figures and links. Archiving also closes it to new creators and stops new links.'}
        </p>
        <div className="m-card__actions">
          {state === 'Live' && !endsToday ? (
            <button type="button" className="a-button -secondary" disabled={busy} onClick={() => change('end')}>
              End today
            </button>
          ) : null}
          {state !== 'Archived' && !asking ? (
            <button type="button" className="a-button -danger" disabled={busy} onClick={() => setAsking(true)}>
              Archive
            </button>
          ) : null}
          {state !== 'Archived' && asking ? (
            <>
              <span className="u-note">
                {'Archive ' + c.name + '? Open invites to it stop working. You can reopen it later.'}
              </span>
              <button type="button" className="a-button -secondary" disabled={busy} onClick={() => setAsking(false)}>
                Keep it
              </button>
              <button type="button" className="a-button -danger" disabled={busy} onClick={() => change('archive')}>
                Archive it
              </button>
            </>
          ) : null}
          {state === 'Ended' || state === 'Archived' || endsToday ? (
            <button type="button" className="a-button -secondary" disabled={busy} onClick={() => change('reopen')}>
              Reopen
            </button>
          ) : null}
        </div>
      </section>
    </>
  );
}
