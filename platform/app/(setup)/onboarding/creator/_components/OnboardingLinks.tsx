'use client';
/* AIC Creator Platform: the last onboarding step's links, loaded from the server once the step opens (the links are
   made when the placements are saved). A creator joining without a campaign yet sees where their links will appear. */
import { useEffect, useState } from 'react';
import { LinkRow } from '@/components/partials/LinkRow';
import { useSteps } from '@/components/ui/Steps';
import { myOnboardingLinks } from '@/lib/actions/forms';
import type { PlacementKind } from '@/lib/types';

type Link = { placement: PlacementKind; url: string; campaign: string };

export function OnboardingLinks() {
  const steps = useSteps();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [joined, setJoined] = useState(false);
  const open = steps.current === 'links';
  useEffect(() => {
    if (!open) return;
    let live = true;
    void myOnboardingLinks({}).then((a) => {
      if (!live) return;
      setLinks(a.ok ? a.links : []);
      setJoined(a.ok && a.joined);
    });
    return () => {
      live = false;
    };
  }, [open]);
  if (links === null) return null;
  if (!links.length)
    return (
      <p className="o-auth__lead">
        {joined
          ? 'Your links are being made with Amazon now. They’ll be on your Links page in a minute or two.'
          : 'Your links appear on your Links page as soon as you join a campaign and its brand is connected to Amazon.'}
      </p>
    );
  return (
    <ul className="m-linkSheet__list -page -card">
      {links.map((l) => (
        <LinkRow key={l.campaign + l.placement} placement={l.placement} url={l.url} />
      ))}
    </ul>
  );
}
