-- CreateTable
CREATE TABLE "roster_sectors" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "minPresent" INTEGER NOT NULL DEFAULT 1,
    "closedWeekday" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "roster_sectors_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "roster_settings" (
    "id" INTEGER NOT NULL,
    "maxConsecutiveWork" INTEGER NOT NULL DEFAULT 6,
    "daysOffTogether" BOOLEAN NOT NULL DEFAULT false,
    "sundaysOffPerMonth" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "roster_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roster_staff" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sectorKey" TEXT NOT NULL,
    "note" TEXT,
    "wildcard" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "activeFrom" DATE,
    "activeUntil" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roster_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roster_days_off" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roster_days_off_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roster_staff_name_sectorKey_key" ON "roster_staff"("name", "sectorKey");

-- CreateIndex
CREATE INDEX "roster_days_off_date_idx" ON "roster_days_off"("date");

-- CreateIndex
CREATE UNIQUE INDEX "roster_days_off_staffId_date_key" ON "roster_days_off"("staffId", "date");

-- AddForeignKey
ALTER TABLE "roster_days_off" ADD CONSTRAINT "roster_days_off_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "roster_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

