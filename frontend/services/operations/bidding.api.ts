import { reportBidRoundTrip } from "@/lib/networkHealth"

import { apiConnector } from "../apiConnector"
import { auctionEndPoints, biddingEndPoints } from "../api"
import type {
    AuctionActivity,
    AuctionConsole,
    BidResult,
    ExecuteProxiesResult,
    HammerResult,
    BidderRef,
    LotCallout,
    MyLotStanding,
    PhoneAssignments,
    PhoneConsole,
    PhoneConsoleLot,
} from "@/lib/types/bidding.types"

const {
    MY_LOT_STANDING_API,
    PLACE_BID_API,
    SET_PROXY_BID_API,
    AUCTION_ACTIVITY_API,
    AUCTION_CONSOLE_API,
    FLOOR_BID_API,
    EXECUTE_PROXIES_API,
    LOT_CALLOUT_API,
    PHONE_CONSOLE_API,
    PHONE_CONSOLE_LOT_API,
    PHONE_BID_API,
    PHONE_ASSIGNMENTS_API,
    LOT_PHONE_ASSIGNMENTS_API,
} = biddingEndPoints
const { HAMMER_LOT_API } = auctionEndPoints

const authHeader = (token: string | null) => ({ Authorization: `Bearer ${token}` })

// a bid's trip to the server and back — a slow one tells the network banner bids are late here
async function timedBid<T>(request: () => Promise<T>): Promise<T> {
    const started = performance.now()
    try {
        return await request()
    } finally {
        reportBidRoundTrip(performance.now() - started)
    }
}

// the signed-in bidder's registration, position and proxy on one lot
export async function getMyLotStanding(lotUuid: string, token: string | null): Promise<MyLotStanding> {
    const response = await apiConnector({ method: "GET", url: MY_LOT_STANDING_API(lotUuid), header: authHeader(token) })
    return response.data.data
}

// both return the backend message — it says whether the bidder leads or was topped by a proxy
export async function placeBid(lotUuid: string, amount: number, token: string | null): Promise<{ message: string; data: BidResult }> {
    const response = await timedBid(() =>
        apiConnector({
            method: "POST",
            url: PLACE_BID_API(lotUuid),
            body: { amount },
            header: authHeader(token),
        })
    )
    return { message: response.data.message, data: response.data.data }
}

export async function setProxyBid(lotUuid: string, maxAmount: number, token: string | null): Promise<{ message: string; data: BidResult }> {
    const response = await timedBid(() =>
        apiConnector({
            method: "POST",
            url: SET_PROXY_BID_API(lotUuid),
            body: { maxAmount },
            header: authHeader(token),
        })
    )
    return { message: response.data.message, data: response.data.data }
}

// dashboard: bid feed, totals, top bidders and proxies in play
export async function getAuctionActivity(auctionUuid: string, token: string | null): Promise<AuctionActivity> {
    const response = await apiConnector({ method: "GET", url: AUCTION_ACTIVITY_API(auctionUuid), header: authHeader(token) })
    return response.data.data
}

// console: the sale's live lot, its position, bid log and floor paddles
export async function getAuctionConsole(auctionUuid: string, token: string | null): Promise<AuctionConsole> {
    const response = await apiConnector({ method: "GET", url: AUCTION_CONSOLE_API(auctionUuid), header: authHeader(token) })
    return response.data.data
}

// console: a bid the auctioneer enters for a paddle in the room
export async function placeFloorBid(
    lotUuid: string,
    paddleNumber: string,
    amount: number,
    token: string | null,
    // the next bid the console showed: the server refuses the bid if another one landed first
    expectedNextBid?: string
): Promise<{ message: string; data: BidResult }> {
    const response = await timedBid(() =>
        apiConnector({
            method: "POST",
            url: FLOOR_BID_API(lotUuid),
            body: { paddleNumber, amount, ...(expectedNextBid ? { expectedNextBid } : {}) },
            header: authHeader(token),
        })
    )
    return { message: response.data.message, data: response.data.data }
}

