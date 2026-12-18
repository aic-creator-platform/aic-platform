'use client';
/* AIC Creator Platform: the Amazon Attribution publisher each placement's creator links are tagged to. Amazon makes
   no link until its placement has one, so this is set once, after the first brand connects (Amazon's list is read
   through a connected brand). Saving also makes every connected brand's waiting links. The ManyChat growth link
   can have its own publisher, or use ManyChat's (left empty). */
import { useState } from 'react';
import { useToast } from '@/components/providers/ToastProvider';
import { Dropdown } from '@/components/ui/Dropdown';
import { fieldsOf, submit } from '@/lib/actions';
import { saveAmazonPublishers } from '@/lib/actions/forms';
import { PLACEMENT_NAME } from '@/lib/placements';
import type { PlacementKind } from '@/lib/types';

type Kind = PlacementKind;
const ORDER: Kind[] = ['manychat', 'manychat-growth', 'facebook-bio-button', 'link-in-bio'];
const FIELD: Record<Kind, string> = {
  manychat: 'publisher_manychat',
  'manychat-growth': 'publisher_manychat_growth',
  'facebook-bio-button': 'publisher_facebook_bio_button',
  'link-in-bio': 'publisher_link_in_bio',
};
const SAME_AS_MANYCHAT = { value: '', label: 'Same as ManyChat' };

export function AmazonPublishers({
  chosen,
  publishers,
}: {
  chosen: Record<Kind, string>;
  /** [] before any brand has connected; null when Amazon didn't answer */
  publishers: { id: string; name: string }[] | null;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (publishers === null)
    return (
      <p className="u-note">
        Amazon didn&apos;t list its publishers just now. Reload this page in a moment to choose them.
      </p>
    );
  if (!publishers.length)
    return (
      <p className="u-note">
        Amazon lists its publishers once a brand has connected Amazon Ads and chosen its advertiser profile. Choose them
        here then: creator links are made only for placements with a publisher.
      </p>
    );

  // a saved publisher Amazon no longer lists still shows, so saving doesn't quietly drop it
  const options = (kind: Kind) => {
    const list = publishers.map((p) => ({ value: p.id, label: p.name }));
    const saved = chosen[kind];
    const all = saved && !list.some((o) => o.value === saved) ? [{ value: saved, label: saved }, ...list] : list;
    return kind === 'manychat-growth' ? [SAME_AS_MANYCHAT, ...all] : all;
  };

  return (
    <form
      className="o-auth__fields"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await submit(saveAmazonPublishers, fieldsOf(e.currentTarget));
        setBusy(false);
        if (ok) toast('Saved. Waiting creator links are being made.');
      }}
    >
      {ORDER.map((kind) => (
        <div className="a-field" key={kind}>
          <label className="a-field__label" htmlFor={'pub-' + kind}>
            {PLACEMENT_NAME[kind]}
          </label>
          <Dropdown
            id={'pub-' + kind}
            name={FIELD[kind]}
            options={options(kind)}
            defaultValue={chosen[kind]}
            placeholder="Choose a publisher"
          />
        </div>
      ))}
      <div className="m-card__actions">
        <button type="submit" className="a-button -primary" disabled={busy}>
          Save publishers
        </button>
      </div>
    </form>
  );
}
