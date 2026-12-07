import { ZodError } from "zod";

import {
    assignPhoneBidderService,
    executeProxiesService,
    getAuctionActivityService,
    getAuctionConsoleService,
    getPhoneAssignmentsService,
    getPhoneConsoleLotService,
    getPhoneConsoleService,
    placePhoneBidService,
    releasePhoneBidderService,
    getLotProxyBiddersService,
    getMyLotStandingService,
    getStaffProxyOptionsService,
    placeBidService,
    placeFloorBidService,
    sendLotCalloutService,
    setProxyBidForBidderService,
    setProxyBidService,
} from "../services/bidding.services.js";
import { auctionUuidParamSchema, lotUuidParamSchema } from "../validations/auction.validation.js";
import {
    bidderUuidParamSchema,
    lotCalloutSchema,
    operatorUuidParamSchema,
    phoneAssignmentSchema,
    phoneAssignmentsQuerySchema,
    placeBidSchema,
    placeFloorBidSchema,
    placePhoneBidSchema,
    releasePhoneBidderQuerySchema,
    setProxyBidSchema,
} from "../validations/bidding.validation.js";
import { getClientIp } from "../utils/clientIp.js";

const handleError = (res, error, label, fallback) => {
    if (error instanceof ZodError) {
        return res.status(400).json({
            success: false,
            message: error.issues?.[0]?.message || "Validation failed",
        });
    }
    const status = error.statusCode || 500;
    if (status === 500) console.error(`${label} error:`, error);
    return res.status(status).json({
        success: false,
        message: status === 500 ? fallback : error.message,
        // e.g. { nextBid } when a bid was too low, so the dialog can correct itself
        ...(error.details ? { data: error.details } : {}),
    });
};

const clientInfo = (req) => ({ ip: getClientIp(req), userAgent: req.get("user-agent") ?? null });

// -----------------------------------------------------------------
// GET /api/bidding/lots/:lotUuid/me
// The signed-in bidder's registration, position and proxy on a lot
// -----------------------------------------------------------------

export const getMyLotStanding = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const data = await getMyLotStandingService({ lotUuid, userId: req.user?.userId });
        return res.status(200).json({ success: true, message: "Standing fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get lot standing", "Failed to fetch your standing on this lot");
    }
};

// -----------------------------------------------------------------
// POST /api/bidding/lots/:lotUuid/bids   Body: { amount }
// Verified lot bidders only, while the lot is live
// -----------------------------------------------------------------

export const placeBid = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { amount } = placeBidSchema.parse(req.body);
        const { message, data } = await placeBidService({ lotUuid, userId: req.user?.userId, amount, ...clientInfo(req) });
        return res.status(201).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Place bid", "Failed to place the bid");
    }
};

// -----------------------------------------------------------------
// POST /api/bidding/lots/:lotUuid/proxy   Body: { maxAmount }
// Set or raise a proxy (maximum) bid — live or upcoming lots
// -----------------------------------------------------------------

export const setProxyBid = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { maxAmount } = setProxyBidSchema.parse(req.body);
        const { message, data } = await setProxyBidService({ lotUuid, userId: req.user?.userId, maxAmount, ...clientInfo(req) });
        return res.status(201).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Set proxy bid", "Failed to set the proxy bid");
    }
};

// -----------------------------------------------------------------
// PUT /api/bidding/lots/:lotUuid/proxy-bids/:bidderUuid   Body: { maxAmount }
// Super admin: set or change a registered bidder's proxy on a lot, until the auction goes live
// -----------------------------------------------------------------

export const setProxyBidForBidder = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { bidderUuid } = bidderUuidParamSchema.parse(req.params);
        const { maxAmount } = setProxyBidSchema.parse(req.body);
        const { message, data } = await setProxyBidForBidderService({ lotUuid, bidderUuid, maxAmount, staffUserId: req.user?.userId });
        return res.status(200).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Set proxy bid for bidder", "Failed to set the proxy bid");
    }
};

// -----------------------------------------------------------------
// GET /api/bidding/proxy-bids/staff-options
// Super admin: auctions (scheduled, not live) and their unopened lots, for "Add proxy bid"
// -----------------------------------------------------------------

export const getStaffProxyOptions = async (req, res) => {
    try {
        const data = await getStaffProxyOptionsService();
        return res.status(200).json({ success: true, message: "Proxy bid options fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get staff proxy options", "Failed to fetch the auctions and lots");
    }
};

// -----------------------------------------------------------------
// GET /api/bidding/lots/:lotUuid/proxy-bidders
// Super admin: bidders verified on the lot, with their paddle and current proxy
// -----------------------------------------------------------------

export const getLotProxyBidders = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const data = await getLotProxyBiddersService({ lotUuid });
        return res.status(200).json({ success: true, message: "Lot bidders fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get lot proxy bidders", "Failed to fetch the lot's bidders");
    }
};

// -----------------------------------------------------------------
// GET /api/bidding/auctions/:auctionUuid/activity
// Dashboard: bid feed, totals, top bidders and proxies in play
// -----------------------------------------------------------------

