-- AlterTable
ALTER TABLE "public"."apiKeys"
ALTER COLUMN "discordId" SET NOT NULL,
ALTER COLUMN "createdAt" SET NOT NULL;
