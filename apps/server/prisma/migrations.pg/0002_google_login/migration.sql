-- "passwordHash" becomes optional: accounts created with Google have none.
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;

-- Google account linked to the user (the stable `sub` claim).
ALTER TABLE "User" ADD COLUMN "googleId" TEXT;
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
