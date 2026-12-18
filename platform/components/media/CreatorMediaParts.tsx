'use client';
/* AIC Creator Platform: the parts only Creator > Media has.
   StatTiles: up to four statistic tiles (Views, Likes, Comments to start); the pressed one draws the chart, and
   "Add a statistic" offers the rest by group. YourAccounts: the creator's Instagram and Facebook accounts ranked by
   views, likes, videos or followers in the range. */
import { useEffect, useRef, useState } from 'react';
import { Glyph } from '@/components/partials/SocialConnections';
import { Icon } from '@/components/ui/Icon';
import { cx } from '@/lib/cx';
import { groups } from '@/lib/format';
import {
  change,
  compact,
  matches,
  STATS,
  statPerDay,
  viewsIn,
  type MediaData,
  type MediaFilter,
  type Span,
  type Stat,
} from '@/lib/media';
import type { TrackedAccount } from '@/lib/types';
import { ViewsChart } from './ViewsChart';
import { Dropdown } from '@/components/ui/Dropdown';

const MAX = 4;

function Delta({ cur, prev, vs }: { cur: number; prev: number | null; vs: string }) {
  if (!vs || prev === null) return null;
  const c = change(cur, prev);
  if (c === null) return null;
  const up = c >= 0.05;
  const down = c <= -0.05;
  return (
    <span className={cx('c-stat__delta', up && '-good', down && '-bad')}>
      <Icon name={up ? 'i-up' : down ? 'i-down' : 'i-flat'} />
      {Math.abs(c).toFixed(1) + '%'}
      <span className="sr-only">{(up ? ' up ' : down ? ' down ' : ' flat ') + vs}</span>
    </span>
  );
}