export const getAuctionActivity = async (req, res) => {
    try {
        const { auctionUuid } = auctionUuidParamSchema.parse(req.params);
        const data = await getAuctionActivityService({ auctionUuid });
        return res.status(200).json({ success: true, message: "Bidding activity fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get auction activity", "Failed to fetch bidding activity");
    }
};

// -----------------------------------------------------------------
// GET /api/bidding/auctions/:auctionUuid/console
// Auctioneer console: the live lot, its position, bid log and floor paddles
// -----------------------------------------------------------------

export const getAuctionConsole = async (req, res) => {
    try {
        const { auctionUuid } = auctionUuidParamSchema.parse(req.params);
        const data = await getAuctionConsoleService({ auctionUuid });
        return res.status(200).json({ success: true, message: "Console fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get auction console", "Failed to load the bidding console");
    }
};

// -----------------------------------------------------------------
// POST /api/bidding/lots/:lotUuid/floor-bids   Body: { paddleNumber, amount, expectedNextBid? }
// Auctioneer enters a bid for a paddle in the room (online / hybrid sales)
// -----------------------------------------------------------------

export const placeFloorBid = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { paddleNumber, amount, expectedNextBid } = placeFloorBidSchema.parse(req.body ?? {});
        const { message, data } = await placeFloorBidService({ lotUuid, paddleNumber, amount, expectedNextBid, staffUserId: req.user?.userId, ...clientInfo(req) });
        return res.status(201).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Place floor bid", "Failed to place the floor bid");
    }
};

// -----------------------------------------------------------------
// PHONE BIDDING CONSOLE (operations / super admin)
// GET    /api/bidding/auctions/:auctionUuid/phone-console   the sale's lots + who's on my line for each
// GET    /api/bidding/lots/:lotUuid/phone-console           one lot: position, bids, my assigned phone bidder
// POST  /api/bidding/lots/:lotUuid/phone-bids              { amount, bidderUuid } — bid for a bidder on my line
// -----------------------------------------------------------------

export const getPhoneConsole = async (req, res) => {
    try {
        const { auctionUuid } = auctionUuidParamSchema.parse(req.params);
        const data = await getPhoneConsoleService({ auctionUuid, operatorId: req.user?.userId });
        return res.status(200).json({ success: true, message: "Phone console fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get phone console", "Failed to load the phone bidding console");
    }
};

export const getPhoneConsoleLot = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const data = await getPhoneConsoleLotService({ lotUuid, operatorId: req.user?.userId });
        return res.status(200).json({ success: true, message: "Lot fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get phone console lot", "Failed to load the lot");
    }
};

// -----------------------------------------------------------------
// PHONE ASSIGNMENTS (super admin)
// GET    /api/bidding/phone-assignments?auctionUuid=                  lots, phone bidders, operators, mapping
// PUT    /api/bidding/lots/:lotUuid/phone-assignments                 { operatorUuid, bidderUuid }
// DELETE /api/bidding/lots/:lotUuid/phone-assignments/:operatorUuid?bidderUuid=   (no bidderUuid: all of theirs on the lot)
// -----------------------------------------------------------------

export const getPhoneAssignments = async (req, res) => {
    try {
        const { auctionUuid } = phoneAssignmentsQuerySchema.parse(req.query ?? {});
        const data = await getPhoneAssignmentsService({ auctionUuid });
        return res.status(200).json({ success: true, message: "Phone assignments fetched successfully", data });
    } catch (error) {
        return handleError(res, error, "Get phone assignments", "Failed to load the phone assignments");
    }
};

export const assignPhoneBidder = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { operatorUuid, bidderUuid } = phoneAssignmentSchema.parse(req.body ?? {});
        const { message, data } = await assignPhoneBidderService({ lotUuid, operatorUuid, bidderUuid, assignedById: req.user?.userId });
        return res.status(200).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Assign phone bidder", "Failed to assign the phone bidder");
    }
};

export const releasePhoneBidder = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { operatorUuid } = operatorUuidParamSchema.parse(req.params);
        const { bidderUuid } = releasePhoneBidderQuerySchema.parse(req.query ?? {});
        const { message, data } = await releasePhoneBidderService({ lotUuid, operatorUuid, bidderUuid });
        return res.status(200).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Remove phone assignment", "Failed to remove the phone assignment");
    }
};

export const placePhoneBid = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { amount, bidderUuid } = placePhoneBidSchema.parse(req.body ?? {});
        const { message, data } = await placePhoneBidService({ lotUuid, operatorId: req.user?.userId, bidderUuid, amount, ...clientInfo(req) });
        return res.status(201).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Place phone bid", "Failed to place the phone bid");
    }
};

// -----------------------------------------------------------------
// POST /api/bidding/lots/:lotUuid/execute-proxies
// Hammer step 1: the lot's proxy bids are placed against the standing bid
// (the highest takes the lead); the console then counts down and sells
// -----------------------------------------------------------------

export const executeProxies = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { message, data } = await executeProxiesService({ lotUuid });
        return res.status(200).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Execute proxy bids", "Failed to place the proxy bids");
    }
};

// -----------------------------------------------------------------
// POST /api/bidding/lots/:lotUuid/callouts   Body: { message }
// The auctioneer's words to the room, shown to everyone watching the live lot
// -----------------------------------------------------------------

export const sendLotCallout = async (req, res) => {
    try {
        const { lotUuid } = lotUuidParamSchema.parse(req.params);
        const { message: text } = lotCalloutSchema.parse(req.body ?? {});
        const { message, data } = await sendLotCalloutService({ lotUuid, message: text });
        return res.status(201).json({ success: true, message, data });
    } catch (error) {
        return handleError(res, error, "Send callout", "Failed to send the message");
    }
};
