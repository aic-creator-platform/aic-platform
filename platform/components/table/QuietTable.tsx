/* AIC Creator Platform: the quiet table as pages use it. A server component: it reads the two lookups every table
   may need (the stock portraits by creator name, and the six form weeks) and hands the rest to DataTable.

   cols      "Header:type" joined by "|", in display order; "Header=Shown:type" shows a different header.
             Types: text (default), lead, meta, num, money, settle, pill, person, link, suffix, form, places,
             toggle, wait
   sub       the column shown under a person or lead cell (for example Handle)
   avatar    initials | portrait (portrait falls back to initials when there is no stock photo)
   label     the table's accessible name
   filter    the column the box's status chips filter on
   rowlinks  "Column>/route/>Id column": that column's cells link to the row's own record
   select    adds a checkbox column (the box's bulk bar)
   action    "Label" adds a last column with a secondary button; "Label@Column=Value" only on matching rows;
             "Label>/route" makes it a link
   rows      "1-20" a slice of the rows
   caption   a visible note under the table
   id        the table's id
   sheet     each row opens this side sheet of its own figures (see sheets.ts)
   join      { data, match, photo, line }: a lead cell gets the photo and line from another table
   unit      "Column> unit": words shown after that column's value only when the table is stacked as cards (390)
   arialabel a template for the lead link's accessible name, "[Column]" filled from the row
   linkbase  the display string a suffix column completes; type "suffix"
   photos    "Name>folder/file;...": a joined row's photo, overriding the joined table's
   cards     "Column|Column": under 641px the table stacks as cards
   photocls  "Name>-class;...": a variant class on that row's joined photo
   thumbsizes the sizes attribute for joined photos (default 44px)
   hash      lead links to this page's hash views are built from the row name ("Holiday sets" > #holiday-sets)
   allplaces "Label@index": adds an "all three" placements column at that index
   extra     "Header:Value": one more pill column with the same value on every row
   rowid     a Handle column (the id is the handle) or any value (the id is the first column's slug)
   rowdata   a column whose value the screen reads from the row (applications: the applicant's answer)
   settlerow a column whose "Settling" value puts a row's money in the settling style
   empty     the line shown when filters leave nothing */
import { getFormWeeks, listFeaturedCreators } from '@/lib/data';
import { DataTable, type DataTableProps } from './DataTable';

export async function QuietTable(props: Omit<DataTableProps, 'portraits' | 'weeks'>) {
  const [people, weeks] = await Promise.all([listFeaturedCreators(), getFormWeeks()]);
  const portraits = Object.fromEntries(people.map((p) => [p.name, p.img]));
  return <DataTable {...props} portraits={portraits} weeks={weeks} />;
}
