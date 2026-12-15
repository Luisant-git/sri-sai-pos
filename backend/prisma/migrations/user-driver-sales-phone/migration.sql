-- Add optional vehicle driver phone and sales person phone numbers to User
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "driverPhone" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "salesPersonPhone" TEXT;
