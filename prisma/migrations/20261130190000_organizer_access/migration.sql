CREATE TYPE "OrganizerAccessStatus" AS ENUM ('pending', 'active', 'revoked');

CREATE TABLE "OrganizerAccess" (
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "OrganizerAccessStatus" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OrganizerAccess_pkey" PRIMARY KEY ("email")
);

CREATE TABLE "OrganizerAccessChange" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "status" "OrganizerAccessStatus" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrganizerAccessChange_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizerAccessChange_email_fkey"
        FOREIGN KEY ("email") REFERENCES "OrganizerAccess"("email") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "OrganizerAccessChange_email_createdAt_idx" ON "OrganizerAccessChange"("email", "createdAt");
