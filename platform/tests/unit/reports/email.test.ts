/* The report emails as sent (lib/server/reports/email.ts): every value escaped, links and images absolute, a plain
   text part, inline styles only. No database. */
import { describe, expect, it } from 'vitest';
import { monthlyReportEmail, weeklyReportEmail } from '@/lib/server/reports/email';
import type { MonthlyReportData, WeeklyReportData } from '@/lib/types';

const EVIL = '<img src=x onerror="alert(1)">&\'';
const links = { appUrl: 'https://app.aicattribution.example' };

const weekly: WeeklyReportData = {
  brand: EVIL + '\r\nBcc: someone@example.com',
  week: { from: 'Nov 16', to: 'Nov 22' },
  final: 12848.91,
  sinceFinal: 0,
  sinceDays: [],
  settling: 19870.15,
  settlingDays: { from: 'Nov 23', to: 'Dec 6' },
  places: [
    { placement: 'manychat', clicks: 1593, sales: 5833.41 },
    { placement: 'link-in-bio', clicks: 1467, sales: 4085.95 },
    { placement: 'facebook-bio-button', clicks: 1015, sales: 2929.55 },
  ],
  top: { name: '<b>Imani</b> "Brooks"', sales: 2490.87 },
};

const monthly: MonthlyReportData = {
  allFinal: false,
  brand: 'Haverly <Skin>',
  month: 'November',
  final: 31506.6,
  settling: 18227.08,
  settlingFrom: 'Nov 19',
  places: [
    { placement: 'manychat', clicks: 7060, sales: 14304, settling: 8275 },
    { placement: 'link-in-bio', clicks: 6500, sales: 10019.26, settling: 5796 },
    { placement: 'facebook-bio-button', clicks: 4497, sales: 7183.34, settling: 4156 },
  ],
  top: [
    { name: 'Imani <script>alert(1)</script>', sales: 6107.56 },
    { name: 'Sadie Quinn', sales: 3215.8 },
  ],
};

describe('report emails', () => {
  it('escapes every value in the weekly HTML and keeps the subject on one line', () => {
    const m = weeklyReportEmail('ana@haverly.example', weekly, links);
    expect(m.html).not.toContain('<img src=x');
    expect(m.html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
    expect(m.html).not.toContain('<b>Imani</b>');
    expect(m.html).toContain('&lt;b&gt;Imani&lt;/b&gt; &quot;Brooks&quot;');
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.subject).toContain('$12,848.91 in final sales from creators');
    expect(m.to).toBe('ana@haverly.example');
  });

  it('escapes creator names in the monthly HTML', () => {
    const m = monthlyReportEmail('ana@haverly.example', monthly, links);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('Imani &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(m.html).toContain('Haverly &lt;Skin&gt;');
    expect(m.html).toContain('Your November in creator sales');
  });

  it('uses absolute links and images from APP_URL, and no app classes or stylesheets', () => {
    for (const m of [
      weeklyReportEmail('a@b.example', weekly, links),
      monthlyReportEmail('a@b.example', monthly, links),
    ]) {
      expect(m.html).toContain('href="https://app.aicattribution.example/brand"');
      expect(m.html).toContain('href="https://app.aicattribution.example/brand/reports"');
      expect(m.html).toContain('src="https://app.aicattribution.example/brand/aic-lockup-600.png"');
      const relative = [...m.html.matchAll(/(?:href|src)="([^"]*)"/g)]
        .map((x) => x[1])
        .filter((u) => !u.startsWith('https://'));
      expect(relative).toEqual([]);
      expect(m.html).not.toMatch(/class="|<link |<style/);
    }
  });

  it('has a plain text part with the figures, and skips the since-the-week line when nothing turned final', () => {
    const w = weeklyReportEmail('a@b.example', weekly, links);
    expect(w.text).toContain('Final sales from creators: $12,848.91');
    expect(w.text).toContain('$19,870.15 is still settling from clicks Nov 23 to Dec 6.');
    expect(w.text).not.toContain('more is final');
    expect(w.text).toContain('Top creator this week: <b>Imani</b> "Brooks", $2,490.87');
    const later = weeklyReportEmail(
      'a@b.example',
      { ...weekly, sinceFinal: 1200, sinceDays: ['Nov 23', 'Nov 24'] },
      links,
    );
    expect(later.text).toContain('Since Nov 22: $1,200.00 more is final, from Nov 23 and Nov 24, and ');
    expect(later.html).toContain('more is final, from Nov 23 and Nov 24');
    const m = monthlyReportEmail('a@b.example', monthly, links);
    expect(m.text).toContain('- ManyChat: $14,304.00 plus $8,275 settling (7,060 clicks)');
    expect(m.text).toContain('- Imani <script>alert(1)</script>: $6,107.56');
  });

  it('says so when a week had no creator sales', () => {
    const m = weeklyReportEmail('a@b.example', { ...weekly, top: { name: '', sales: 0 } }, links);
    expect(m.html).toContain('No creator sales this week.');
  });
});
