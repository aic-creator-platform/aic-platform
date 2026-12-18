ALTER TABLE "statement_lines" DROP CONSTRAINT "statement_lines_uq";--> statement-breakpoint
ALTER TABLE "statement_lines" ALTER COLUMN "placement" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_uq" UNIQUE NULLS NOT DISTINCT("statement_id","placement","rate_bps");