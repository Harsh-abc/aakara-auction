-- A bidder's bidding limit per auction (overrides their default users.biddingLimit for that sale)

-- CreateTable
CREATE TABLE "auction_bidding_limits" (
    "id" BIGSERIAL NOT NULL,
    "auctionId" BIGINT NOT NULL,
    "userId" BIGINT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "setById" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auction_bidding_limits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auction_bidding_limits_userId_idx" ON "auction_bidding_limits"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "auction_bidding_limits_auctionId_userId_key" ON "auction_bidding_limits"("auctionId", "userId");

-- AddForeignKey
ALTER TABLE "auction_bidding_limits" ADD CONSTRAINT "auction_bidding_limits_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bidding_limits" ADD CONSTRAINT "auction_bidding_limits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auction_bidding_limits" ADD CONSTRAINT "auction_bidding_limits_setById_fkey" FOREIGN KEY ("setById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
