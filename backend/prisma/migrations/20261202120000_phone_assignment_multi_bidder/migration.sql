-- An operations user can be on the line with several phone bidders on the same lot
-- (a phone bidder is still on one line per lot: itemId + bidderId stays unique)

-- DropIndex
DROP INDEX "lot_phone_assignments_itemId_operatorId_key";

-- CreateIndex
CREATE INDEX "lot_phone_assignments_itemId_operatorId_idx" ON "lot_phone_assignments"("itemId", "operatorId");
