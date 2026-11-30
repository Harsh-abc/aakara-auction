-- AlterTable
ALTER TABLE "bids" ADD COLUMN     "placedById" BIGINT;

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_placedById_fkey" FOREIGN KEY ("placedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