// console, hammer step 1: place the lot's proxy bids — the highest takes the lead
export async function executeProxies(lotUuid: string, token: string | null): Promise<{ message: string; data: ExecuteProxiesResult }> {
    const response = await apiConnector({ method: "POST", url: EXECUTE_PROXIES_API(lotUuid), header: authHeader(token) })
    return { message: response.data.message, data: response.data.data }
}

// console: the auctioneer's words to everyone watching the live lot ("Fair warning", or their own)
export async function sendLotCallout(lotUuid: string, message: string, token: string | null): Promise<LotCallout> {
    const response = await apiConnector({
        method: "POST",
        url: LOT_CALLOUT_API(lotUuid),
        body: { message },
        header: authHeader(token),
    })
    return response.data.data
}

// phone console: the sale's lots and the phone bidder on your line for each
export async function getPhoneConsole(auctionUuid: string, token: string | null): Promise<PhoneConsole> {
    const response = await apiConnector({ method: "GET", url: PHONE_CONSOLE_API(auctionUuid), header: authHeader(token) })
    return response.data.data
}

// phone console: one lot — position, bids and its phone bidders
export async function getPhoneConsoleLot(lotUuid: string, token: string | null): Promise<PhoneConsoleLot> {
    const response = await apiConnector({ method: "GET", url: PHONE_CONSOLE_LOT_API(lotUuid), header: authHeader(token) })
    return response.data.data
}

// phone assignments (super admin): an auction's lots, phone bidders, operations users and the mapping
export async function getPhoneAssignments(auctionUuid: string | null, token: string | null): Promise<PhoneAssignments> {
    const url = auctionUuid ? `${PHONE_ASSIGNMENTS_API}?auctionUuid=${encodeURIComponent(auctionUuid)}` : PHONE_ASSIGNMENTS_API
    const response = await apiConnector({ method: "GET", url, header: authHeader(token) })
    return response.data.data
}

// phone assignments: put a phone bidder on an operations user's line for a lot (replaces theirs)
export async function assignPhoneBidder(
    lotUuid: string,
    operatorUuid: string,
    bidderUuid: string,
    token: string | null
): Promise<{ message: string; data: { lotUuid: string; operator: BidderRef; bidder: BidderRef } }> {
    const response = await apiConnector({
        method: "PUT",
        url: LOT_PHONE_ASSIGNMENTS_API(lotUuid),
        body: { operatorUuid, bidderUuid },
        header: authHeader(token),
    })
    return { message: response.data.message, data: response.data.data }
}

// phone assignments: remove one of an operations user's phone bidders for a lot (no bidderUuid: all of theirs)
export async function removePhoneAssignment(
    lotUuid: string,
    operatorUuid: string,
    token: string | null,
    bidderUuid?: string | null
): Promise<{ message: string }> {
    const response = await apiConnector({
        method: "DELETE",
        url: `${LOT_PHONE_ASSIGNMENTS_API(lotUuid)}/${operatorUuid}${bidderUuid ? `?bidderUuid=${encodeURIComponent(bidderUuid)}` : ""}`,
        header: authHeader(token),
    })
    return { message: response.data.message }
}

// phone console: a bid for one of the phone bidders on your line
export async function placePhoneBid(
    lotUuid: string,
    amount: number,
    token: string | null,
    bidderUuid?: string | null
): Promise<{ message: string; data: BidResult }> {
    const response = await timedBid(() =>
        apiConnector({
            method: "POST",
            url: PHONE_BID_API(lotUuid),
            body: bidderUuid ? { amount, bidderUuid } : { amount },
            header: authHeader(token),
        })
    )
    return { message: response.data.message, data: response.data.data }
}

// console: sell the live lot to its leader — bidCount is what the auctioneer saw, so a later bid stops it
export async function hammerLot(lotUuid: string, bidCount: number, token: string | null): Promise<{ message: string; data: HammerResult }> {
    const response = await apiConnector({
        method: "POST",
        url: HAMMER_LOT_API(lotUuid),
        body: { bidCount },
        header: authHeader(token),
    })
    return { message: response.data.message, data: response.data.data }
}
