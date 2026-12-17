CREATE TABLE "unsplit_daily_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"creator_id" uuid,
	"day" date NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"detail_page_views" integer DEFAULT 0 NOT NULL,
	"add_to_carts" integer DEFAULT 0 NOT NULL,
	"purchases" integer DEFAULT 0 NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"sales_cents" bigint DEFAULT 0 NOT NULL,
	"total_detail_page_views" integer DEFAULT 0 NOT NULL,
	"total_add_to_carts" integer DEFAULT 0 NOT NULL,
	"total_purchases" integer DEFAULT 0 NOT NULL,
	"total_units_sold" integer DEFAULT 0 NOT NULL,
	"total_sales_cents" bigint DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unsplit_daily_metrics" ADD CONSTRAINT "unsplit_daily_metrics_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unsplit_daily_metrics" ADD CONSTRAINT "unsplit_daily_metrics_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unsplit_daily_metrics" ADD CONSTRAINT "unsplit_daily_metrics_creator_id_creators_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."creators"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unsplit_daily_metrics_brand_day_idx" ON "unsplit_daily_metrics" USING btree ("brand_id","day");--> statement-breakpoint
CREATE INDEX "unsplit_daily_metrics_creator_idx" ON "unsplit_daily_metrics" USING btree ("creator_id","day");--> statement-breakpoint
CREATE VIEW "public"."all_daily_metrics" AS (
  select l.brand_id, l.campaign_id, l.creator_id, l.placement, m.link_id, m.day, m.clicks, m.detail_page_views,
    m.add_to_carts, m.purchases, m.units_sold, m.sales_cents, m.total_detail_page_views, m.total_add_to_carts,
    m.total_purchases, m.total_units_sold, m.total_sales_cents
  from link_daily_metrics m join tracking_links l on l.id = m.link_id
  union all
  select u.brand_id, u.campaign_id, u.creator_id, null::placement, null::uuid, u.day, u.clicks, u.detail_page_views,
    u.add_to_carts, u.purchases, u.units_sold, u.sales_cents, u.total_detail_page_views, u.total_add_to_carts,
    u.total_purchases, u.total_units_sold, u.total_sales_cents
  from unsplit_daily_metrics u);