-- AlterTable
ALTER TABLE "lot_phone_assignments" ADD COLUMN     "assignedById" BIGINT;

-- AddForeignKey
ALTER TABLE "lot_phone_assignments" ADD CONSTRAINT "lot_phone_assignments_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
