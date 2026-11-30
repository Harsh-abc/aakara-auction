-- CreateTable
CREATE TABLE "lot_phone_assignments" (
    "id" BIGSERIAL NOT NULL,
    "itemId" BIGINT NOT NULL,
    "operatorId" BIGINT NOT NULL,
    "bidderId" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lot_phone_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lot_phone_assignments_operatorId_idx" ON "lot_phone_assignments"("operatorId");

-- CreateIndex
CREATE INDEX "lot_phone_assignments_bidderId_idx" ON "lot_phone_assignments"("bidderId");

-- CreateIndex
CREATE UNIQUE INDEX "lot_phone_assignments_itemId_operatorId_key" ON "lot_phone_assignments"("itemId", "operatorId");

-- CreateIndex
CREATE UNIQUE INDEX "lot_phone_assignments_itemId_bidderId_key" ON "lot_phone_assignments"("itemId", "bidderId");

-- AddForeignKey
ALTER TABLE "lot_phone_assignments" ADD CONSTRAINT "lot_phone_assignments_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "auction_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_phone_assignments" ADD CONSTRAINT "lot_phone_assignments_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lot_phone_assignments" ADD CONSTRAINT "lot_phone_assignments_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
