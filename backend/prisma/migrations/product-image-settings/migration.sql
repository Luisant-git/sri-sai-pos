-- Add product image URL and separate product image feature toggles in Settings
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
ALTER TABLE "Settings" ADD COLUMN IF NOT EXISTS "enableProductImage" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Settings" ADD COLUMN IF NOT EXISTS "enableMfgProductImage" BOOLEAN NOT NULL DEFAULT false;
