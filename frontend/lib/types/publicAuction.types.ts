import type { AuctionStatus, AuctionType } from "./auction.types";
import type { StoredLotSize } from "@/utils/dimensions";

// shape of GET /api/auction/public and /public/featured
export interface PublicAuction {
    uuid: string;
    title: string;
    slug: string;
    short_description: string | null;
    coverImageUrl: string | null;
    /** the list-row image; falls back to the cover when null */
    thumbnailImageUrl: string | null;
    status: AuctionStatus;
    auctionType: AuctionType;
    startTime: string;
    endTime: string;
    timezone: string;
    isOnline: boolean;
    venue: string | null;
    registrationRequired: boolean;
    registrationStarts: string | null;
    registrationDeadline: string | null;
    /** false = proxy bidding is switched off for the sale (no "Proxy bid" buttons) */
    proxyBiddingEnabled: boolean;
    category: { name: string } | null;
    currency: { code: string; symbol: string | null };
    lotCount: number;
    /** only on GET /public/:auctionUuid */
    description?: string | null;
    /** only on GET /public/:auctionUuid — plain text, shown before registering */
    termsAndConditions?: string | null;
}

export type LotStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "SOLD" | "UNSOLD" | "PASSED" | "WITHDRAWN";

// money and counts arrive as strings (Decimal / BigInt on the server)
export interface PublicLot {
    uuid: string;
    itemNumber: string;
    title: string;
    artistName: string | null;
    medium: string | null;
    yearCreated: string | null;
    status: LotStatus;
    startingPrice: string;
    estimateLow: string | null;
    estimateHigh: string | null;
    currentBid: string | null;
    bidCount: string;
    scheduledStartAt: string;
    scheduledEndAt: string;
    currency: { code: string; symbol: string | null };
    dimension: StoredLotSize | null;
    image: string | null;
    /** special lot — shown with the special-lot icon next to "Lot N" */
    isSpecial?: boolean;
    /** sold lots in lot lists: hammer price + buyer's premium */
    soldPrice?: string | null;
}

/** MANUAL = placed online, FLOOR = entered by the auctioneer for a paddle in the room, PHONE = entered by operations for a phone bidder */
export type BidSource = "MANUAL" | "PROXY" | "FLOOR" | "PHONE";

// one rung of the bid ladder — bidders stay anonymous
export interface PublicBid {
    uuid: string;
    amount: string;
    source: BidSource;
    placedAt: string;
    /** the bidder's paddle number (bidders are never shown by name) */
    paddle: string | null;
}

export interface PublicLotMedia {
    url: string;
    thumbnailUrl: string | null;
    caption: string | null;
    mediaType: "IMAGE" | "VIDEO";
}

export interface PublicLotWinner {
    /** the winner's paddle number (never their name) */
    paddle: string | null;
    hammerPrice: string;
    buyerPremium: string;
    /** hammer price + buyer's premium */
    totalPrice: string;
}

// shape of lot on GET /api/auction/public/:auctionUuid/lots/:lotUuid
export interface PublicLotDetail extends PublicLot {
    /** free text, e.g. "1913" or "c. 1920" */
    artistBirthYear: string | null;
    artistDeathYear: string | null;
    description: string | null;
    catalogueNote: string | null;
    /** sub-category / category name, e.g. "Painting" */
    artworkType: string | null;
    provenance: string | null;
    /** PURCHASE | INHERITANCE | GIFT | AUCTION | COMMISSION | OTHER */
    acquisitionMethod: string | null;
    /** "YYYY-MM-DD" */
    acquisitionDate: string | null;
    authenticateBy: string | null;
    authenticatedAt: string | null;
    overallCondition: string | null;
    frameCondition: string | null;
    conditionReport: string | null;
    // detailedConditionNotes: string | null;
    restorationHistory: string | null;
    exhibitionHistory: string | null;
    publicationHistory: string | null;
    media: PublicLotMedia[];
    /** paddle of the bidder holding the current bid */
    leadingPaddle: string | null;
    /** smallest amount the next bid may be */
    nextBid: string;
    /** set once the lot is hammered sold */
    winner: PublicLotWinner | null;
    /** highest first — the first one is leading */
    bids: PublicBid[];
}

export interface PublicLotPage {
    auction: PublicAuction & { auctioneer: string | null };
    lot: PublicLotDetail;
    /** every lot in the sale, in lot order */
    lots: PublicLot[];
}

export type PublicLotSort = "status" | "lot" | "estimate-asc" | "estimate-desc" | "bid-desc";

export interface GetPublicLotsParams {
    auctionUuid: string;
    search?: string;
    sort?: PublicLotSort;
    page?: number;
    limit?: number;
}

export interface PublicLotsPage {
    lots: PublicLot[];
    /** the next lot to open (after the live one, or the first when none is live) */
    upNextUuid?: string | null;
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

export type PublicAuctionTab = "upcoming" | "past";

export interface GetPublicAuctionsParams {
    type: PublicAuctionTab;
    search?: string;
    page?: number;
    limit?: number;
}

export interface PublicAuctionsPage {
    auctions: PublicAuction[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface AuctionRegistrationResult {
    auctionUuid: string;
    paddleNumber: string;
}
