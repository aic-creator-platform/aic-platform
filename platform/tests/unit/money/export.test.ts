/* The finance export (formula-safe, quoted CSV) and reconciliation (locked against paid, by month and by batch).
   May 2024 belongs to this file alone, so its month totals are exact. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { db } from '@/lib/server/db';
import { FINANCE_HEAD, financeExport, payoutBatches, reconciliation } from '@/lib/server/money/export';
import { computeMonth } from '@/lib/server/money/statements';
import { addAdjustment, approveStatements, lockStatements, markPaid } from '@/lib/server/money/workflow';
import type { Viewer } from '@/lib/server/viewer';
import { hasDb } from '../support/db';
import { closeDb, makeUser, makeWorld, sale, SETTINGS, statementOf, type World } from './fixtures';

const TODAY = '2024-07-01'; // May 2024 is final and ready to lock (after Jun 28)
const ctx = { today: TODAY, settings: SETTINGS };

describe.skipIf(!hasDb)('finance export and reconciliation', () => {
  let admin: Viewer;
  let w: World;
  let ids: string[];
  afterAll(closeDb);

  beforeAll(async () => {
    admin = await makeUser('admin');
    w = await makeWorld({
      brandName: 'Haverly, "Skin" Co',
      names: ['=HYPERLINK("http://evil.example","click")', 'Ana Ferreira', '+Plus Creator', 'Zoe @home'],
    });
    // what Ana asked for on her profile: finance pays from it
    await db()
      .update(s.creators)
      .set({ payoutMethod: 'wise', payoutEmail: 'ana.pay@test.example' })
      .where(eq(s.creators.id, w.creators[1].id));
    const cents = [100_000, 50_000, 30_000, 20_000];
    for (const [i, c] of w.creators.entries()) await sale(c.links.manychat, '2024-05-10', cents[i]);
    await computeMonth('2024-05', { brandIds: [w.brandId], ...ctx });
    ids = [];
    for (const c of w.creators) ids.push((await statementOf(c.id, w.brandId, '2024-05'))!.id);
    // creator 0: refund then paid by PayPal; creator 1: paid by bank; creator 2: locked, unpaid; creator 3: final
    await addAdjustment(admin, { statementId: ids[0], kind: 'refund', amountCents: 2_240, note: 'Refund' }, ctx);
    await approveStatements(admin, ids.slice(0, 3), ctx);
    await lockStatements(admin, ids.slice(0, 3), ctx);
    await markPaid(admin, { ids: [ids[0]], paidOn: '2024-07-01', method: 'paypal', reference: '-AIC-PAY-2406-P' }, ctx);
    await markPaid(admin, { ids: [ids[1]], paidOn: '2024-07-01', method: 'bank', reference: 'AIC-PAY-2406-B' }, ctx);
  });

  it('writes one formula-safe, quoted row per statement with the paid fields', async () => {
    const r = await financeExport(admin, '2024-05', { ip: null });
    expect(r.filename).toBe('aic-statements-for-finance-2024-05.csv');
    // approved, locked and paid only: a statement nobody has approved yet isn't finance's to pay
    expect(r.rows).toBe(3);
    const lines = r.csv.split('\r\n');
    expect(lines[0]).toBe(FINANCE_HEAD.map((h) => `"${h}"`).join(','));
    expect(lines).toHaveLength(5); // head, 3 rows, and the closing line break
    expect(lines[4]).toBe('');
    const brand = '"Haverly, ""Skin"" Co"';
    const row = (name: string) => lines.find((l) => l.startsWith(name))!;
    // the creator named as a formula gets its apostrophe; so does a reference starting with a dash
    const evil = row(`"'=HYPERLINK(""http://evil.example"",""click"")",`);
    expect(evil).toMatch(/^"'=HYPERLINK\(""http:\/\/evil\.example"",""click""\)","cr-[a-z0-9]+@test\.example",/);
    expect(
      evil.endsWith(`,${brand},"2024-05",100.00,0.00,-22.40,77.60,"Paid","2024-07-01","PayPal","'-AIC-PAY-2406-P",,`),
    ).toBe(true);
    expect(row('"Ana Ferreira"')).toMatch(
      /,"2024-05",50\.00,0\.00,0\.00,50\.00,"Paid","2024-07-01","Bank transfer","AIC-PAY-2406-B","Wise","ana\.pay@test\.example"$/,
    );
    expect(row(`"'+Plus Creator"`)).toMatch(/,30\.00,0\.00,0\.00,30\.00,"Locked",,,,,$/);
    expect(row(`"Zoe @home"`)).toBeUndefined();
    // the export itself is in the audit log
    const [a] = await db()
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.action, 'statements.export'), eq(s.auditLog.actorUserId, admin.userId)));
    expect(a).toMatchObject({ actorUserId: admin.userId, after: { month: '2024-05', rows: 3 } });
  });

  it('is for admins only and checks the month', async () => {
    const brandUser = await makeUser('brand');
    await expect(financeExport(brandUser, '2024-05')).rejects.toThrow(/access/);
    await expect(financeExport(admin, '2024-13')).rejects.toThrow(/Choose a month/);
  });

  it('reconciles a month: locked against paid, with the unpaid statements', async () => {
    const [may] = await reconciliation(admin, { month: '2024-05' });
    expect(may).toMatchObject({
      month: '2024-05',
      label: 'May 2024',
      statements: 4,
      lockedCount: 3,
      lockedCents: 7_760 + 5_000 + 3_000,
      paidCount: 2,
      paidCents: 7_760 + 5_000,
      unpaidCount: 1,
      unpaidCents: 3_000,
      batchCents: 7_760 + 5_000,
      balanced: true,
    });
    // lockedOn is when the lock was recorded (the real clock), not the "today" the test pins for the calendar
    expect(may.unpaid).toEqual([
      {
        id: ids[2],
        creatorId: w.creators[2].id,
        creator: '+Plus Creator',
        brand: 'Haverly, "Skin" Co',
        totalCents: 3_000,
        lockedOn: new Date().toISOString().slice(0, 10),
      },
    ]);
    const all = await reconciliation(admin, { months: 120 });
    expect(all.find((m) => m.month === '2024-05')).toMatchObject({ unpaidCents: 3_000 });
    expect(all.find((m) => m.month === '2024-05')!.unpaid).toBeUndefined();
  });

  it('lists payout batches with their statements, and whether they add up', async () => {
    const batches = await payoutBatches(admin, { month: '2024-05' });
    expect(batches.map((b) => [b.methodLabel, b.reference, b.statements, b.totalCents, b.balanced]).sort()).toEqual(
      [
        ['Bank transfer', 'AIC-PAY-2406-B', 1, 5_000, true],
        ['PayPal', '-AIC-PAY-2406-P', 1, 7_760, true],
      ].sort(),
    );
    const brandUser = await makeUser('brand');
    await expect(reconciliation(brandUser)).rejects.toThrow(/access/);
    await expect(payoutBatches(brandUser)).rejects.toThrow(/access/);
  });
});
