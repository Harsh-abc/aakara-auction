import type { AuctionStatus, AuctionType, FeeCalculationType } from "./auction.types"
import type { BidSource, LotStatus, PublicBid } from "./publicAuction.types"

// money and counts arrive as strings, like the rest of the API

export type Currency = { code: string; symbol: string | null }

export type LotRegistration = "NOT_REGISTERED" | "PENDING" | "VERIFIED"

// GET /api/bidding/lots/:lotUuid/me
export interface MyLotStanding {
    lotUuid: string
    itemNumber: string
    title: string
    status: LotStatus
    auctionStatus: AuctionStatus
    currency: Currency
    registration: LotRegistration
    paddleNumber: string | null
    currentBid: string | null
    bidCount: string
    /** null once bidding is over */
    nextBid: string | null
    /** the next valid bid and the two steps of the increment chart above it; empty once bidding is over */
    bidOptions: string[]
    /** the maximums a proxy bid picks from: the low estimate (the next valid bid once past it) and the steps of the increment chart above it, up to 5× the high estimate */
    proxyOptions: string[]
    /** the steps after proxyOptions, to the end of the increment chart — offered behind "View more" */
    proxyMoreOptions: string[]
    leading: boolean
    /** the bidder's proxy (maximum) bid on this lot */
    proxyMax: string | null
    canBid: boolean
    /** staff switched proxy bids on for this auction (Proxy Bids page) */
    proxyEnabled: boolean
    canProxy: boolean
}

// POST /bids and /proxy
export interface BidResult {
    lotUuid: string
    itemNumber: string
    status: LotStatus
    currency: Currency
    currentBid: string | null
    bidCount: string
    nextBid: string
    leading: boolean
    proxyMax: string | null
    /** when the bidder's proxy was accepted — equal maximums go to the earliest */
    proxySetAt: string | null
    /** bids this call put on the ladder (including proxies that answered) */
    bidsPlaced: number
}

// ---------------------------------------------------------------------
// socket events
// ---------------------------------------------------------------------

/** "lot:update" — a lot's new position. A status-only update carries just the ids and status. */
export interface LiveLotUpdate {
    auctionUuid: string
    lotUuid: string
    itemNumber: string
    status: LotStatus
    currency?: Currency
    currentBid?: string | null
    bidCount?: string
    nextBid?: string
    leadingPaddle?: string | null
    /** new bids, newest first */
    bids?: PublicBid[]
    /** when the server sent it (ms, server clock) — to measure how late bids reach the page */
    sentAt?: number
}

/** "auction:status" */
export interface LiveAuctionStatus {
    auctionUuid: string
    status: AuctionStatus
}

/** "auction:viewers" — people watching the sale's live room (each account / browser once) */
export interface AuctionViewers {
    auctionUuid: string
    count: number
    /** increases with every new count, so a late-arriving older one can be ignored */
    version: number
}

/** "lot:callout" — the auctioneer's words to the room ("Fair warning", "Going once") */
export interface LotCallout {
    id: string
    auctionUuid: string
    lotUuid: string
    itemNumber: string
    message: string
    /** ISO time it was sent */
    at: string
}

/** "bid:outbid" — sent only to the bidder who lost the lead */
export interface OutbidNotice {
    auctionUuid: string
    lotUuid: string
    itemNumber: string
    title: string
    currentBid: string | null
    nextBid: string
    currency: Currency
}

/** "proxy:outbid" — sent only to a proxy holder whose maximum is now out of play */
export interface ProxyOutbidNotice extends OutbidNotice {
    /** the proxy's maximum */
    maxBid: string
}

/** "lot:won" — sent to the buyer alone once their lot is sold */
export interface LotWonNotice {
    auctionUuid: string
    auctionTitle: string | null
    lotUuid: string
    itemNumber: string
    title: string
    artistName: string | null
    hammerPrice: string
    currency: Currency
}

/** "lot:live" — a lot went on the block: every tab for a public sale, registered bidders for an invite-only one */
export interface LotLiveNotice {
    auctionUuid: string
    auctionTitle: string | null
    lotUuid: string
    itemNumber: string
    title: string
    artistName: string | null
    image: string | null
}

// ---------------------------------------------------------------------
// dashboard
// ---------------------------------------------------------------------

export interface BidderRef {
    uuid: string | null
    paddle: string | null
    name: string | null
}

// staff see the paddle on `bidder`
export interface StaffBid extends Omit<PublicBid, "paddle"> {
    bidder: BidderRef | null
}

export interface BiddingStats {
    totalBids: number
    manualBids: number
    proxyBids: number
    bidders: number
}

/** "bid:new" — staff room only */
export interface StaffBidEvent extends Required<Omit<LiveLotUpdate, "bids">> {
    title: string
    bids: StaffBid[]
    /** the next ask and the two steps above it */
    bidOptions: string[]
    stats: BiddingStats
}

export interface ActivityFeedItem extends StaffBid {
    lotUuid: string
    itemNumber: string
    title: string | null
}

export interface ActiveProxy {
    lotUuid: string
    itemNumber: string
    title: string | null
    maxAmount: string
    currency: Currency
    placedAt: string
    leading: boolean
    bidder: BidderRef | null
}

// GET /api/bidding/auctions/:auctionUuid/activity
export interface AuctionActivity {
    auction: { uuid: string; title: string; status: AuctionStatus; currency: Currency }
    stats: BiddingStats & { recentBids: number; proxiesInPlay: number }
    feed: ActivityFeedItem[]
    topBidders: { bidder: BidderRef | null; bids: number }[]
    proxies: ActiveProxy[]
}

