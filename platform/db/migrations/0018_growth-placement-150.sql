ALTER TYPE "public"."placement" ADD VALUE 'manychat-growth' BEFORE 'link-in-bio';--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT "campaigns_rates_range";--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT "campaigns_rates_all_or_none";--> statement-breakpoint
ALTER TABLE "invite_links" DROP CONSTRAINT "invite_links_rates_range";--> statement-breakpoint
ALTER TABLE "commission_rules" DROP CONSTRAINT "commission_rules_rates_range";--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "rate_manychat_growth_bps" integer;--> statement-breakpoint
ALTER TABLE "invite_links" ADD COLUMN "rate_manychat_growth_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD COLUMN "rate_manychat_growth_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- the growth link starts on each rule's ManyChat rate, so nobody earns 0% on it by surprise
UPDATE "campaigns" SET "rate_manychat_growth_bps" = "rate_manychat_bps" WHERE "rate_manychat_bps" IS NOT NULL;--> statement-breakpoint
UPDATE "invite_links" SET "rate_manychat_growth_bps" = "rate_manychat_bps";--> statement-breakpoint
UPDATE "commission_rules" SET "rate_manychat_growth_bps" = "rate_manychat_bps";--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_rates_range" CHECK (rate_manychat_bps between 0 and 15000 and rate_link_in_bio_bps between 0 and 15000 and rate_fb_bio_bps between 0 and 15000 and rate_manychat_growth_bps between 0 and 15000);--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_rates_all_or_none" CHECK ((rate_manychat_bps is null) = (rate_link_in_bio_bps is null) and (rate_link_in_bio_bps is null) = (rate_fb_bio_bps is null) and (rate_fb_bio_bps is null) = (rate_manychat_growth_bps is null));--> statement-breakpoint
ALTER TABLE "invite_links" ADD CONSTRAINT "invite_links_rates_range" CHECK (rate_manychat_bps between 0 and 15000 and rate_link_in_bio_bps between 0 and 15000 and rate_fb_bio_bps between 0 and 15000 and rate_manychat_growth_bps between 0 and 15000);--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_rates_range" CHECK (rate_manychat_bps between 0 and 15000 and rate_link_in_bio_bps between 0 and 15000 and rate_fb_bio_bps between 0 and 15000 and rate_manychat_growth_bps between 0 and 15000);