export function StatTiles({
  data,
  f,
  cur,
  prev,
  vs,
  labels,
  rangeText,
}: {
  data: MediaData;
  f: MediaFilter;
  cur: Span;
  prev: Span | null;
  vs: string;
  labels: string[];
  rangeText: string;
}) {
  const [picked, setPicked] = useState<Stat[]>(['views', 'likes', 'comments']);
  const [on, setOn] = useState<Stat>('views');
  const [menu, setMenu] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const out = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setMenu(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenu(false);
      wrap.current?.querySelector<HTMLButtonElement>('.c-addStat__btn')?.focus();
    };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', out);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const total = (k: Stat, s: Span) => statPerDay(data, f, s, k).reduce((a, b) => a + b, 0);
  const meta = (k: Stat) => STATS.find((s) => s.key === k)!;
  const series = statPerDay(data, f, cur, on);
  const posts = statPerDay(data, f, cur, 'posts');
  const shown = meta(on);

  const remove = (k: Stat) => {
    const next = picked.filter((x) => x !== k);
    setPicked(next);
    if (on === k) setOn(next[0]);
  };
  const add = (k: Stat) => {
    setPicked((p) => [...p, k]);
    setOn(k);
    setMenu(false);
  };

  return (
    <section className="m-tile c-stats" aria-label="Media statistics">
      <div className="c-stats__tiles" role="group" aria-label="Statistics: choose one for the chart">
        {picked.map((k) => {
          const m = meta(k);
          const v = total(k, cur);
          return (
            <div className={cx('c-stat', on === k && 'is-on')} key={k}>
              <button type="button" className="c-stat__btn" aria-pressed={on === k} onClick={() => setOn(k)}>
                <span className="c-stat__label">{m.label}</span>
                <span className="c-stat__value">{compact(v)}</span>
                <Delta cur={v} prev={prev ? total(k, prev) : null} vs={vs} />
              </button>
              {picked.length > 1 && (
                <button type="button" className="c-stat__x" aria-label={'Remove ' + m.label} onClick={() => remove(k)}>
                  <Icon name="i-close" />
                </button>
              )}
            </div>
          );
        })}
        {picked.length < MAX && (
          <div className="c-addStat" ref={wrap}>
            <button
              type="button"
              className="c-addStat__btn"
              aria-label="Add a statistic"
              aria-expanded={menu}
              aria-controls="add-stat"
              onClick={() => setMenu((x) => !x)}
            >
              <Icon name="i-plus" />
            </button>
            {menu && (
              <div className="c-addStat__menu" id="add-stat">
                <p className="c-addStat__head">
                  Add a statistic <small>{'up to ' + MAX + ' at once'}</small>
                </p>
                {[...new Set(STATS.map((s) => s.group))].map((g) => (
                  <div className="c-addStat__group" key={g}>
                    <p className="c-addStat__groupName">{g}</p>
                    {STATS.filter((s) => s.group === g).map((s) => (
                      <button
                        type="button"
                        key={s.key}
                        className="c-addStat__item"
                        disabled={picked.includes(s.key)}
                        onClick={() => add(s.key)}
                      >
                        <span>{s.label}</span>
                        <span className="c-addStat__n">{compact(total(s.key, cur))}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="m-mediaStats__chart">
        <div className="m-mediaStats__chartHead">
          <h2 className="m-mediaStats__chartTitle">{shown.label + ' per day'}</h2>
          <span>{rangeText}</span>
        </div>
        <ViewsChart
          labels={labels}
          values={series}
          posts={posts}
          unit={shown.unit}
          label={shown.label + ' per day, ' + rangeText}
        />
      </div>
    </section>
  );
}

type RankBy = 'views' | 'likes' | 'videos' | 'followers';
const RANK_BY: { value: RankBy; label: string }[] = [
  { value: 'views', label: 'Views' },
  { value: 'likes', label: 'Likes' },
  { value: 'videos', label: 'Videos posted' },
  { value: 'followers', label: 'Followers' },
];

export function YourAccounts({
  accounts,
  data,
  f,
  cur,
  rangeText,
}: {
  accounts: TrackedAccount[];
  data: MediaData;
  f: MediaFilter;
  cur: Span;
  rangeText: string;
}) {
  const [by, setBy] = useState<RankBy>('views');
  const [q, setQ] = useState('');
  const rows = accounts
    .filter((a) => !f.platform || a.platform.toLowerCase() === f.platform)
    .filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()))
    .map((a) => {
      let views = 0;
      let likes = 0;
      let videos = 0;
      for (const p of data.posts) {
        // each account's own posts: two Pages are two rows, not one total twice
        if (p.platform !== a.platform.toLowerCase() || p.account !== a.name || !matches(p, f)) continue;
        const v = viewsIn(p, cur);
        views += v;
        likes += v * p.likeRate;
        if (p.day >= cur.from && p.day <= cur.to) videos++;
      }
      return { a, views, likes: Math.round(likes), videos, followers: a.followers };
    })
    .sort((x, y) => y[by] - x[by]);
  const all = rows.reduce((n, r) => n + r.views, 0);
  const col = RANK_BY.find((r) => r.value === by)!.label;

  return (
    <section className="s-list c-yours" aria-labelledby="ya-title">
      <div className="s-list__head c-yours__head">
        <h2 id="ya-title" className="s-list__title">
          Your accounts <span className="c-count">{accounts.length + ' connected'}</span>
        </h2>
        <div className="c-yours__tools">
          <Dropdown
            className="-pill c-yours__by"
            label="Rank by"
            value={by}
            onChange={(v) => setBy(v as RankBy)}
            options={RANK_BY.map((r) => ({ value: r.value, label: 'Rank by: ' + r.label }))}
          />
          <label className="c-yours__find">
            <Icon name="i-search" />
            <span className="sr-only">Find by name</span>
            <input type="search" placeholder="Find by name" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="c-empty">No account matches.</p>
      ) : (
        <ol className="c-yours__rows">
          {rows.map((r, i) => (
            <li className="s-list__row c-yours__row" key={r.a.id}>
              <span className="c-yours__n">{i + 1}</span>
              <span className="c-login__who">
                <Glyph platform={r.a.platform} />
                <span>
                  {r.a.name}
                  <small>
                    {r.a.kind +
                      (by === 'views' && all > 0 ? ', ' + Math.round((r.views / all) * 100) + '% of your views' : '') +
                      (r.a.live ? '' : ', not updating')}
                  </small>
                </span>
              </span>
              <span className="c-yours__val">
                {by === 'videos' ? r.videos : by === 'followers' ? compact(r.followers) : groups(r[by])}
                <small>{by === 'followers' ? 'followers' : col.toLowerCase() + ', ' + rangeText}</small>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
