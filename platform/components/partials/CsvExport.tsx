/* AIC Creator Platform: the CSV export card (brand and admin reports): choose what to export and a date range; the
   server builds the file from the stored figures for those dates (lib/server/exports.ts). The brand card exports
   its own brand; the admin card picks a brand, or every brand, and can also export statements. */
import { asc, isNull } from 'drizzle-orm';
import { brands } from '@/db/schema';
import { db } from '@/lib/server/db';
import { CsvExportCard } from './CsvExportCard';

export async function CsvExport({ admin = false, brandId }: { admin?: boolean; brandId?: string }) {
  const all = admin
    ? await db()
        .select({ id: brands.id, name: brands.name })
        .from(brands)
        .where(isNull(brands.archivedAt))
        .orderBy(asc(brands.name))
    : [];
  return <CsvExportCard brandId={admin ? undefined : brandId} brands={admin ? all : undefined} />;
}
