import { z } from "zod";

// auction_items money columns are Decimal(12, 2)
const MAX_AMOUNT = 9_999_999_999.99;

const money = (label) =>
    z.coerce
        .number({ message: `${label} must be a number` })
        .positive(`${label} must be more than zero`)
        .max(MAX_AMOUNT, `${label} is too large`)
        .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, `${label} can have at most 2 decimal places`)
        .transform((value) => Math.round(value * 100) / 100);

export const placeBidSchema = z.object({
    amount: money("Bid"),
});

export const setProxyBidSchema = z.object({
    maxAmount: money("Maximum bid"),
});

// dashboard: a super admin sets a bidder's proxy — the bidder in the path
export const bidderUuidParamSchema = z.object({
    bidderUuid: z.uuid({ message: "Invalid bidder id" }),
});

// dashboard: proxy bids — filters shared by the list, the summary and the CSV export
const optionalText = (max) => z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(max).optional());
const optionalUuid = (label) => z.preprocess((v) => (v === "" ? undefined : v), z.uuid({ message: `Invalid ${label} id` }).optional());

export const proxyBidFiltersSchema = z.object({
    search: optionalText(200),
    auctionUuid: optionalUuid("auction"),
    lotUuid: optionalUuid("lot"),
    stage: z.preprocess((v) => (v === "" || v === "all" ? undefined : v), z.enum(["waiting", "live", "closed", "withdrawn"]).optional()),
    ip: optionalText(64),
    userUuid: optionalUuid("user"),
});

export const getProxyBidsQuerySchema = proxyBidFiltersSchema.extend({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const proxyBidSummaryQuerySchema = z.object({ auctionUuid: optionalUuid("auction"), lotUuid: optionalUuid("lot") });

// dashboard: switch proxy bids on / off for an auction
export const setProxyBiddingSchema = z.object({
    enabled: z.boolean({ message: "enabled must be true or false" }),
});

// console: a bid the auctioneer enters for a paddle in the room ("#1042" or "1042")
export const placeFloorBidSchema = z.object({
    paddleNumber: z.coerce
        .string()
        .trim()
        .transform((value) => value.replace(/^#/, ""))
        .pipe(z.string().min(1, "Enter the bidder's paddle number").max(20, "Paddle number is too long")),
    amount: money("Bid"),
    // the next bid the console showed when the auctioneer entered this one (optional: refused if the ask has moved)
    expectedNextBid: z.coerce.number().positive().optional(),
});

// phone assignments (super admin): which operations user calls which phone bidder on a lot
export const phoneAssignmentSchema = z.object({
    operatorUuid: z.uuid({ message: "Pick an operations user" }),
    bidderUuid: z.uuid({ message: "Pick a phone bidder" }),
});

export const operatorUuidParamSchema = z.object({
    operatorUuid: z.uuid({ message: "Invalid operations user id" }),
});

export const phoneAssignmentsQuerySchema = z.object({
    auctionUuid: optionalUuid("auction"),
});

// phone console: a bid for the phone bidder on the caller's line
export const placePhoneBidSchema = z.object({
    amount: money("Bid"),
    // which phone bidder on the caller's line (needed when they have several on the lot)
    bidderUuid: optionalUuid("phone bidder"),
});

// remove one phone bidder from an operator's line (without it: all of theirs on the lot)
export const releasePhoneBidderQuerySchema = z.object({
    bidderUuid: optionalUuid("phone bidder"),
});

// console: a line the auctioneer sends to everyone watching ("Fair warning", or their own words)
export const lotCalloutSchema = z.object({
    message: z
        .string({ message: "Enter a message" })
        .trim()
        .min(1, "Enter a message")
        .max(160, "Keep the message under 160 characters"),
});