// ---------------------------------------------------------------------
// auctioneer console
// ---------------------------------------------------------------------

export interface ConsoleLot {
    uuid: string
    itemNumber: string
    title: string
    artistName: string | null
    medium: string | null
    yearCreated: string | null
    status: LotStatus
    category: string | null
    imageUrl: string | null
    startingPrice: string
    reservePrice: string | null
    estimateLow: string | null
    estimateHigh: string | null
    currency: Currency
}

export interface ConsolePosition {
    currentBid: string | null
    bidCount: string
    nextBid: string
    /** the next ask and the two steps above it; empty unless the auction is LIVE */
    bidOptions: string[]
    reserveMet: boolean
    leader: (BidderRef & { source: BidSource }) | null
}

// GET /api/bidding/auctions/:auctionUuid/console
export interface AuctionConsole {
    /** the latest lot sold in this sale (for the green "sold" banner on every staff console) */
    lastSale: HammerResult | null
    auction: {
        uuid: string
        title: string
        status: AuctionStatus
        auctionType: AuctionType
        currency: Currency
        lotCount: number
        closedLots: number
    }
    /** the sale's active BUYER_PREMIUM fees */
    buyerPremium: { name: string; calculationType: FeeCalculationType; value: string }[]
    /** the lot to open when none is live */
    nextLot: { uuid: string; itemNumber: string; title: string; status: LotStatus } | null
    /** the live lot (null between lots) */
    lot: ConsoleLot | null
    position: ConsolePosition | null
    /** the live lot's bids, newest first */
    bids: StaffBid[]
    /**
     * paddles verified on the live lot — those holding a proxy on it first, then phone bidders interested in it.
     * `proxyMax` is their maximum; `phoneBidder`: marked "Phone bidder" on their user page;
     * `phoneInterest`: a phone bidder who picked this lot on Manage Bidders
     */
    floorBidders: (BidderRef & { paddle: string; proxyMax: string | null; phoneBidder: boolean; phoneInterest: boolean })[]
    /** proxy bids on the live lot, placed when the auctioneer clicks Sell */
    proxyBook: { count: number; topMax: string | null }
    /** the sale's BID_INCREMENT rules (empty: the house increment chart applies) */
    incrementRules?: IncrementRule[]
}

export interface IncrementRule {
    valueType: "FIXED" | "PERCENTAGE"
    rangeMin: number | string | null
    rangeMax: number | string | null
    value: number | string
}

// ---------------------------------------------------------------------
// phone bidding console (operations / super admin)
// ---------------------------------------------------------------------

export interface PhoneConsoleLotRow {
    uuid: string
    itemNumber: string
    title: string
    artistName: string | null
    status: LotStatus
    /** a phone bidder can be put on a line for it (not yet offered, live, or a re-offer) */
    canAssign: boolean
    /** the phone bidders on your line for this lot (an operations user can have several) */
    myBidders: BidderRef[]
}

// GET /api/bidding/auctions/:auctionUuid/phone-console
export interface PhoneConsole {
    auction: { uuid: string; title: string; status: AuctionStatus; currency: Currency; lotCount: number; closedLots: number }
    liveLotUuid: string | null
    lots: PhoneConsoleLotRow[]
}

export interface PhoneBidderOption extends BidderRef {
    paddle: string
    /** picked this lot on Manage Bidders */
    phoneInterest: boolean
    proxyMax: string | null
    /** whose line they're on for this lot (null = free) */
    line: { mine: boolean; operator: string | null } | null
}

// GET /api/bidding/lots/:lotUuid/phone-console
export interface PhoneConsoleLot {
    lot: ConsoleLot
    auctionStatus: AuctionStatus
    canAssign: boolean
    /** null unless the lot is live */
    position: ConsolePosition | null
    /** newest first */
    bids: StaffBid[]
    proxyBook: { count: number; topMax: string | null }
    phoneBidders: PhoneBidderOption[]
    /** the phone bidders on your line for this lot */
    myBidders: BidderRef[]
}

// GET /api/bidding/phone-assignments — super admin maps operations users to phone bidders, lot by lot
export interface PhoneAssignmentLot {
    uuid: string
    itemNumber: string
    title: string
    artistName: string | null
    status: LotStatus
    canAssign: boolean
    /** phone bidders verified on the lot (interested ones first) */
    phoneBidders: { uuid: string; paddle: string; name: string | null; phoneInterest: boolean }[]
    assignments: {
        operator: { uuid: string; name: string | null }
        bidder: BidderRef
        assignedBy: string | null
        updatedAt: string
        /** set when the pair no longer holds (user not in Operations, bidder no longer a phone bidder here) */
        problem: string | null
    }[]
}

export interface PhoneAssignments {
    auctions: { uuid: string; title: string; status: AuctionStatus; startTime: string }[]
    operators: { uuid: string; name: string | null; email: string; active: boolean }[]
    auction: { uuid: string; title: string; status: AuctionStatus; startTime: string } | null
    lots: PhoneAssignmentLot[]
}

// POST /api/bidding/lots/:lotUuid/execute-proxies — hammer step 1
export interface ExecuteProxiesResult {
    lotUuid: string
    proxyCount: number
    /** bids the proxies just placed (0 = none could top the standing bid) */
    proxyBidsPlaced: number
    currentBid: string | null
    bidCount: string
    leader: BidderRef | null
}

// POST /api/auction/lots/:lotUuid/hammer
export interface HammerResult {
    lot: { uuid: string; itemNumber: string; title: string; status: LotStatus; currentBid: string; bidCount: string }
    currency: Currency
    hammerPrice: string
    buyerPremium: string
    totalAmountDue: string
    winner: BidderRef
}
