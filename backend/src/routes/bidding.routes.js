import express from "express";

import {
    assignPhoneBidder,
    getPhoneAssignments,
    getPhoneConsole,
    getPhoneConsoleLot,
    placePhoneBid,
    releasePhoneBidder,
    executeProxies,
    getAuctionActivity,
    getAuctionConsole,
    getMyLotStanding,
    placeBid,
    placeFloorBid,
    getLotProxyBidders,
    getStaffProxyOptions,
    sendLotCallout,
    setProxyBid,
    setProxyBidForBidder,
} from "../controllers/bidding.controller.js";
import {
    exportProxyBids,
    getLotProxies,
    getProxyBids,
    getProxyBidSummary,
    getProxySettings,
    setProxyBidding,
} from "../controllers/proxyBid.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requireRole } from "../middleware/rbac.middleware.js";
import { STAFF_ROLES } from "../libs/socket.js";

const biddingRouter = express.Router();

// BIDDERS — who may bid is checked in the service (verified on the lot)
biddingRouter.get("/lots/:lotUuid/me", authenticate, getMyLotStanding);
biddingRouter.post("/lots/:lotUuid/bids", authenticate, placeBid);
biddingRouter.post("/lots/:lotUuid/proxy", authenticate, setProxyBid);

// DASHBOARD — live bidding activity of a sale
biddingRouter.get("/auctions/:auctionUuid/activity", authenticate, requireRole(...STAFF_ROLES), getAuctionActivity);

// PROXY BIDS — every proxy left on a lot, with the bidder's IP and device (admins only)
// the dashboard's Proxy Bids page is for super admins and auctioneers (frontend lib/constants/dashboardAccess.ts)
const PROXY_AUDIT_ROLES = ["SUPER_ADMIN", "ADMIN", "AUCTIONEER"];
biddingRouter.get("/proxy-bids", authenticate, requireRole(...PROXY_AUDIT_ROLES), getProxyBids);
biddingRouter.get("/proxy-bids/summary", authenticate, requireRole(...PROXY_AUDIT_ROLES), getProxyBidSummary);
biddingRouter.get("/proxy-bids/export", authenticate, requireRole(...PROXY_AUDIT_ROLES), exportProxyBids);
// per-auction on / off switch for proxy bids — auctioneers see it, these roles change it
const PROXY_SWITCH_ROLES = ["SUPER_ADMIN", "ADMIN", "OPERATIONS"];
biddingRouter.get("/proxy-bids/settings", authenticate, requireRole(...PROXY_SWITCH_ROLES, "AUCTIONEER"), getProxySettings);
biddingRouter.patch("/auctions/:auctionUuid/proxy-bidding", authenticate, requireRole(...PROXY_SWITCH_ROLES), setProxyBidding);
// super admins add or change a registered bidder's proxy, until the auction goes live
// (mirror PROXY_EDIT_ROLES in frontend components/core/Dashboard/proxyBids/ProxyBids.tsx)
const PROXY_EDIT_ROLES = ["SUPER_ADMIN"];
biddingRouter.get("/proxy-bids/staff-options", authenticate, requireRole(...PROXY_EDIT_ROLES), getStaffProxyOptions);
biddingRouter.get("/lots/:lotUuid/proxy-bidders", authenticate, requireRole(...PROXY_EDIT_ROLES), getLotProxyBidders);
biddingRouter.put("/lots/:lotUuid/proxy-bids/:bidderUuid", authenticate, requireRole(...PROXY_EDIT_ROLES), setProxyBidForBidder);
// one lot's proxies for bid history and the console (IP / device only for the roles above)
biddingRouter.get("/lots/:lotUuid/proxies", authenticate, requireRole(...STAFF_ROLES), getLotProxies);

// CONSOLE — staff watch the live lot; those who run the floor enter floor bids
// (selling it is POST /api/auction/lots/:lotUuid/hammer)
biddingRouter.get("/auctions/:auctionUuid/console", authenticate, requireRole(...STAFF_ROLES), getAuctionConsole);
biddingRouter.post("/lots/:lotUuid/floor-bids", authenticate, requireRole("SUPER_ADMIN", "ADMIN", "AUCTIONEER"), placeFloorBid);
// hammer step 1: place the lot's proxy bids (then POST /api/auction/lots/:lotUuid/hammer sells)
biddingRouter.post("/lots/:lotUuid/execute-proxies", authenticate, requireRole("SUPER_ADMIN", "ADMIN", "AUCTIONEER"), executeProxies);
// the auctioneer's callouts ("Fair warning", "Going once") to everyone watching
biddingRouter.post("/lots/:lotUuid/callouts", authenticate, requireRole("SUPER_ADMIN", "ADMIN", "AUCTIONEER"), sendLotCallout);

// PHONE BIDDING CONSOLE — operations bid for the phone bidder a super admin assigned them on each lot
// (no hammer, no callouts). Mirror PHONE_CONSOLE_ROLES in frontend lib/constants/roles.ts
const PHONE_CONSOLE_ROLES = ["SUPER_ADMIN", "OPERATIONS"];
biddingRouter.get("/auctions/:auctionUuid/phone-console", authenticate, requireRole(...PHONE_CONSOLE_ROLES), getPhoneConsole);
biddingRouter.get("/lots/:lotUuid/phone-console", authenticate, requireRole(...PHONE_CONSOLE_ROLES), getPhoneConsoleLot);
biddingRouter.post("/lots/:lotUuid/phone-bids", authenticate, requireRole(...PHONE_CONSOLE_ROLES), placePhoneBid);
// PHONE ASSIGNMENTS — super admins map operations users to phone bidders, lot by lot
biddingRouter.get("/phone-assignments", authenticate, requireRole("SUPER_ADMIN"), getPhoneAssignments);
biddingRouter.put("/lots/:lotUuid/phone-assignments", authenticate, requireRole("SUPER_ADMIN"), assignPhoneBidder);
biddingRouter.delete("/lots/:lotUuid/phone-assignments/:operatorUuid", authenticate, requireRole("SUPER_ADMIN"), releasePhoneBidder);

export default biddingRouter;
