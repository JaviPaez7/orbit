-- "passwordHash" becomes optional: accounts created with Google have none.
-- SQLite cannot drop NOT NULL in place, and rebuilding "User" would cascade to
-- every table that references it, so the column is swapped instead.
ALTER TABLE "User" ADD COLUMN "passwordHash_nullable" TEXT;
UPDATE "User" SET "passwordHash_nullable" = "passwordHash";
ALTER TABLE "User" DROP COLUMN "passwordHash";
ALTER TABLE "User" RENAME COLUMN "passwordHash_nullable" TO "passwordHash";

-- Google account linked to the user (the stable `sub` claim).
ALTER TABLE "User" ADD COLUMN "googleId" TEXT;
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
