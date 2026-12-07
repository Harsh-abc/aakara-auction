import { randomUUID } from "node:crypto";

import prisma from "../libs/prisma.js";
import redis from "../libs/redis.js";
import { AUCTION_STATUS_TTL_SECONDS, CALLOUT_TTL_MS, ELIGIBLE_SENTINEL, ELIGIBLE_TTL_SECONDS, auctionKeyList, bidKeys, hydrateLotState, lotKeyList, readLotState, runBidEngine } from "../libs/biddingStore.js";
import { emitTo, rooms } from "../libs/socket.js";
import { canBidInAuction, liveAccessError } from "../libs/liveAccess.js";
import { bidOptions, nextValidBid, proxyBidOptions } from "../utils/bidIncrement.js";
import { serializeBigInt } from "../utils/serialize.js";
import { sendProxyBidSetEmail } from "./auctionMail.services.js";

// =====================================================================
// Live bidding
//
// Bids and proxy bids are settled in Redis (libs/biddingStore.js) and
// pushed to the storefront and the dashboard over Socket.IO. Postgres is
// kept out of the hot path:
//   - each scheduler tick writes the current bid / bid count of lots that
//     changed (syncDirtyLots), so other pages stay roughly current
//   - closing a lot writes its result (see liveAuction.services.js)
//   - proxy bids are written to auto_bids as soon as they're set (with the
//     bidder's IP and device), and reloaded from there with the lot
//   - once the auction ends, every bid is written to the bids table, the
//     proxies are marked inactive and the Redis keys are dropped (flushAuctionBids)
// =====================================================================

const httpError = (message, statusCode = 400, details) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    if (details) error.details = details;
    return error;
};

/** Auctions whose lots take bids (LIVE) or proxy bids (any of these) */
export const BIDDING_AUCTION_STATUSES = ["SCHEDULED", "PREVIEW", "LIVE", "PAUSED"];

/** The proxy (maximum) bid dropdown first offers the steps up to this many times the lot's high estimate */
const PROXY_ESTIMATE_MULTIPLE = 5;

/** Auctions whose bid history is written to the database and cleared from Redis */
const FINISHED_AUCTION_STATUSES = ["ENDED", "SETTLED", "CANCELLED"];

/** Lots that can still take a proxy bid: only before they open (mirrors the PROXY check in biddingStore.js) */
export const PROXY_LOT_STATUSES = ["DRAFT", "SCHEDULED"];

/** Proxy bids close this long before the auction starts — the scheduler then switches them off */
export const PROXY_CUTOFF_MS = 8 * 60 * 60 * 1000;
/** Start of the proxy cutoff window for an auction starting at `startTime` */
export const proxyCutoffAt = (startTime) => new Date(new Date(startTime).getTime() - PROXY_CUTOFF_MS);
/** True once an auction is inside its proxy cutoff window (8h before start, or later) */
export const pastProxyCutoff = (startTime, now = new Date()) => now >= proxyCutoffAt(startTime);

const MAX_USER_AGENT = 500;

/** Verified lot bidders who may actually bid: a bidder moved back to USER, made inactive, or whose KYC approval was taken back, keeps their lot rows but can't bid */
const ELIGIBLE_LOT_BIDDER_WHERE = {
    status: "VERIFIED",
    user: {
        deletedAt: null,
        status: "ACTIVE",
        role: { name: "BIDDER" },
        kyc: { is: { status: "VERIFIED" } },
    },
};

/** Bid sources as stored in Redis (M = online, F = floor, H = phone, P = proxy) */
const BID_SOURCES = { M: "MANUAL", F: "FLOOR", H: "PHONE", P: "PROXY" };

const MAX_BIDS_PER_SECOND = 5;

const displayName = (user) => {
    const p = user?.profile;
    const full = [p?.firstName, p?.lastName].filter(Boolean).join(" ");
    return p?.displayName || full || user?.username || null;
};

const formatMoney = (amount, code) => {
    try {
        return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
            style: "currency",
            currency: code,
            maximumFractionDigits: 2,
        }).format(amount);
    } catch {
        return `${code} ${amount}`;
    }
};

// =====================================================================
// LOADING A LOT INTO REDIS
// =====================================================================

const LOT_SOURCE_SELECT = {
    id: true,
    uuid: true,
    itemNumber: true,
    title: true,
    status: true,
    startingPrice: true,
    reservePrice: true,
    currentBid: true,
    currentBidderId: true,
    bidCount: true,
    currency: { select: { code: true, symbol: true } },
    auction: {
        select: {
            id: true,
            uuid: true,
            status: true,
            deletedAt: true,
            currency: { select: { code: true, symbol: true } },
            rules: {
                where: { ruleType: "BID_INCREMENT", isActive: true },
                select: { valueType: true, rangeMin: true, rangeMax: true, value: true },
            },
        },
    },
};

const loadLotSource = async (lotUuid) => {
    const lot = await prisma.auctionItem.findUnique({ where: { uuid: lotUuid }, select: LOT_SOURCE_SELECT });
    if (!lot || lot.auction.deletedAt) throw httpError("Lot not found", 404);
    return lot;
};

const decimalOrNull = (value) => (value === null ? null : Number(value));

/** Lot facts that can change before the lot opens — refreshed whenever it starts or closes. */
const staticFields = (lot) => {
    const currency = lot.currency ?? lot.auction.currency;
    return {
        lotId: lot.id.toString(),
        auctionId: lot.auction.id.toString(),
        auctionUuid: lot.auction.uuid,
        itemNumber: lot.itemNumber.toString(),
        title: lot.title,
        status: lot.status,
        startingPrice: Number(lot.startingPrice),
        reservePrice: lot.reservePrice === null ? "" : Number(lot.reservePrice),
        currencyCode: currency.code,
        currencySymbol: currency.symbol ?? "",
        rules: JSON.stringify(
            lot.auction.rules.map((rule) => ({
                valueType: rule.valueType,
                rangeMin: decimalOrNull(rule.rangeMin),
                rangeMax: decimalOrNull(rule.rangeMax),
                value: Number(rule.value),
            })),
        ),
    };
};

/** The bid position as last saved in the database (used only when Redis has nothing for the lot). */
const savedPosition = (lot) => {
    const count = Number(lot.bidCount);
    const hasBids = count > 0 && lot.currentBid !== null;
    return {
        bidCount: hasBids ? count : 0,
        currentBid: hasBids ? Number(lot.currentBid) : "",
        leaderId: hasBids && lot.currentBidderId ? lot.currentBidderId.toString() : "",
        seq: hasBids ? count : 0,
    };
};

const setAuctionStatusCache = (auctionUuid, status) => redis.set(bidKeys.auctionStatus(auctionUuid), status, "EX", AUCTION_STATUS_TTL_SECONDS);

const ensureAuctionStatus = async (auctionUuid) => {
    const cached = await redis.get(bidKeys.auctionStatus(auctionUuid));
    if (cached) return cached;
    const auction = await prisma.auction.findUnique({ where: { uuid: auctionUuid }, select: { status: true } });
    const status = auction?.status ?? "CANCELLED";
    await setAuctionStatusCache(auctionUuid, status);
    return status;
};

/**
 * Puts the lot's saved proxy bids back into Redis (after its state was created
 * there), so proxies left days before the lot opens survive a Redis restart.
 * HSETNX: a proxy set in the meantime is never overwritten.
 */
const restoreProxies = async (lotUuid, lotId) => {
    const rows = await prisma.autoBid.findMany({
        where: { itemId: BigInt(lotId), isActive: true, withdrawnAt: null },
        select: { bidderId: true, maxAmount: true, createdAt: true },
    });
    if (rows.length === 0) return;

    const pipe = redis.pipeline();
    for (const row of rows) {
        pipe.hsetnx(bidKeys.proxies(lotUuid), row.bidderId.toString(), JSON.stringify({ max: Number(row.maxAmount), at: row.createdAt.getTime() }));
    }
    await pipe.exec();
};

/**
 * A finished sale (ended / cancelled) switches its proxies off (flushAuctionBids).
 * When the sale is reopened (cancelled → draft → scheduled …) those proxies are
 * switched back on for lots that haven't closed, so bidders see them again and
 * they bid when their lot opens. Withdrawn proxies stay withdrawn.
 * Bidders who may no longer bid on the lot (access taken away while the sale was
 * closed) get theirs withdrawn instead, and the bidding limit is applied again.
 */
const reactivateProxies = async (auctionUuid) => {
    const rows = await prisma.autoBid.findMany({
        where: {
            isActive: false,
            withdrawnAt: null,
            item: { auction: { uuid: auctionUuid }, status: { in: [...PROXY_LOT_STATUSES, "ACTIVE"] } },
        },
        select: { id: true, itemId: true, bidderId: true, maxAmount: true, createdAt: true, item: { select: { uuid: true, auctionId: true } } },
    });
    if (rows.length === 0) return;
    const auctionId = rows[0].item.auctionId;

    const allowed = await prisma.lotBidder.findMany({
        where: {
            itemId: { in: [...new Set(rows.map((row) => row.itemId))] },
            userId: { in: [...new Set(rows.map((row) => row.bidderId))] },
            ...ELIGIBLE_LOT_BIDDER_WHERE,
        },
        select: { itemId: true, userId: true },
    });
    const mayBid = new Set(allowed.map((row) => `${row.itemId}:${row.userId}`));
    const back = rows.filter((row) => mayBid.has(`${row.itemId}:${row.bidderId}`));
    const lost = rows.filter((row) => !mayBid.has(`${row.itemId}:${row.bidderId}`));

    if (back.length) {
        // updatedAt goes back to when the bidder set the proxy, not the reopen
        await prisma.$executeRaw`
            UPDATE auto_bids SET "isActive" = true, "updatedAt" = "createdAt"
            WHERE id = ANY(${back.map((row) => row.id)}) AND "isActive" = false AND "withdrawnAt" IS NULL
        `;
        // lots already loaded in Redis don't reload from the table — put the proxies back there
        // (original time, so equal maximums keep their order); the other lots pick them up
        // with restoreProxies when first loaded
        const lotUuids = [...new Set(back.map((row) => row.item.uuid))];
        const loaded = new Set();
        for (const uuid of lotUuids) if (await redis.exists(bidKeys.lot(uuid))) loaded.add(uuid);
        if (loaded.size) {
            const pipe = redis.pipeline();
            for (const row of back) {
                if (!loaded.has(row.item.uuid)) continue;
                pipe.hsetnx(bidKeys.proxies(row.item.uuid), row.bidderId.toString(), JSON.stringify({ max: Number(row.maxAmount), at: row.createdAt.getTime() }));
            }
            await pipe.exec();
        }
    }
    if (lost.length) {
        await prisma.autoBid.updateMany({
            where: { id: { in: lost.map((row) => row.id) } },
            data: { withdrawnAt: new Date(), withdrawnReason: "The bidder's access to the lot was withdrawn" },
        });
    }

    for (const userId of new Set(back.map((row) => row.bidderId.toString()))) {
        await applyBiddingLimitToProxies({ userId, auctionId });
    }
    console.info(`[bidding] auction ${auctionUuid} reopened: ${back.length} proxy bid(s) switched back on, ${lost.length} withdrawn`);
};

/** The lot's live state, loaded from the database the first time it's needed. */
const ensureLotState = async (lotUuid) => {
    const existing = await readLotState(lotUuid);
    if (existing) return existing;

    const lot = await loadLotSource(lotUuid);
    if (!BIDDING_AUCTION_STATUSES.includes(lot.auction.status)) {
        throw httpError("Bidding is closed for this auction", 409);
    }

    const created = await hydrateLotState({
        lotUuid,
        auctionUuid: lot.auction.uuid,
        fields: { ...staticFields(lot), ...savedPosition(lot) },
    });
    if (created) await restoreProxies(lotUuid, lot.id);
    await setAuctionStatusCache(lot.auction.uuid, lot.auction.status);
    return readLotState(lotUuid);
};

// =====================================================================
// WHO MAY BID (verified lot bidders, cached per lot)
// =====================================================================

const isVerifiedBidder = async (lotUuid, lotId, userId) => {
    const key = bidKeys.eligible(lotUuid);
    const [[, loaded], [, member]] = await redis.pipeline().sismember(key, ELIGIBLE_SENTINEL).sismember(key, String(userId)).exec();
    if (loaded) return member === 1;

    const rows = await prisma.lotBidder.findMany({
        where: { itemId: BigInt(lotId), ...ELIGIBLE_LOT_BIDDER_WHERE },
        select: { userId: true },
    });
    const ids = rows.map((row) => row.userId.toString());
    await redis
        .multi()
        .del(key)
        .sadd(key, ELIGIBLE_SENTINEL, ...ids)
        .expire(key, ELIGIBLE_TTL_SECONDS)
        .exec();
    return ids.includes(String(userId));
};

const notVerifiedError = async (lotId, userId) => {
    const [row, account] = await Promise.all([
        prisma.lotBidder.findUnique({
            where: { itemId_userId: { itemId: BigInt(lotId), userId: BigInt(userId) } },
            select: { status: true },
        }),
        prisma.user.findUnique({
            where: { id: BigInt(userId) },
            select: { status: true, role: { select: { name: true } }, kyc: { select: { status: true } } },
        }),
    ]);
    if (account?.status === "INACTIVE") {
        return httpError("Your account is awaiting activation by the auction house. You can bid once it's active.", 403);
    }
    if (account?.role.name !== "BIDDER") {
        return httpError("Only bidder accounts can bid. The auction house will make you a bidder once approved.", 403);
    }
    if (account.kyc?.status !== "VERIFIED") {
        return httpError("Your KYC must be verified before you can bid. Check your profile for documents to resubmit.", 403);
    }
    return row ? httpError("Your registration for this lot is awaiting verification by the auction house", 403) : httpError("Register for this auction to bid on its lots", 403);
};

/**
 * Call after lot bidders are verified, unverified or removed, so the next bid
 * re-reads who may bid. Users who lost access also lose their proxy bids
 * (bids already placed stand).
 */
export const invalidateBidderAccess = async ({ auctionId, lotUuids, revokedUserIds = [] }) => {
    try {
        const uuids = lotUuids ?? (await prisma.auctionItem.findMany({ where: { auctionId: BigInt(auctionId) }, select: { uuid: true } })).map((lot) => lot.uuid);
        if (uuids.length === 0) return;

        const pipe = redis.pipeline();
        for (const uuid of uuids) {
            pipe.del(bidKeys.eligible(uuid));
            if (revokedUserIds.length) pipe.hdel(bidKeys.proxies(uuid), ...revokedUserIds.map(String));
        }
        await pipe.exec();

        // the saved rows stay for the record, marked withdrawn (lots already closed keep theirs as they ran)
        if (revokedUserIds.length) {
            await prisma.autoBid.updateMany({
                where: {
                    item: { uuid: { in: uuids }, status: { in: [...PROXY_LOT_STATUSES, "ACTIVE"] } },
                    bidderId: { in: revokedUserIds.map((id) => BigInt(id)) },
                    isActive: true,
                },
                data: { isActive: false, withdrawnAt: new Date(), withdrawnReason: "The bidder's access to the lot was withdrawn" },
            });
        }
    } catch (error) {
        // the cache expires on its own (ELIGIBLE_TTL_SECONDS)
        console.error("[bidding] could not refresh bidder access:", error);
    }
};

// =====================================================================
// BIDDING LIMIT (optional — set on the user page)
// A budget for one auction: what the user wins in the sale (hammer prices)
// is taken off it, and no bid, floor bid or proxy maximum may go above what's
// left. E.g. a ₹1 Cr limit: they win Lot 1 at ₹25 L, so on the sale's next
// lots they can bid up to ₹75 L.
//   - each auction can have its own limit for the user (auction_bidding_limits)
//   - auctions without one use the user's default limit (users.biddingLimit),
//     a fresh budget in every sale; no default = no limit there
// It's in one currency; a lot in another currency can't be bid on while it's
// set (there are no exchange rates to compare with). Limits are cached in
// Redis like the eligible set; what's been won is read fresh for each check.
// =====================================================================

/** Winner rows that don't count against the budget (the sale was undone for them) */
const UNCOUNTED_WIN_STATUSES = ["REFUNDED", "CANCELLED"];

/** Hammer prices of the lots the user has won in this auction — what their limit has used up there */
export const spentInAuction = async (userId, auctionId) => {
    const { _sum } = await prisma.auctionWinner.aggregate({
        where: { auctionId: BigInt(auctionId), winnerId: BigInt(userId), paymentStatus: { notIn: UNCOUNTED_WIN_STATUSES } },
        _sum: { finalHammerPrice: true },
    });
    return Number(_sum.finalHammerPrice ?? 0);
};

const BIDDING_LIMIT_TTL_SECONDS = 600;

const cachedLimit = async (key, load) => {
    const cached = await redis.get(key);
    if (cached !== null) return cached ? JSON.parse(cached) : null;
    const limit = await load();
    await redis.set(key, limit ? JSON.stringify(limit) : "", "EX", BIDDING_LIMIT_TTL_SECONDS);
    return limit;
};

/** The user's default limit — { amount, currency } or null. */
export const getBiddingLimit = (userId) =>
    cachedLimit(bidKeys.limit(userId), async () => {
        const user = await prisma.user.findUnique({
            where: { id: BigInt(userId) },
            select: { biddingLimit: true, biddingLimitCurrency: true },
        });
        return user?.biddingLimit != null ? { amount: Number(user.biddingLimit), currency: user.biddingLimitCurrency ?? "INR" } : null;
    });

/** The user's own limit for this auction — { amount, currency } or null. */
const getAuctionBiddingLimit = (userId, auctionId) =>
    cachedLimit(bidKeys.auctionLimit(userId, auctionId), async () => {
        const row = await prisma.auctionBiddingLimit.findUnique({
            where: { auctionId_userId: { auctionId: BigInt(auctionId), userId: BigInt(userId) } },
            select: { amount: true, currency: true },
        });
        return row ? { amount: Number(row.amount), currency: row.currency } : null;
    });

/** The limit that applies in this auction: its own, else the user's default — { amount, currency, source } or null. */
export const effectiveBiddingLimit = async (userId, auctionId) => {
    const own = auctionId ? await getAuctionBiddingLimit(userId, auctionId) : null;
    if (own) return { ...own, source: "AUCTION" };
    const fallback = await getBiddingLimit(userId);
    return fallback ? { ...fallback, source: "DEFAULT" } : null;
};

/** What's left of the user's limit in this auction (null = no limit there) */
export const remainingLimit = async (userId, auctionId, limit) => {
    const current = limit === undefined ? await effectiveBiddingLimit(userId, auctionId) : limit;
    if (!current) return null;
    const spent = auctionId ? await spentInAuction(userId, auctionId) : 0;
    return { ...current, spent, remaining: Math.max(0, current.amount - spent) };
};

/** Call after a user's default limit changes, so the next bid reads it again. */
export const invalidateBiddingLimit = async (userId) => {
    await redis.del(bidKeys.limit(userId)).catch((error) => console.error("[bidding] could not refresh bidding limit:", error));
};

/** Call after a user's limit for one auction changes. */
export const invalidateAuctionBiddingLimit = async (userId, auctionId) => {
    await redis
        .del(bidKeys.auctionLimit(userId, auctionId))
        .catch((error) => console.error("[bidding] could not refresh the auction bidding limit:", error));
};

/** Sales a bidding limit can still be used in */
export const LIMIT_USAGE_AUCTION_STATUSES = ["SCHEDULED", "PREVIEW", "LIVE", "PAUSED"];

/**
 * The user page's auction-wise view: every sale still running or coming up that the user is registered
 * in, has won lots in, or has a limit for — with the limit that applies there (its own or the default),
 * the hammer prices won and what's left. Live sales first, then by start time.
 */
export const biddingLimitUsage = async (userId) => {
    const id = BigInt(userId);
    const auctionWhere = { status: { in: LIMIT_USAGE_AUCTION_STATUSES }, deletedAt: null };
    const [auctions, wins, own, user] = await Promise.all([
        prisma.auction.findMany({
            where: {
                ...auctionWhere,
                OR: [
                    { participants: { some: { userId: id } } },
                    { winners: { some: { winnerId: id } } },
                    { biddingLimits: { some: { userId: id } } },
                ],
            },
            orderBy: { startTime: "asc" },
            select: { id: true, uuid: true, title: true, status: true, startTime: true, currency: { select: { code: true } } },
        }),
        prisma.auctionWinner.groupBy({
            by: ["auctionId"],
            where: { winnerId: id, paymentStatus: { notIn: UNCOUNTED_WIN_STATUSES }, auction: auctionWhere },
            _sum: { finalHammerPrice: true },
            _count: { _all: true },
        }),
        prisma.auctionBiddingLimit.findMany({
            where: { userId: id },
            select: { auctionId: true, amount: true, currency: true, updatedAt: true, setBy: { select: PERSON_NAME_SELECT } },
        }),
        prisma.user.findUnique({ where: { id }, select: { biddingLimit: true, biddingLimitCurrency: true } }),
    ]);
    const winsOf = new Map(wins.map((w) => [w.auctionId.toString(), w]));
    const ownOf = new Map(own.map((row) => [row.auctionId.toString(), row]));
    const fallback = user?.biddingLimit != null ? { amount: Number(user.biddingLimit), currency: user.biddingLimitCurrency ?? "INR" } : null;
    const running = (a) => Number(["LIVE", "PAUSED"].includes(a.status));

    return auctions
        .sort((a, b) => running(b) - running(a))
        .map((auction) => {
            const key = auction.id.toString();
            const w = winsOf.get(key);
            const mine = ownOf.get(key);
            const spent = Number(w?._sum.finalHammerPrice ?? 0);
            const limit = mine
                ? {
                      amount: String(Number(mine.amount)),
                      currency: mine.currency,
                      source: "AUCTION",
                      setAt: mine.updatedAt,
                      setBy: mine.setBy ? displayName(mine.setBy) : null,
                  }
                : fallback
                  ? { amount: String(fallback.amount), currency: fallback.currency, source: "DEFAULT", setAt: null, setBy: null }
                  : null;
            return {
                auction: {
                    uuid: auction.uuid,
                    title: auction.title,
                    status: auction.status,
                    startTime: auction.startTime,
                    currency: auction.currency.code,
                },
                limit,
                lotsWon: w?._count._all ?? 0,
                spent: String(spent),
                remaining: limit ? String(Math.max(0, Number(limit.amount) - spent)) : null,
            };
        });
};

/**
 * After a limit is set or lowered, or the user wins a lot: proxies they left on lots that haven't
 * closed are brought within what's left of the limit that applies in each auction — a maximum above
 * it is lowered to it (keeping its place in the queue), one with nothing left is withdrawn, and one on
 * a lot in another currency is withdrawn. `auctionId` limits it to one sale. Sales with no limit: untouched.
 */
export const applyBiddingLimitToProxies = async ({ userId, auctionId = null }) => {
    const rows = await prisma.autoBid.findMany({
        where: {
            bidderId: BigInt(userId),
            isActive: true,
            withdrawnAt: null,
            item: { status: { in: [...PROXY_LOT_STATUSES, "ACTIVE"] }, ...(auctionId ? { auctionId: BigInt(auctionId) } : {}) },
        },
        select: {
            id: true,
            maxAmount: true,
            item: {
                select: {
                    uuid: true,
                    auctionId: true,
                    currency: { select: { code: true } },
                    auction: { select: { currency: { select: { code: true } } } },
                },
            },
        },
    });

    // the limit that applies, and what's left of it, in each auction the proxies are in
    const budgetIn = new Map();
    for (const row of rows) {
        const key = row.item.auctionId.toString();
        if (!budgetIn.has(key)) budgetIn.set(key, await remainingLimit(userId, key));
    }

    let capped = 0;
    let withdrawn = 0;
    const withdraw = async (row, key, reason) => {
        await redis.hdel(key, String(userId));
        await prisma.autoBid.update({ where: { id: row.id }, data: { isActive: false, withdrawnAt: new Date(), withdrawnReason: reason } });
        withdrawn++;
    };
    for (const row of rows) {
        const budget = budgetIn.get(row.item.auctionId.toString());
        if (!budget) continue; // no limit in this sale
        const code = row.item.currency?.code ?? row.item.auction.currency.code;
        const key = bidKeys.proxies(row.item.uuid);

        if (code !== budget.currency) {
            await withdraw(row, key, `The bidder's bidding limit is in ${budget.currency}`);
        } else if (budget.remaining <= 0) {
            await withdraw(row, key, "The bidder has used up their bidding limit in this auction");
        } else if (Number(row.maxAmount) > budget.remaining) {
            const live = await redis.hget(key, String(userId));
            if (live) await redis.hset(key, String(userId), JSON.stringify({ ...JSON.parse(live), max: budget.remaining }));
            await prisma.autoBid.update({ where: { id: row.id }, data: { maxAmount: String(budget.remaining) } });
            capped++;
        }
    }
    return { capped, withdrawn };
};

/** After a lot is sold: the winner's proxies on the sale's other lots are brought within what's left of their limit */
export const applyBiddingLimitAfterWin = async (lotUuid) => {
    try {
        const win = await prisma.auctionWinner.findFirst({
            where: { item: { uuid: lotUuid } },
            select: { auctionId: true, winnerId: true },
        });
        if (!win) return;
        await applyBiddingLimitToProxies({ userId: win.winnerId, auctionId: win.auctionId });
    } catch (error) {
        console.error(`[bidding] could not apply the bidding limit after lot ${lotUuid} sold:`, error);
    }
};

/**
 * Throws when `amount` (in the lot's currency) is over what's left of the user's limit in the auction.
 * `who` words the message: "you" for the bidder, or e.g. "Paddle #101" for the auctioneer's console.
 */
const assertWithinBiddingLimit = async ({ userId, auctionId, amount, currencyCode, who = null }) => {
    const limit = await effectiveBiddingLimit(userId, auctionId);
    if (!limit) return;

    const max = formatMoney(limit.amount, limit.currency);
    if (limit.currency !== currencyCode) {
        throw httpError(
            who
                ? `${who} has a bidding limit in ${limit.currency}, so they can't bid on a lot in ${currencyCode}`
                : `Your bidding limit is set in ${limit.currency}, so you can't bid on lots in ${currencyCode}. Contact the auction house to change it.`,
            403,
            { biddingLimit: String(limit.amount), biddingLimitCurrency: limit.currency },
        );
    }
    const { spent, remaining } = await remainingLimit(userId, auctionId, limit);
    if (Number(amount) > remaining) {
        const left = formatMoney(remaining, limit.currency);
        const won = formatMoney(spent, limit.currency);
        const message =
            spent > 0
                ? who
                    ? `${who} has ${left} left of their ${max} limit in this auction (${won} already won) — this bid is above it`
                    : `You have ${left} left of your ${max} bidding limit in this auction (${won} already won). This bid is above it — contact the auction house to raise it.`
                : who
                  ? `${who} has a bidding limit of ${max} — this bid is above it`
                  : `This is above your bidding limit of ${max}. Contact the auction house to raise it.`;
        throw httpError(message, 403, {
            biddingLimit: String(limit.amount),
            biddingLimitCurrency: limit.currency,
            biddingLimitSpent: String(spent),
            biddingLimitRemaining: String(remaining),
        });
    }
};

// =====================================================================
// BIDDERS (paddle + name, cached per auction)
// =====================================================================

const loadBidder = async (auctionUuid, auctionId, userId) => {
    const [participant, user] = await Promise.all([
        prisma.auctionParticipant.findUnique({
            where: { auctionId_userId: { auctionId: BigInt(auctionId), userId: BigInt(userId) } },
            select: { paddleNumber: true },
        }),
        prisma.user.findUnique({
            where: { id: BigInt(userId) },
            select: { uuid: true, username: true, profile: { select: { displayName: true, firstName: true, lastName: true } } },
        }),
    ]);
    const info = { uuid: user?.uuid ?? null, paddle: participant?.paddleNumber ?? null, name: displayName(user) };
    await redis.hset(bidKeys.auctionBidders(auctionUuid), String(userId), JSON.stringify(info));
    return info;
};

/** Map of userId -> { uuid, paddle, name }, loading any the cache doesn't have yet. */
const biddersById = async (auctionUuid, auctionId, userIds) => {
    const ids = [...new Set(userIds.filter(Boolean).map(String))];
    if (ids.length === 0) return new Map();

    const cached = await redis.hmget(bidKeys.auctionBidders(auctionUuid), ...ids);
    const result = new Map();
    await Promise.all(
        ids.map(async (id, index) => {
            result.set(id, cached[index] ? JSON.parse(cached[index]) : await loadBidder(auctionUuid, auctionId, id));
        }),
    );
    return result;
};

// =====================================================================
// VIEWS + BROADCASTS
// =====================================================================

const toPublicBid = (lotUuid, bid) => ({
    uuid: `${lotUuid}:${bid.seq}`,
    amount: String(bid.a),
    source: BID_SOURCES[bid.s] ?? "PROXY",
    placedAt: new Date(bid.t).toISOString(),
});

const currencyOf = (state) => ({ code: state.currencyCode, symbol: state.currencySymbol || null });

/** A lot hash as the storefront sees it (amounts as strings, like the REST API) */
const liveView = (lotUuid, state) => {
    const count = Number(state.bidCount) || 0;
    const currentBid = count > 0 ? String(state.currentBid) : null;
    const nextBid =
        state.nextBid !== undefined && state.nextBid !== ""
            ? String(state.nextBid)
            : String(nextValidBid({ startingPrice: state.startingPrice, currentBid, bidCount: count }, JSON.parse(state.rules || "[]")));
    return {
        auctionUuid: state.auctionUuid,
        lotUuid,
        itemNumber: String(state.itemNumber),
        status: state.status === "CLOSING" ? "ACTIVE" : state.status,
        currentBid,
        bidCount: String(count),
        nextBid,
        leaderId: count > 0 && state.leaderId ? String(state.leaderId) : null,
    };
};

const readStats = async (auctionUuid) => {
    const [[, stats], [, bidders]] = await redis.pipeline().hgetall(bidKeys.auctionStats(auctionUuid)).zcard(bidKeys.auctionCounts(auctionUuid)).exec();
    return {
        totalBids: Number(stats.total) || 0,
        manualBids: Number(stats.manual) || 0,
        proxyBids: Number(stats.proxy) || 0,
        bidders: Number(bidders) || 0,
    };
};

/**
 * Pushes a lot's new position:
 *   storefront  lot:update  (bidders by paddle only)
 *   dashboard   bid:new     (every new bid with the bidder's name, plus sale totals)
 *   outbid user bid:outbid
 *   proxy users proxy:outbid (their maximum was passed, or the hammer went to someone else)
 * `state` is the lot hash merged with the engine's result; `result` is the engine run (or null).
 */
const broadcastLot = async (lotUuid, state, result = null) => {
    try {
        const view = liveView(lotUuid, state);
        const { auctionUuid } = view;
        const bids = result?.bids ?? [];
        const bidders = await biddersById(auctionUuid, state.auctionId, [view.leaderId, ...bids.map((bid) => bid.u)]);
        const { leaderId, ...publicView } = view;
        const update = {
            ...publicView,
            currency: currencyOf(state),
            leadingPaddle: leaderId ? (bidders.get(leaderId)?.paddle ?? null) : null,
            // newest first, like the ladder; bidders by paddle only
            bids: bids.map((bid) => ({ ...toPublicBid(lotUuid, bid), paddle: bidders.get(String(bid.u))?.paddle ?? null })).reverse(),
        };

        // sentAt: the lot pages measure how late bids reach them (NetworkBanner)
        emitTo(rooms.auction(auctionUuid), "lot:update", { ...update, sentAt: Date.now() });

        if (bids.length > 0) {
            emitTo(rooms.staff(auctionUuid), "bid:new", {
                ...update,
                title: state.title,
                // the console's quick increments: the next ask and the two steps above it
                bidOptions: bidOptions(view.nextBid, JSON.parse(state.rules || "[]")).map(String),
                bids: bids.map((bid) => ({ ...toPublicBid(lotUuid, bid), bidder: bidders.get(String(bid.u)) ?? null })).reverse(),
                stats: await readStats(auctionUuid),
            });
        }

        const prevLeader = result?.prevLeader ? String(result.prevLeader) : null;
        if (prevLeader && prevLeader !== leaderId) {
            emitTo(rooms.user(prevLeader), "bid:outbid", {
                auctionUuid,
                lotUuid,
                itemNumber: view.itemNumber,
                title: state.title,
                currentBid: view.currentBid,
                nextBid: view.nextBid,
                currency: update.currency,
            });
        }

        // proxy holders whose maximum is now out of play (the previous leader already got bid:outbid)
        for (const { u, max } of result?.proxyOutbid ?? []) {
            const uid = String(u);
            if (uid === leaderId || uid === prevLeader) continue;
            emitTo(rooms.user(uid), "proxy:outbid", {
                auctionUuid,
                lotUuid,
                itemNumber: view.itemNumber,
                title: state.title,
                currentBid: view.currentBid,
                nextBid: view.nextBid,
                maxBid: String(max),
                currency: update.currency,
            });
        }
    } catch (error) {
        // the bid itself is safe in Redis; clients catch up on their next read
        console.error(`[bidding] broadcast failed for lot ${lotUuid}:`, error);
    }
};

// =====================================================================
// PLACE A BID / SET A PROXY BID
// =====================================================================

const ENGINE_ERRORS = {
    LOT_NOT_LIVE: (lot) => [`Lot #${lot.itemNumber} isn't open for bidding right now`, 409],
    AUCTION_NOT_LIVE: (lot, r) => [r.auctionStatus === "PAUSED" ? "Bidding is paused for this auction" : "This auction isn't live", 409],
    ALREADY_LEADING: () => ["You're already the highest bidder", 409],
    BID_TOO_LOW: (lot, r) => [`The next bid must be at least ${formatMoney(r.nextBid, lot.currencyCode)}`, 400],
    LOT_STARTED: (lot) => [`Lot #${lot.itemNumber} has opened — proxy bids can only be left or changed before a lot opens`, 409],
    PROXY_DISABLED: () => ["Proxy bids are closed for this auction", 409],
    PROXY_TOO_LOW: (lot, r) => [`Your maximum bid must be at least ${formatMoney(r.nextBid, lot.currencyCode)}`, 400],
    LOT_CLOSED: (lot) => [`Lot #${lot.itemNumber} has closed`, 409],
    AUCTION_CLOSED: () => ["Bidding is closed for this auction", 409],
    NOT_LOADED: () => ["Bidding is closed for this lot", 409],
};

const checkRate = async (userId) => {
    const key = bidKeys.rate(userId);
    const [[, count]] = await redis.multi().incr(key).expire(key, 1).exec();
    if (count > MAX_BIDS_PER_SECOND) throw httpError("You're bidding too fast. Wait a moment and try again.", 429);
};

const runForUser = async ({ mode, lotUuid, userId, amount, ip, userAgent }) => {
    if (!userId) throw httpError("Authenticated user is required", 401);
    await checkRate(userId);

    const lot = await ensureLotState(lotUuid);
    // Settings → Live Access: a restricted live sale only takes bids from the bidders picked for it
    if (!(await canBidInAuction(lot.auctionId, userId))) throw liveAccessError();
    if (!(await isVerifiedBidder(lotUuid, lot.lotId, userId))) throw await notVerifiedError(lot.lotId, userId);
    // a bid, or a proxy's maximum, can't go above the bidder's limit
    await assertWithinBiddingLimit({ userId, auctionId: lot.auctionId, amount, currencyCode: lot.currencyCode });

    return settleBid({ mode, lot, lotUuid, userId, amount, ip, userAgent });
};

/** Runs the engine for a bidder already checked as eligible, broadcasts, and returns the bidder's view of the lot. */
const settleBid = async ({ mode, lot, lotUuid, userId, amount, ip, userAgent, placedBy = "", expectedAsk = null, errors = ENGINE_ERRORS }) => {
    // paddle + name, so the broadcast never waits on the database
    await biddersById(lot.auctionUuid, lot.auctionId, [userId]);

    const run = async () => {
        await ensureAuctionStatus(lot.auctionUuid);
        // placedBy: the staff account entering a floor / phone bid (shown in bid history)
        // expectedAsk: floor bids — refused if the ask moved since the auctioneer saw it
        return runBidEngine({ mode, lotUuid, auctionUuid: lot.auctionUuid, userId, amount, ip, userAgent, placedBy, expectedAsk });
    };
    let result = await run();
    if (result.err === "NOT_LOADED") {
        // a cache key expired between the checks and the run — reload once
        await ensureLotState(lotUuid);
        result = await run();
    }

    if (result.err) {
        const [message, status] = (errors[result.err] ?? (() => ["Could not place the bid", 409]))(lot, result);
        throw httpError(message, status, result.nextBid !== undefined ? { nextBid: String(result.nextBid) } : undefined);
    }

    const merged = { ...lot, ...result.state };
    await broadcastLot(lotUuid, merged, result);

    const view = liveView(lotUuid, merged);
    return {
        lot,
        result: {
            lotUuid,
            itemNumber: view.itemNumber,
            status: view.status,
            currency: currencyOf(lot),
            currentBid: view.currentBid,
            bidCount: view.bidCount,
            nextBid: view.nextBid,
            leading: view.leaderId === String(userId),
            proxyMax: result.proxyMax !== undefined ? String(result.proxyMax) : null,
            // when the engine accepted the bidder's proxy — it settles equal maximums (earliest wins)
            proxySetAt: result.proxyAt !== undefined ? new Date(result.proxyAt).toISOString() : null,
            bidsPlaced: result.bids.length,
        },
        // the bidder's proxy before this run (PROXY mode), for putting back
        prevProxy: result.prevProxy ?? null,
    };
};

export const placeBidService = async ({ lotUuid, userId, amount, ip, userAgent }) => {
    const { lot, result } = await runForUser({ mode: "BID", lotUuid, userId, amount, ip, userAgent });
    const money = (value) => formatMoney(value, lot.currencyCode);
    return {
        message: result.leading ? `Your bid of ${money(amount)} is currently the highest bid` : `Your bid of ${money(amount)} was topped by a proxy bid — the bid is now ${money(result.currentBid)}`,
        data: result,
    };
};

/**
 * A proxy (maximum) bid: one per bidder per lot, left or changed any time
 * before the lot opens — locked once it does. The engine settles it in Redis,
 * then it's saved to auto_bids with the bidder's IP and device; if that save
 * fails Redis goes back to the bidder's previous proxy (or none).
 */
export const setProxyBidService = async ({ lotUuid, userId, maxAmount, ip, userAgent }) => {
    if (!userId) throw httpError("Authenticated user is required", 401);

    const item = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: { id: true, itemNumber: true, status: true, auction: { select: { proxyBiddingEnabled: true, startTime: true } } },
    });
    if (!item) throw httpError("Lot not found", 404);
    if (item.status === "ACTIVE") throw httpError(...ENGINE_ERRORS.LOT_STARTED({ itemNumber: item.itemNumber }));
    // the 8h cutoff applies straight away, without waiting for the scheduler to flip the switch
    if (!item.auction.proxyBiddingEnabled || pastProxyCutoff(item.auction.startTime)) throw httpError(...ENGINE_ERRORS.PROXY_DISABLED());

    const { lot, result, prevProxy } = await runForUser({ mode: "PROXY", lotUuid, userId, amount: maxAmount, ip, userAgent });

    await saveProxy({
        itemId: item.id,
        lotUuid,
        userId,
        maxAmount,
        result,
        prevProxy,
        origin: { ipAddress: ip || null, userAgent: userAgent ? userAgent.slice(0, MAX_USER_AGENT) : null },
        setById: null,
    });

    const max = formatMoney(maxAmount, lot.currencyCode);
    return {
        message: `Your maximum bid of ${max} on Lot #${result.itemNumber} has been ${prevProxy ? "updated" : "placed"}. You can edit or cancel this bid up to 24 hours before the auction start time, after which this bid will be binding.`,
        data: result,
    };
};

/**
 * Saves a proxy the engine just accepted to auto_bids and confirms it to the
 * bidder (email + SMS). If the save fails, Redis goes back to the bidder's
 * previous proxy (or none) — the lot hasn't opened, so the proxy hasn't bid.
 */
const saveProxy = async ({ itemId, lotUuid, userId, maxAmount, result, prevProxy, origin, setById }) => {
    const record = {
        maxAmount: String(maxAmount),
        isActive: true,
        ...origin,
        withdrawnAt: null,
        withdrawnReason: null,
        setById,
        // the exact time the engine ranked it by, so a reload from here (restoreProxies) keeps who came first
        createdAt: result.proxySetAt ? new Date(result.proxySetAt) : new Date(),
    };
    try {
        await prisma.autoBid.upsert({
            where: { itemId_bidderId: { itemId, bidderId: BigInt(userId) } },
            create: { itemId, bidderId: BigInt(userId), ...record },
            update: record,
        });
    } catch (error) {
        const key = bidKeys.proxies(lotUuid);
        const restore = prevProxy ? redis.hset(key, String(userId), JSON.stringify({ max: prevProxy.max, at: prevProxy.at })) : redis.hdel(key, String(userId));
        await restore.catch(() => {});
        throw error;
    }

    // saved: confirm it to the bidder (not awaited — a failed email never undoes the proxy)
    sendProxyBidSetEmail({ lotUuid, userId, maxAmount, setAt: record.createdAt });
};

// =====================================================================
// PROXY BIDS SET BY STAFF (dashboard → Proxy Bids, super admin)
// A super admin leaves or changes a proxy for a bidder registered and verified
// on the lot — e.g. an absentee bid taken by phone. Unlike the bidder, staff
// aren't stopped by the auction's proxy switch or the 8h cutoff: they can do it
// until the auction goes live, as long as the lot hasn't opened. Every other
// rule (verified on the lot, bidding limit, minimum) is the same.
// =====================================================================

/** Auctions in which staff may always set proxies: not live yet */
export const STAFF_PROXY_AUCTION_STATUSES = ["DRAFT", "SCHEDULED", "PREVIEW"];
/** Auctions the proxy switch can still apply to (mirrors SWITCHABLE_AUCTION_STATUSES in proxyBid.services.js) */
const PROXY_SWITCH_AUCTION_STATUSES = [...STAFF_PROXY_AUCTION_STATUSES, "LIVE", "PAUSED"];

/** Proxy switch on and the 8h cutoff not reached — bidders can leave proxies themselves */
const proxySwitchOpen = (auction) => auction.proxyBiddingEnabled && !pastProxyCutoff(auction.startTime);

/**
 * Staff may set a proxy in an auction that hasn't gone live, or in any auction
 * whose proxy bidding is switched on (Proxy Bids → proxy switch). The lot must
 * not have opened either way.
 */
export const staffCanSetProxy = (auction) =>
    STAFF_PROXY_AUCTION_STATUSES.includes(auction.status) ||
    (PROXY_SWITCH_AUCTION_STATUSES.includes(auction.status) && proxySwitchOpen(auction));

/** Why a bidder can't hold a proxy on this lot, worded for staff */
const staffNotVerifiedError = async (lotId, userId, who) => {
    const [row, account] = await Promise.all([
        prisma.lotBidder.findUnique({
            where: { itemId_userId: { itemId: BigInt(lotId), userId: BigInt(userId) } },
            select: { status: true },
        }),
        prisma.user.findUnique({
            where: { id: BigInt(userId) },
            select: { status: true, role: { select: { name: true } }, kyc: { select: { status: true } } },
        }),
    ]);
    if (account?.status !== "ACTIVE") return httpError(`${who}'s account isn't active`, 403);
    if (account.role.name !== "BIDDER") return httpError(`${who} doesn't have the Bidder role`, 403);
    if (account.kyc?.status !== "VERIFIED") return httpError(`${who}'s KYC isn't verified`, 403);
    return row
        ? httpError(`${who} isn't verified on this lot yet`, 403)
        : httpError(`${who} isn't registered for this lot's auction`, 403);
};

export const setProxyBidForBidderService = async ({ lotUuid, bidderUuid, maxAmount, staffUserId }) => {
    const item = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: {
            id: true,
            itemNumber: true,
            status: true,
            startingPrice: true,
            currency: { select: { code: true } },
            auction: {
                select: {
                    id: true,
                    status: true,
                    deletedAt: true,
                    proxyBiddingEnabled: true,
                    startTime: true,
                    currency: { select: { code: true } },
                },
            },
        },
    });
    if (!item || item.auction.deletedAt) throw httpError("Lot not found", 404);
    if (!staffCanSetProxy(item.auction)) {
        throw httpError("This auction is live and its proxy bidding is switched off — proxy bids can't be set or changed", 409);
    }
    if (!PROXY_LOT_STATUSES.includes(item.status)) throw httpError(`Lot #${item.itemNumber} has opened or closed — its proxy bids are locked`, 409);

    const bidder = await prisma.user.findFirst({
        where: { uuid: bidderUuid, deletedAt: null },
        select: { id: true, username: true, profile: { select: { firstName: true, lastName: true, displayName: true } } },
    });
    if (!bidder) throw httpError("Bidder not found", 404);
    const userId = bidder.id.toString();

    const participant = await prisma.auctionParticipant.findUnique({
        where: { auctionId_userId: { auctionId: item.auction.id, userId: bidder.id } },
        select: { paddleNumber: true },
    });
    const who = participant ? `Paddle #${participant.paddleNumber}` : displayName(bidder);

    // a draft auction's lots aren't in the bidding engine yet — save straight to the database
    if (item.auction.status === "DRAFT") {
        return setDraftProxy({ item, lotUuid, bidder, bidderUuid, userId, who, maxAmount, staffUserId });
    }

    const lot = await ensureLotState(lotUuid);
    if (!(await isVerifiedBidder(lotUuid, lot.lotId, userId))) throw await staffNotVerifiedError(lot.lotId, userId, who);
    await assertWithinBiddingLimit({ userId, auctionId: lot.auctionId, amount: maxAmount, currencyCode: lot.currencyCode, who });

    // keep the IP / device the bidder last set it from (the IP checks are about bidders, not staff)
    const existing = await prisma.autoBid.findUnique({
        where: { itemId_bidderId: { itemId: item.id, bidderId: bidder.id } },
        select: { ipAddress: true, userAgent: true },
    });

    const { result, prevProxy } = await settleBid({
        mode: "PROXY",
        lot,
        lotUuid,
        userId,
        amount: maxAmount,
        ip: null,
        userAgent: null,
        errors: {
            ...ENGINE_ERRORS,
            PROXY_TOO_LOW: (l, r) => [`The maximum bid must be at least ${formatMoney(r.nextBid, l.currencyCode)}`, 400],
        },
    });

    await saveProxy({
        itemId: item.id,
        lotUuid,
        userId,
        maxAmount,
        result,
        prevProxy,
        origin: { ipAddress: existing?.ipAddress ?? null, userAgent: existing?.userAgent ?? null },
        setById: BigInt(staffUserId),
    });

    const max = formatMoney(maxAmount, lot.currencyCode);
    return {
        message: `${prevProxy ? "Updated" : "Set"} ${who}'s maximum bid on Lot #${result.itemNumber} to ${max}`,
        data: { ...result, bidderUuid },
    };
};

/**
 * A proxy in a draft auction: its lots aren't in the bidding engine (Redis) yet,
 * so the proxy is checked here and saved to auto_bids only. The engine loads
 * it from there (restoreProxies) the first time the lot is loaded once the
 * auction is scheduled. The same rules apply: verified on the lot, within the
 * bidding limit, at least the starting price.
 */
const setDraftProxy = async ({ item, lotUuid, bidder, bidderUuid, userId, who, maxAmount, staffUserId }) => {
    const currencyCode = item.currency?.code ?? item.auction.currency.code;

    const eligible = await prisma.lotBidder.findFirst({
        where: { itemId: item.id, userId: bidder.id, ...ELIGIBLE_LOT_BIDDER_WHERE },
        select: { userId: true },
    });
    if (!eligible) throw await staffNotVerifiedError(item.id, userId, who);
    await assertWithinBiddingLimit({ userId, auctionId: item.auction.id, amount: maxAmount, currencyCode, who });

    const startingPrice = Number(item.startingPrice);
    if (maxAmount < startingPrice) throw httpError(`The maximum bid must be at least ${formatMoney(startingPrice, currencyCode)}`, 400);

    const existing = await prisma.autoBid.findUnique({
        where: { itemId_bidderId: { itemId: item.id, bidderId: bidder.id } },
        select: { maxAmount: true, createdAt: true, withdrawnAt: true, ipAddress: true, userAgent: true },
    });
    const hadProxy = Boolean(existing && !existing.withdrawnAt);
    // like the engine: the same maximum keeps its place among equal maximums (earliest wins)
    const setAt = hadProxy && Number(existing.maxAmount) === maxAmount ? existing.createdAt : new Date();

    const record = {
        maxAmount: String(maxAmount),
        isActive: true,
        ipAddress: existing?.ipAddress ?? null,
        userAgent: existing?.userAgent ?? null,
        withdrawnAt: null,
        withdrawnReason: null,
        setById: BigInt(staffUserId),
        createdAt: setAt,
    };
    await prisma.autoBid.upsert({
        where: { itemId_bidderId: { itemId: item.id, bidderId: bidder.id } },
        create: { itemId: item.id, bidderId: bidder.id, ...record },
        update: record,
    });

    // if the lot was loaded into Redis before (e.g. the auction went back to draft), keep it in step
    try {
        if (await readLotState(lotUuid)) {
            await redis.hset(bidKeys.proxies(lotUuid), userId, JSON.stringify({ max: maxAmount, at: setAt.getTime() }));
        }
    } catch (error) {
        console.error(`[proxy] could not update the cached proxies of lot ${lotUuid}:`, error);
    }

    sendProxyBidSetEmail({ lotUuid, userId, maxAmount, setAt });

    return {
        message: `${hadProxy ? "Updated" : "Set"} ${who}'s maximum bid on Lot #${item.itemNumber} to ${formatMoney(maxAmount, currencyCode)}`,
        data: { lotUuid, itemNumber: item.itemNumber.toString(), proxyMax: String(maxAmount), proxySetAt: setAt.toISOString(), bidderUuid },
    };
};

/**
 * For the "Add proxy bid" form: auctions staff can still set proxies in (not
 * live yet, or proxy bidding switched on), with their lots that haven't opened.
 */
export const getStaffProxyOptionsService = async () => {
    const candidates = await prisma.auction.findMany({
        where: { deletedAt: null, status: { in: PROXY_SWITCH_AUCTION_STATUSES } },
        orderBy: [{ startTime: "asc" }, { id: "asc" }],
        select: {
            uuid: true,
            title: true,
            status: true,
            startTime: true,
            proxyBiddingEnabled: true,
            currency: { select: { code: true } },
            items: {
                where: { status: { in: PROXY_LOT_STATUSES } },
                orderBy: [{ itemNumber: "asc" }, { id: "asc" }],
                select: { uuid: true, itemNumber: true, title: true, startingPrice: true, currency: { select: { code: true } } },
            },
        },
    });
    const auctions = candidates.filter(staffCanSetProxy);
    return {
        auctions: auctions.map(({ items, currency, proxyBiddingEnabled, ...auction }) => ({
            ...auction,
            // what bidders see: switched on, and the 8h cutoff not reached
            proxyBiddingOpen: proxySwitchOpen({ ...auction, proxyBiddingEnabled }),
            lots: items.map((lot) => ({
                uuid: lot.uuid,
                itemNumber: lot.itemNumber.toString(),
                title: lot.title,
                startingPrice: String(lot.startingPrice),
                currencyCode: lot.currency?.code ?? currency.code,
            })),
        })),
    };
};

/** Bidders who may hold a proxy on the lot (verified on it), with their paddle and any proxy they already have */
export const getLotProxyBiddersService = async ({ lotUuid }) => {
    const item = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: {
            id: true,
            auctionId: true,
            startingPrice: true,
            estimateLow: true,
            estimateHigh: true,
            auction: {
                select: {
                    deletedAt: true,
                    rules: {
                        where: { ruleType: "BID_INCREMENT", isActive: true },
                        select: { valueType: true, rangeMin: true, rangeMax: true, value: true },
                    },
                },
            },
        },
    });
    if (!item || item.auction.deletedAt) throw httpError("Lot not found", 404);

    // the maximums to pick from, following the sale's increment rules: from the starting price (the lot hasn't
    // opened) up to 5× the high estimate — the rest behind "View more" (as bidders see on the lot page)
    const rules = item.auction.rules.map((rule) => ({
        valueType: rule.valueType,
        rangeMin: decimalOrNull(rule.rangeMin),
        rangeMax: decimalOrNull(rule.rangeMax),
        value: Number(rule.value),
    }));
    const estimate = Number(item.estimateHigh ?? item.estimateLow ?? item.startingPrice);
    const ladder = proxyBidOptions(Number(item.startingPrice), rules, estimate * PROXY_ESTIMATE_MULTIPLE);

    const rows = await prisma.lotBidder.findMany({
        where: { itemId: item.id, ...ELIGIBLE_LOT_BIDDER_WHERE },
        select: {
            user: {
                select: {
                    id: true,
                    uuid: true,
                    username: true,
                    email: true,
                    profile: { select: { firstName: true, lastName: true, displayName: true } },
                },
            },
        },
    });
    const userIds = rows.map((row) => row.user.id);
    const [participants, proxies] = await Promise.all([
        prisma.auctionParticipant.findMany({
            where: { auctionId: item.auctionId, userId: { in: userIds } },
            select: { userId: true, paddleNumber: true },
        }),
        prisma.autoBid.findMany({
            where: { itemId: item.id, bidderId: { in: userIds }, withdrawnAt: null },
            select: { bidderId: true, maxAmount: true },
        }),
    ]);
    const paddleOf = new Map(participants.map((p) => [p.userId.toString(), p.paddleNumber]));
    const proxyOf = new Map(proxies.map((p) => [p.bidderId.toString(), String(p.maxAmount)]));

    const bidders = rows
        .map(({ user }) => ({
            uuid: user.uuid,
            name: displayName(user),
            username: user.username,
            email: user.email,
            paddle: paddleOf.get(user.id.toString()) ?? null,
            proxyMax: proxyOf.get(user.id.toString()) ?? null,
        }))
        .sort((a, b) => (Number(a.paddle) || Infinity) - (Number(b.paddle) || Infinity) || (a.name ?? "").localeCompare(b.name ?? ""));
    return { bidders, ladder: { options: ladder.options.map(String), moreOptions: ladder.moreOptions.map(String) } };
};

// =====================================================================
// FLOOR BID (auctioneer console)
// The auctioneer enters a bid for a paddle raised in the room. The paddle
// holder must be verified on the lot, like any online bidder. Every auction
// type takes floor bids, so the auctioneer can bid on a bidder's behalf.
// =====================================================================

export const placeFloorBidService = async ({ lotUuid, paddleNumber, amount, expectedNextBid = null, ip, userAgent, staffUserId }) => {
    const lot = await ensureLotState(lotUuid);
    const paddle = `#${paddleNumber}`;

    const auction = await prisma.auction.findUnique({
        where: { id: BigInt(lot.auctionId) },
        select: {
            participants: { where: { paddleNumber }, select: { userId: true } },
        },
    });
    if (!auction) throw httpError("Auction not found", 404);

    const userId = auction.participants[0]?.userId?.toString();
    if (!userId) throw httpError(`No bidder holds paddle ${paddle} in this auction`, 404);
    if (!(await isVerifiedBidder(lotUuid, lot.lotId, userId))) {
        throw httpError(`Paddle ${paddle} isn't verified to bid on Lot #${lot.itemNumber}`, 403);
    }
    await assertWithinBiddingLimit({ userId, auctionId: lot.auctionId, amount, currencyCode: lot.currencyCode, who: `Paddle ${paddle}` });

    const { result } = await settleBid({
        mode: "FLOOR",
        lot,
        lotUuid,
        userId,
        amount,
        ip,
        userAgent,
        placedBy: staffUserId ?? "",
        // another bid (online, phone) may land while the auctioneer is entering this one: the bid only goes
        // on at the ask they saw, so a paddle — e.g. a proxy holder — is never bid for past what was called
        expectedAsk: expectedNextBid,
        errors: {
            ...ENGINE_ERRORS,
            ALREADY_LEADING: () => [`Paddle ${paddle} is already the highest bidder`, 409],
            ASK_MOVED: (l, r) => [
                `Another bid came in first — the next bid is now ${formatMoney(r.nextBid, l.currencyCode)}. Bid for paddle ${paddle} wasn't placed; check the bidder and amount again.`,
                409,
            ],
        },
    });
    const money = (value) => formatMoney(value, lot.currencyCode);

    return {
        message: result.leading
            ? `Bid of ${money(amount)} for paddle ${paddle} is the highest bid`
            : `Bid of ${money(amount)} for paddle ${paddle} was topped by a proxy bid — the bid is now ${money(result.currentBid)}`,
        data: result,
    };
};

// =====================================================================
// HAMMER: PLACE THE PROXIES (auctioneer console)
// Proxies don't bid while the lot is live. When the auctioneer clicks Sell,
// they're placed against the standing bid — only the highest bids, taking the lead
// at the next valid bid up to its max (equal maximums: the one set first) — and
// broadcast like any bid. The console then counts down and the auctioneer
// confirms the sale (POST /api/auction/lots/:lotUuid/hammer).
// =====================================================================

export const executeProxiesService = async ({ lotUuid }) => {
    const lot = await ensureLotState(lotUuid);
    if (lot.status !== "ACTIVE") throw httpError(`Lot #${lot.itemNumber} isn't live`, 409);

    const run = async () => {
        await ensureAuctionStatus(lot.auctionUuid);
        return runBidEngine({ mode: "EXECUTE", lotUuid, auctionUuid: lot.auctionUuid });
    };
    let result = await run();
    if (result.err === "NOT_LOADED") {
        await ensureLotState(lotUuid);
        result = await run();
    }
    if (result.err) {
        const [message, status] = (ENGINE_ERRORS[result.err] ?? (() => ["Could not place the proxy bids", 409]))(lot, result);
        throw httpError(message, status);
    }

    const merged = { ...lot, ...result.state };
    if (result.bids.length > 0 || result.proxyOutbid.length > 0) await broadcastLot(lotUuid, merged, result);

    const view = liveView(lotUuid, merged);
    const bidders = await biddersById(lot.auctionUuid, lot.auctionId, [view.leaderId]);
    const leader = view.leaderId ? (bidders.get(String(view.leaderId)) ?? null) : null;
    const proxyCount = await redis.hlen(bidKeys.proxies(lotUuid));
    const money = (value) => formatMoney(value, lot.currencyCode);
    const who = leader?.paddle ? `Paddle #${leader.paddle}` : (leader?.name ?? "the top bidder");

    let message;
    if (result.bids.length > 0) message = `Proxy bid placed — ${who} leads at ${money(view.currentBid)}`;
    else if (proxyCount === 0) message = "No proxy bids on this lot";
    else if (view.currentBid !== null) message = `No proxy bid beats ${money(view.currentBid)} — ${who} keeps the lead`;
    else message = "No proxy bid reaches the starting price";

    return {
        message,
        data: {
            lotUuid,
            proxyCount,
            proxyBidsPlaced: result.bids.length,
            currentBid: view.currentBid,
            bidCount: view.bidCount,
            leader,
        },
    };
};

// =====================================================================
// CALLOUT (auctioneer console)
// What the auctioneer says to the room — "Fair warning", "Going once" — shown
// to everyone watching the sale. Kept only a few seconds — long enough for a tab whose
// connection dropped or switched networks to pick it up when it reconnects ("callout:latest").
// =====================================================================

export const sendLotCalloutService = async ({ lotUuid, message }) => {
    const lot = await ensureLotState(lotUuid);
    if (lot.status !== "ACTIVE") throw httpError(`Lot #${lot.itemNumber} isn't live`, 409);
    if ((await ensureAuctionStatus(lot.auctionUuid)) !== "LIVE") {
        throw httpError("Bidding is paused for this auction", 409);
    }

    const callout = {
        id: randomUUID(),
        auctionUuid: lot.auctionUuid,
        lotUuid,
        itemNumber: String(lot.itemNumber),
        message,
        at: new Date().toISOString(),
    };
    await redis.set(bidKeys.auctionCallout(lot.auctionUuid), JSON.stringify(callout), "PX", CALLOUT_TTL_MS);
    emitTo(rooms.auction(lot.auctionUuid), "lot:callout", callout);

    return { message: "Sent to the room", data: callout };
};

// =====================================================================
// MY STANDING ON A LOT (bid dialog)
// =====================================================================

export const getMyLotStandingService = async ({ lotUuid, userId }) => {
    if (!userId) throw httpError("Authenticated user is required", 401);
    const user = BigInt(userId);

    const lot = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: {
            id: true,
            itemNumber: true,
            title: true,
            status: true,
            startingPrice: true,
            estimateLow: true,
            estimateHigh: true,
            currentBid: true,
            currentBidderId: true,
            bidCount: true,
            currency: { select: { code: true, symbol: true } },
            bidders: {
                where: { userId: user },
                select: {
                    status: true,
                    user: { select: { status: true, role: { select: { name: true } }, kyc: { select: { status: true } } } },
                },
            },
            auction: {
                select: {
                    id: true,
                    uuid: true,
                    status: true,
                    deletedAt: true,
                    proxyBiddingEnabled: true,
                    startTime: true,
                    currency: { select: { code: true, symbol: true } },
                    participants: { where: { userId: user }, select: { paddleNumber: true } },
                },
            },
        },
    });
    if (!lot || lot.auction.deletedAt) throw httpError("Lot not found", 404);

    const participant = lot.auction.participants[0] ?? null;
    const registration = lot.bidders[0]?.status ?? (participant ? "PENDING" : "NOT_REGISTERED");

    const auctionStatus = lot.auction.status;
    const biddingOpen = BIDDING_AUCTION_STATUSES.includes(auctionStatus);
    const state = biddingOpen ? await ensureLotState(lotUuid) : await readLotState(lotUuid);

    let position;
    if (state) {
        const view = liveView(lotUuid, state);
        const proxy = await redis.hget(bidKeys.proxies(lotUuid), String(userId));
        const rules = JSON.parse(state.rules || "[]");
        // from the low estimate (the next bid once bidding has passed it) up to 5× the high estimate
        // (the low one, or the starting price, when there's none), the rest behind "View more"
        const from = Math.max(Number(view.nextBid), Number(lot.estimateLow ?? 0));
        const estimate = Number(lot.estimateHigh ?? lot.estimateLow ?? lot.startingPrice);
        const maximums = biddingOpen ? proxyBidOptions(from, rules, estimate * PROXY_ESTIMATE_MULTIPLE) : { options: [], moreOptions: [] };
        position = {
            currentBid: view.currentBid,
            bidCount: view.bidCount,
            nextBid: biddingOpen ? view.nextBid : null,
            bidOptions: biddingOpen ? bidOptions(view.nextBid, rules).map(String) : [],
            proxyOptions: maximums.options.map(String),
            proxyMoreOptions: maximums.moreOptions.map(String),
            leading: view.leaderId === String(userId),
            proxyMax: proxy ? String(JSON.parse(proxy).max) : null,
        };
    } else {
        const count = Number(lot.bidCount);
        position = {
            currentBid: count > 0 && lot.currentBid !== null ? lot.currentBid.toString() : null,
            bidCount: String(count),
            nextBid: null,
            bidOptions: [],
            proxyOptions: [],
            proxyMoreOptions: [],
            leading: count > 0 && lot.currentBidderId === user,
            proxyMax: null,
        };
    }

    const bidder = lot.bidders[0]?.user;
    const verified = registration === "VERIFIED" && bidder?.status === "ACTIVE" && bidder?.role.name === "BIDDER" && bidder?.kyc?.status === "VERIFIED";
    const proxyOpen = lot.auction.proxyBiddingEnabled && !pastProxyCutoff(lot.auction.startTime);
    return serializeBigInt({
        lotUuid,
        itemNumber: lot.itemNumber,
        title: lot.title,
        status: lot.status,
        auctionStatus,
        currency: lot.currency ?? lot.auction.currency,
        registration,
        paddleNumber: participant?.paddleNumber ?? null,
        ...position,
        canBid: verified && lot.status === "ACTIVE" && auctionStatus === "LIVE",
        // staff can switch proxy bids off per auction; they close 8h before the auction starts
        proxyEnabled: proxyOpen,
        // left or changed until the lot opens
        canProxy: verified && biddingOpen && proxyOpen && PROXY_LOT_STATUSES.includes(lot.status),
    });
};

// =====================================================================
// LIVE READS FOR THE REST API (storefront + dashboard)
// =====================================================================

/**
 * Lots with live state get their current bid and bid count from Redis (the
 * database copy can be up to one scheduler tick behind). Never fails the read.
 */
export const overlayLiveBids = async (lots) => {
    if (lots.length === 0) return lots;
    try {
        const pipe = redis.pipeline();
        for (const lot of lots) pipe.hmget(bidKeys.lot(lot.uuid), "bidCount", "currentBid");
        const rows = await pipe.exec();

        return lots.map((lot, index) => {
            const [error, values] = rows[index];
            const count = error ? 0 : Number(values?.[0]) || 0;
            if (count === 0) return lot;
            return { ...lot, bidCount: BigInt(count), currentBid: String(values[1]) };
        });
    } catch (error) {
        console.error("[bidding] live overlay failed, serving saved bids:", error);
        return lots;
    }
};

/** One lot's live position + the top of its ladder (every bid when ladderSize is null); null when it has no live state. */
export const getLiveLotView = async (lotUuid, ladderSize) => {
    try {
        const [[, state], [, rawBids]] = await redis
            .pipeline()
            .hgetall(bidKeys.lot(lotUuid))
            .lrange(bidKeys.bids(lotUuid), ladderSize ? -ladderSize : 0, -1)
            .exec();
        if (!state || Object.keys(state).length === 0) return null;

        const { leaderId, ...view } = liveView(lotUuid, state);
        const bids = rawBids.map((raw) => JSON.parse(raw)).reverse();
        const bidders = await biddersById(state.auctionUuid, state.auctionId, [leaderId, ...bids.map((bid) => bid.u)]);
        return {
            ...view,
            leadingPaddle: leaderId ? (bidders.get(leaderId)?.paddle ?? null) : null,
            bids: bids.map((bid) => ({ ...toPublicBid(lotUuid, bid), paddle: bidders.get(String(bid.u))?.paddle ?? null })),
        };
    } catch (error) {
        console.error(`[bidding] live view failed for lot ${lotUuid}:`, error);
        return null;
    }
};

// =====================================================================
// DASHBOARD ACTIVITY (initial load; bid:new keeps it current)
// =====================================================================

const FEED_PAGE = 50;
const RECENT_WINDOW_MS = 5 * 60 * 1000;

export const getAuctionActivityService = async ({ auctionUuid }) => {
    const auction = await prisma.auction.findUnique({
        where: { uuid: auctionUuid },
        select: { id: true, uuid: true, title: true, status: true, deletedAt: true, currency: { select: { code: true, symbol: true } } },
    });
    if (!auction || auction.deletedAt) throw httpError("Auction not found", 404);

    const [[, rawFeed], [, topRaw], [, lotUuids]] = await redis
        .pipeline()
        .lrange(bidKeys.auctionFeed(auctionUuid), 0, -1)
        .zrevrange(bidKeys.auctionCounts(auctionUuid), 0, 9, "WITHSCORES")
        .smembers(bidKeys.auctionLots(auctionUuid))
        .exec();

    // every lot's position + its proxies
    const pipe = redis.pipeline();
    for (const lotUuid of lotUuids) {
        pipe.hmget(bidKeys.lot(lotUuid), "itemNumber", "title", "currentBid", "bidCount", "leaderId", "currencyCode", "currencySymbol");
        pipe.hgetall(bidKeys.proxies(lotUuid));
    }
    const lotRows = lotUuids.length ? await pipe.exec() : [];

    const lots = new Map();
    const proxies = [];
    lotUuids.forEach((lotUuid, index) => {
        const [itemNumber, title, currentBid, bidCount, leaderId, code, symbol] = lotRows[index * 2][1] ?? [];
        const count = Number(bidCount) || 0;
        lots.set(lotUuid, { itemNumber, title, currentBid: count > 0 ? Number(currentBid) : null, leaderId });

        for (const [userId, raw] of Object.entries(lotRows[index * 2 + 1][1] ?? {})) {
            const { max, at } = JSON.parse(raw);
            // still in play: can top the current bid, or is leading
            const inPlay = count === 0 || max > Number(currentBid) || userId === leaderId;
            if (!inPlay) continue;
            proxies.push({
                lotUuid,
                itemNumber: String(itemNumber),
                title,
                userId,
                maxAmount: String(max),
                currency: { code, symbol: symbol || null },
                placedAt: new Date(at).toISOString(),
                leading: count > 0 && userId === leaderId,
            });
        }
    });

    const feed = rawFeed.map((raw) => JSON.parse(raw));
    const top = [];
    for (let i = 0; i < topRaw.length; i += 2) top.push({ userId: topRaw[i], bids: Number(topRaw[i + 1]) });

    const bidders = await biddersById(auctionUuid, auction.id, [...feed.map((bid) => bid.u), ...top.map((row) => row.userId), ...proxies.map((proxy) => proxy.userId)]);
    const bidderOf = (userId) => bidders.get(String(userId)) ?? null;

    const since = Date.now() - RECENT_WINDOW_MS;
    const stats = await readStats(auctionUuid);

    return serializeBigInt({
        auction: { uuid: auction.uuid, title: auction.title, status: auction.status, currency: auction.currency },
        stats: {
            ...stats,
            // the feed holds the last FEED_SIZE bids, which covers any realistic 5 minutes
            recentBids: feed.filter((bid) => bid.t >= since).length,
            proxiesInPlay: proxies.length,
        },
        feed: feed.slice(0, FEED_PAGE).map((bid) => ({
            ...toPublicBid(bid.lot, bid),
            lotUuid: bid.lot,
            itemNumber: String(bid.n),
            title: lots.get(bid.lot)?.title ?? null,
            bidder: bidderOf(bid.u),
        })),
        topBidders: top.map(({ userId, bids }) => ({ bidder: bidderOf(userId), bids })),
        proxies: proxies.sort((a, b) => Number(b.maxAmount) - Number(a.maxAmount)).map(({ userId, ...proxy }) => ({ ...proxy, bidder: bidderOf(userId) })),
    });
};

// =====================================================================
// AUCTIONEER CONSOLE (the sale's live lot; bid:new keeps it current)
// =====================================================================

/** Bids shown in the console's log */
const CONSOLE_LADDER = 100;

/** Lots the auctioneer can open next (mirrors STARTABLE_LOT_STATUSES in liveAuction.services.js) */
const NEXT_LOT_STATUSES = ["DRAFT", "SCHEDULED"];
const CLOSED_LOT_STATUSES = ["SOLD", "UNSOLD", "PASSED", "WITHDRAWN"];

const byPaddle = (a, b) => (Number(a.paddle) || 0) - (Number(b.paddle) || 0);

export const getAuctionConsoleService = async ({ auctionUuid }) => {
    const auction = await prisma.auction.findUnique({
        where: { uuid: auctionUuid },
        select: {
            id: true,
            uuid: true,
            title: true,
            status: true,
            auctionType: true,
            deletedAt: true,
            currency: { select: { code: true, symbol: true } },
            category: { select: { name: true } },
            auctionFees: {
                where: { feeType: "BUYER_PREMIUM", isActive: true },
                orderBy: { sortOrder: "asc" },
                select: { name: true, calculationType: true, value: true },
            },
            items: { orderBy: { itemNumber: "asc" }, select: { uuid: true, itemNumber: true, title: true, status: true } },
        },
    });
    if (!auction || auction.deletedAt) throw httpError("Auction not found", 404);

    const { items } = auction;
    const live = items.find((lot) => lot.status === "ACTIVE");
    // first lot not yet offered, else the first one that got no bids (re-offer)
    const next = items.find((lot) => NEXT_LOT_STATUSES.includes(lot.status)) ?? items.find((lot) => lot.status === "UNSOLD");

    // the latest lot sold in this sale — every staff console shows it in the green "sold" banner,
    // not only the screen that hammered it
    const sale = await prisma.auctionWinner.findFirst({
        where: { auctionId: auction.id },
        orderBy: { wonAt: "desc" },
        select: {
            finalHammerPrice: true,
            buyerPremiumAmount: true,
            totalAmountDue: true,
            item: {
                select: {
                    uuid: true,
                    itemNumber: true,
                    title: true,
                    status: true,
                    currentBid: true,
                    bidCount: true,
                    currency: { select: { code: true, symbol: true } },
                },
            },
            winner: {
                select: {
                    uuid: true,
                    username: true,
                    profile: { select: { displayName: true, firstName: true, lastName: true } },
                    auctionParticipations: { where: { auctionId: auction.id }, select: { paddleNumber: true } },
                },
            },
        },
    });
    const lastSale = sale
        ? (({ currency, ...lot }) => ({
              lot,
              currency: currency ?? auction.currency,
              hammerPrice: sale.finalHammerPrice,
              buyerPremium: sale.buyerPremiumAmount,
              totalAmountDue: sale.totalAmountDue,
              winner: {
                  uuid: sale.winner.uuid,
                  paddle: sale.winner.auctionParticipations[0]?.paddleNumber ?? null,
                  name: displayName(sale.winner),
              },
          }))(sale.item)
        : null;

    const base = {
        lastSale,
        auction: {
            uuid: auction.uuid,
            title: auction.title,
            status: auction.status,
            auctionType: auction.auctionType,
            currency: auction.currency,
            lotCount: items.length,
            closedLots: items.filter((lot) => CLOSED_LOT_STATUSES.includes(lot.status)).length,
        },
        buyerPremium: auction.auctionFees,
        nextLot: next ? { uuid: next.uuid, itemNumber: next.itemNumber, title: next.title, status: next.status } : null,
        lot: null,
        position: null,
        bids: [],
        floorBidders: [],
        proxyBook: { count: 0, topMax: null },
    };
    if (!live) return serializeBigInt(base);

    const lotUuid = live.uuid;
    const lot = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: {
            id: true,
            uuid: true,
            itemNumber: true,
            title: true,
            artistName: true,
            medium: true,
            yearCreated: true,
            status: true,
            startingPrice: true,
            reservePrice: true,
            estimateLow: true,
            estimateHigh: true,
            currency: { select: { code: true, symbol: true } },
            category: { select: { name: true } },
            images: {
                where: { mediaType: "IMAGE" },
                orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
                take: 1,
                select: { url: true, thumbnailUrl: true },
            },
        },
    });

    const biddingOpen = BIDDING_AUCTION_STATUSES.includes(auction.status);
    const state = biddingOpen ? await ensureLotState(lotUuid) : await readLotState(lotUuid);
    const [rawBids, rawProxies] = state ? await Promise.all([redis.lrange(bidKeys.bids(lotUuid), -CONSOLE_LADDER, -1), redis.hgetall(bidKeys.proxies(lotUuid))]) : [[], {}];
    const ladder = rawBids.map((raw) => JSON.parse(raw)).reverse(); // newest first
    // proxies waiting for the hammer: the console places them when the auctioneer clicks Sell
    const proxyMaxes = Object.values(rawProxies).map((raw) => Number(JSON.parse(raw).max));
    const proxyBook = { count: proxyMaxes.length, topMax: proxyMaxes.length ? String(Math.max(...proxyMaxes)) : null };

    let position;
    if (state) {
        const view = liveView(lotUuid, state);
        position = {
            currentBid: view.currentBid,
            bidCount: view.bidCount,
            nextBid: view.nextBid,
            bidOptions: auction.status === "LIVE" ? bidOptions(view.nextBid, JSON.parse(state.rules || "[]")).map(String) : [],
            leaderId: view.leaderId,
        };
    } else {
        position = { currentBid: null, bidCount: "0", nextBid: String(lot.startingPrice), bidOptions: [], leaderId: null };
    }

    const bidders = await biddersById(auctionUuid, auction.id, [position.leaderId, ...ladder.map((bid) => bid.u)]);
    const { leaderId, ...openPosition } = position;
    const top = ladder[0];
    const reserve = lot.reservePrice === null ? null : Number(lot.reservePrice);

    // paddles the auctioneer can enter bids for — those holding a proxy on the lot first, highest maximum on top
    const rows = await prisma.lotBidder.findMany({
        where: { itemId: lot.id, ...ELIGIBLE_LOT_BIDDER_WHERE },
        select: {
            // a phone bidder picked this lot on Manage Bidders
            phoneInterestAt: true,
            user: {
                select: {
                    id: true,
                    uuid: true,
                    username: true,
                    phoneBidderAt: true,
                    profile: { select: { displayName: true, firstName: true, lastName: true } },
                    auctionParticipations: { where: { auctionId: auction.id }, select: { paddleNumber: true } },
                },
            },
        },
    });
    const proxyMaxOf = (userId) => {
        const raw = rawProxies[userId.toString()];
        return raw ? String(JSON.parse(raw).max) : null;
    };
    // then phone bidders interested in the lot, then everyone else by paddle
    const floorBidders = rows
        .map(({ user, phoneInterestAt }) => ({
            uuid: user.uuid,
            paddle: user.auctionParticipations[0]?.paddleNumber ?? null,
            name: displayName(user),
            proxyMax: proxyMaxOf(user.id),
            phoneBidder: user.phoneBidderAt !== null,
            phoneInterest: user.phoneBidderAt !== null && phoneInterestAt !== null,
        }))
        .filter((bidder) => bidder.paddle)
        .sort(
            (a, b) =>
                Number(b.proxyMax ?? -1) - Number(a.proxyMax ?? -1) ||
                Number(b.phoneInterest) - Number(a.phoneInterest) ||
                byPaddle(a, b)
        );

    const { images, category, id, ...lotFields } = lot; // eslint-disable-line no-unused-vars
    return serializeBigInt({
        ...base,
        lot: {
            ...lotFields,
            category: category?.name ?? auction.category?.name ?? null,
            imageUrl: images[0]?.url ?? null,
            currency: lot.currency ?? auction.currency,
        },
        position: {
            ...openPosition,
            reserveMet: openPosition.currentBid !== null && (reserve === null || Number(openPosition.currentBid) >= reserve),
            leader: leaderId && top ? { ...(bidders.get(String(leaderId)) ?? { uuid: null, paddle: null, name: null }), source: toPublicBid(lotUuid, top).source } : null,
        },
        bids: ladder.map((bid) => ({ ...toPublicBid(lotUuid, bid), bidder: bidders.get(String(bid.u)) ?? null })),
        floorBidders,
        proxyBook,
        // the sale's BID_INCREMENT rules, so the console can list every valid step (the floor-bid amount dropdown)
        incrementRules: state ? JSON.parse(state.rules || "[]") : [],
    });
};

// =====================================================================
// PHONE BIDDING CONSOLE (operations)
// An operations account (or super admin) is on the phone with one phone
// bidder per lot: they pick a lot, put a phone bidder on their line for it
// (lot_phone_assignments) and place bids only for that bidder. No hammer,
// no callouts. A phone bidder is on one line per lot; the next lot can have
// a different bidder or the same one. Bids go in as PHONE bids.
// =====================================================================

/** Lots a phone bidder can be put on a line for: not yet offered, live, or up for a re-offer */
const PHONE_LINE_LOT_STATUSES = ["DRAFT", "SCHEDULED", "ACTIVE", "UNSOLD"];

const PERSON_NAME_SELECT = { uuid: true, username: true, profile: { select: { displayName: true, firstName: true, lastName: true } } };

/** Verified bidders on the lot (or lots: `{ in: [...] }`) who are marked "Phone bidder", with their paddle in the sale */
const phoneBidderRows = (itemId, auctionId) =>
    prisma.lotBidder.findMany({
        where: {
            itemId,
            ...ELIGIBLE_LOT_BIDDER_WHERE,
            user: { ...ELIGIBLE_LOT_BIDDER_WHERE.user, phoneBidderAt: { not: null } },
        },
        select: {
            itemId: true,
            phoneInterestAt: true,
            user: {
                select: {
                    id: true,
                    ...PERSON_NAME_SELECT,
                    auctionParticipations: { where: { auctionId }, select: { paddleNumber: true } },
                },
            },
        },
    });

const paddleIn = (user) => user?.auctionParticipations?.[0]?.paddleNumber ?? null;

/** The sale's lots, with the phone bidder on the caller's line for each */
export const getPhoneConsoleService = async ({ auctionUuid, operatorId }) => {
    const auction = await prisma.auction.findUnique({
        where: { uuid: auctionUuid },
        select: {
            id: true,
            uuid: true,
            title: true,
            status: true,
            deletedAt: true,
            currency: { select: { code: true, symbol: true } },
            items: {
                orderBy: { itemNumber: "asc" },
                select: { id: true, uuid: true, itemNumber: true, title: true, artistName: true, status: true },
            },
        },
    });
    if (!auction || auction.deletedAt) throw httpError("Auction not found", 404);

    const lines = await prisma.lotPhoneAssignment.findMany({
        where: { operatorId: BigInt(operatorId), item: { auctionId: auction.id }, operator: { role: { name: { in: PHONE_OPERATOR_ROLES } } } },
        select: {
            itemId: true,
            bidder: { select: { ...PERSON_NAME_SELECT, auctionParticipations: { where: { auctionId: auction.id }, select: { paddleNumber: true } } } },
        },
    });
    // an operator can be on the line with several phone bidders on a lot
    const linesOf = new Map();
    for (const line of lines) {
        const key = line.itemId.toString();
        linesOf.set(key, [...(linesOf.get(key) ?? []), line.bidder]);
    }

    return serializeBigInt({
        auction: {
            uuid: auction.uuid,
            title: auction.title,
            status: auction.status,
            currency: auction.currency,
            lotCount: auction.items.length,
            closedLots: auction.items.filter((lot) => CLOSED_LOT_STATUSES.includes(lot.status)).length,
        },
        liveLotUuid: auction.items.find((lot) => lot.status === "ACTIVE")?.uuid ?? null,
        lots: auction.items.map(({ id, ...lot }) => ({
            ...lot,
            canAssign: PHONE_LINE_LOT_STATUSES.includes(lot.status),
            myBidders: (linesOf.get(id.toString()) ?? [])
                .map((bidder) => ({ uuid: bidder.uuid, paddle: paddleIn(bidder), name: displayName(bidder) }))
                .sort(byPaddle),
        })),
    });
};

/** One lot for the phone console: where the bidding stands, its bids, and its phone bidders (who's on which line) */
export const getPhoneConsoleLotService = async ({ lotUuid, operatorId }) => {
    const lot = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: {
            id: true,
            uuid: true,
            itemNumber: true,
            title: true,
            artistName: true,
            medium: true,
            yearCreated: true,
            status: true,
            startingPrice: true,
            reservePrice: true,
            estimateLow: true,
            estimateHigh: true,
            currency: { select: { code: true, symbol: true } },
            category: { select: { name: true } },
            images: {
                where: { mediaType: "IMAGE" },
                orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
                take: 1,
                select: { url: true },
            },
            auction: {
                select: {
                    id: true,
                    uuid: true,
                    status: true,
                    deletedAt: true,
                    currency: { select: { code: true, symbol: true } },
                    category: { select: { name: true } },
                },
            },
        },
    });
    if (!lot || lot.auction.deletedAt) throw httpError("Lot not found", 404);
    const { auction } = lot;

    const live = lot.status === "ACTIVE";
    const state = live && BIDDING_AUCTION_STATUSES.includes(auction.status) ? await ensureLotState(lotUuid) : await readLotState(lotUuid);
    const [rawBids, rawProxies] = state
        ? await Promise.all([redis.lrange(bidKeys.bids(lotUuid), -CONSOLE_LADDER, -1), redis.hgetall(bidKeys.proxies(lotUuid))])
        : [[], {}];
    const ladder = rawBids.map((raw) => JSON.parse(raw)).reverse(); // newest first
    const proxyMaxes = Object.values(rawProxies).map((raw) => Number(JSON.parse(raw).max));

    let position = null;
    let leaderId = null;
    if (live && state) {
        const view = liveView(lotUuid, state);
        leaderId = view.leaderId;
        position = {
            currentBid: view.currentBid,
            bidCount: view.bidCount,
            nextBid: view.nextBid,
            bidOptions: auction.status === "LIVE" ? bidOptions(view.nextBid, JSON.parse(state.rules || "[]")).map(String) : [],
        };
    }

    const bidders = await biddersById(auction.uuid, auction.id, [leaderId, ...ladder.map((bid) => bid.u)]);
    const reserve = lot.reservePrice === null ? null : Number(lot.reservePrice);
    const top = ladder[0];

    const [rows, lines] = await Promise.all([
        phoneBidderRows(lot.id, auction.id),
        prisma.lotPhoneAssignment.findMany({
            // only Operations accounts hold phone lines (older pairs may name someone else)
            where: { itemId: lot.id, operator: { role: { name: { in: PHONE_OPERATOR_ROLES } } } },
            select: { operatorId: true, bidderId: true, operator: { select: PERSON_NAME_SELECT } },
        }),
    ]);
    const me = String(operatorId);
    const lineOf = new Map(lines.map((line) => [line.bidderId.toString(), line]));
    const myBidderIds = new Set(lines.filter((line) => line.operatorId.toString() === me).map((line) => line.bidderId.toString()));

    // the caller's bidders first, then those interested in the lot, then by paddle
    const phoneBidders = rows
        .map(({ user, phoneInterestAt }) => {
            const line = lineOf.get(user.id.toString());
            const raw = rawProxies[user.id.toString()];
            return {
                uuid: user.uuid,
                paddle: paddleIn(user),
                name: displayName(user),
                phoneInterest: phoneInterestAt !== null,
                proxyMax: raw ? String(JSON.parse(raw).max) : null,
                line: line ? { mine: line.operatorId.toString() === me, operator: displayName(line.operator) } : null,
                mine: myBidderIds.has(user.id.toString()),
            };
        })
        .filter((bidder) => bidder.paddle)
        .sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.phoneInterest) - Number(a.phoneInterest) || byPaddle(a, b));
    const mine = phoneBidders.filter((bidder) => bidder.mine);

    const { images, category, id, auction: _auction, ...lotFields } = lot; // eslint-disable-line no-unused-vars
    return serializeBigInt({
        lot: {
            ...lotFields,
            category: category?.name ?? auction.category?.name ?? null,
            imageUrl: images[0]?.url ?? null,
            currency: lot.currency ?? auction.currency,
        },
        auctionStatus: auction.status,
        canAssign: PHONE_LINE_LOT_STATUSES.includes(lot.status),
        position: position && {
            ...position,
            reserveMet: position.currentBid !== null && (reserve === null || Number(position.currentBid) >= reserve),
            leader:
                leaderId && top
                    ? { ...(bidders.get(String(leaderId)) ?? { uuid: null, paddle: null, name: null }), source: toPublicBid(lotUuid, top).source }
                    : null,
        },
        bids: ladder.map((bid) => ({ ...toPublicBid(lotUuid, bid), bidder: bidders.get(String(bid.u)) ?? null })),
        proxyBook: { count: proxyMaxes.length, topMax: proxyMaxes.length ? String(Math.max(...proxyMaxes)) : null },
        phoneBidders: phoneBidders.map(({ mine: _mine, ...bidder }) => bidder), // eslint-disable-line no-unused-vars
        // the phone bidders on the caller's line for this lot (an operator can have several)
        myBidders: mine.map((bidder) => ({ uuid: bidder.uuid, paddle: bidder.paddle, name: bidder.name })),
    });
};

const phoneLineLot = async (lotUuid) => {
    const lot = await prisma.auctionItem.findUnique({
        where: { uuid: lotUuid },
        select: { id: true, itemNumber: true, status: true, auctionId: true, auction: { select: { deletedAt: true } } },
    });
    if (!lot || lot.auction.deletedAt) throw httpError("Lot not found", 404);
    return lot;
};

// ---------------------------------------------------------------------
// PHONE ASSIGNMENTS (super admin) — which operations user calls which
// phone bidder, lot by lot. The Phone Console shows each operator theirs.
// ---------------------------------------------------------------------

/** Auctions whose lots can still be mapped (not finished) */
const PHONE_ASSIGN_AUCTION_STATUSES = ["DRAFT", "SCHEDULED", "PREVIEW", "LIVE", "PAUSED"];

/** Accounts a phone bidder can be assigned to */
const PHONE_OPERATOR_ROLES = ["OPERATIONS"];

const findOperator = async (operatorUuid) => {
    const user = await prisma.user.findFirst({
        where: { uuid: operatorUuid, deletedAt: null, role: { name: { in: PHONE_OPERATOR_ROLES } } },
        select: { id: true, ...PERSON_NAME_SELECT },
    });
    if (!user) throw httpError("That user isn't an operations account", 404);
    return user;
};

/** An auction's lots with their verified phone bidders and the operator → bidder mapping on each */
export const getPhoneAssignmentsService = async ({ auctionUuid }) => {
    const [auctions, operators] = await Promise.all([
        prisma.auction.findMany({
            where: { deletedAt: null, status: { in: PHONE_ASSIGN_AUCTION_STATUSES } },
            orderBy: { startTime: "asc" },
            select: { uuid: true, title: true, status: true, startTime: true },
        }),
        prisma.user.findMany({
            where: { deletedAt: null, role: { name: { in: PHONE_OPERATOR_ROLES } } },
            orderBy: { createdAt: "asc" },
            select: { ...PERSON_NAME_SELECT, email: true, status: true },
        }),
    ]);

    // the asked-for auction, else a running one, else the next one up
    const picked = auctionUuid
        ? auctions.find((auction) => auction.uuid === auctionUuid)
        : (auctions.find((auction) => ["LIVE", "PAUSED"].includes(auction.status)) ?? auctions[0]);
    if (auctionUuid && !picked) throw httpError("Auction not found, or it has finished", 404);

    const base = {
        auctions,
        operators: operators.map((user) => ({ uuid: user.uuid, name: displayName(user), email: user.email, active: user.status === "ACTIVE" })),
        auction: picked ?? null,
        lots: [],
    };
    if (!picked) return serializeBigInt(base);

    const auction = await prisma.auction.findUnique({
        where: { uuid: picked.uuid },
        select: {
            id: true,
            items: { orderBy: { itemNumber: "asc" }, select: { id: true, uuid: true, itemNumber: true, title: true, artistName: true, status: true } },
        },
    });
    const itemIds = auction.items.map((lot) => lot.id);
    const participantSelect = { auctionParticipations: { where: { auctionId: auction.id }, select: { paddleNumber: true } } };
    const [rows, lines] = await Promise.all([
        itemIds.length ? phoneBidderRows({ in: itemIds }, auction.id) : [],
        prisma.lotPhoneAssignment.findMany({
            where: { itemId: { in: itemIds } },
            orderBy: { createdAt: "asc" },
            select: {
                itemId: true,
                updatedAt: true,
                operator: { select: { ...PERSON_NAME_SELECT, deletedAt: true, role: { select: { name: true } } } },
                bidder: { select: { ...PERSON_NAME_SELECT, ...participantSelect } },
                assignedBy: { select: PERSON_NAME_SELECT },
            },
        }),
    ]);

    const biddersOn = new Map();
    for (const { itemId, phoneInterestAt, user } of rows) {
        const paddle = paddleIn(user);
        if (!paddle) continue;
        const list = biddersOn.get(itemId.toString()) ?? [];
        list.push({ uuid: user.uuid, paddle, name: displayName(user), phoneInterest: phoneInterestAt !== null });
        biddersOn.set(itemId.toString(), list);
    }
    const linesOn = new Map();
    for (const line of lines) {
        const list = linesOn.get(line.itemId.toString()) ?? [];
        // pairs left from before assignments moved here, or that no longer hold — shown so they can be removed
        const operatorOk = !line.operator.deletedAt && PHONE_OPERATOR_ROLES.includes(line.operator.role?.name);
        const bidderOk = (biddersOn.get(line.itemId.toString()) ?? []).some((bidder) => bidder.uuid === line.bidder.uuid);
        list.push({
            operator: { uuid: line.operator.uuid, name: displayName(line.operator) },
            bidder: { uuid: line.bidder.uuid, paddle: paddleIn(line.bidder), name: displayName(line.bidder) },
            assignedBy: line.assignedBy ? displayName(line.assignedBy) : null,
            updatedAt: line.updatedAt,
            problem: !operatorOk
                ? "Not an Operations account — remove this"
                : !bidderOk
                  ? "No longer a verified phone bidder on this lot"
                  : null,
        });
        linesOn.set(line.itemId.toString(), list);
    }

    return serializeBigInt({
        ...base,
        lots: auction.items.map(({ id, ...lot }) => ({
            ...lot,
            canAssign: PHONE_LINE_LOT_STATUSES.includes(lot.status),
            // interested in the lot first, then by paddle
            phoneBidders: (biddersOn.get(id.toString()) ?? []).sort((a, b) => Number(b.phoneInterest) - Number(a.phoneInterest) || byPaddle(a, b)),
            assignments: linesOn.get(id.toString()) ?? [],
        })),
    });
};

/** Put a phone bidder on an operator's line for a lot (an operator can have several bidders on a lot) */
export const assignPhoneBidderService = async ({ lotUuid, operatorUuid, bidderUuid, assignedById }) => {
    const lot = await phoneLineLot(lotUuid);
    if (!PHONE_LINE_LOT_STATUSES.includes(lot.status)) {
        throw httpError(`Lot #${lot.itemNumber} is ${lot.status.toLowerCase()} — phone bidders can't be assigned to it`, 409);
    }
    const operator = await findOperator(operatorUuid);

    const row = (await phoneBidderRows(lot.id, lot.auctionId)).find(({ user }) => user.uuid === bidderUuid);
    if (!row) throw httpError(`That bidder isn't a verified phone bidder on Lot #${lot.itemNumber}`, 404);
    const paddle = paddleIn(row.user);
    if (!paddle) throw httpError("That bidder has no paddle in this auction", 409);

    const taken = await prisma.lotPhoneAssignment.findUnique({
        where: { itemId_bidderId: { itemId: lot.id, bidderId: row.user.id } },
        select: { operatorId: true, operator: { select: PERSON_NAME_SELECT } },
    });
    if (taken && taken.operatorId !== operator.id) {
        throw httpError(`Paddle #${paddle} is already assigned to ${displayName(taken.operator) ?? "another operator"} for Lot #${lot.itemNumber}`, 409);
    }
    const data = { lotUuid, operator: { uuid: operator.uuid, name: displayName(operator) }, bidder: { uuid: row.user.uuid, paddle, name: displayName(row.user) } };
    if (taken) {
        return { message: `Paddle #${paddle} is already with ${displayName(operator) ?? "the operator"} for Lot #${lot.itemNumber}`, data };
    }

    try {
        await prisma.lotPhoneAssignment.create({
            data: { itemId: lot.id, operatorId: operator.id, bidderId: row.user.id, assignedById: assignedById ? BigInt(assignedById) : null },
        });
    } catch (error) {
        // someone else assigned the bidder between the check and the write
        if (error?.code === "P2002") throw httpError(`Paddle #${paddle} was just assigned to someone else for Lot #${lot.itemNumber}`, 409);
        throw error;
    }

    return { message: `Paddle #${paddle} assigned to ${displayName(operator) ?? "the operator"} for Lot #${lot.itemNumber}`, data };
};

/** Take a phone bidder (or, without `bidderUuid`, all of them) off an operator's line for a lot */
export const releasePhoneBidderService = async ({ lotUuid, operatorUuid, bidderUuid }) => {
    const lot = await phoneLineLot(lotUuid);
    // any account, so a pair whose user is no longer in Operations can still be cleared
    const operator = await prisma.user.findUnique({ where: { uuid: operatorUuid }, select: { id: true, ...PERSON_NAME_SELECT } });
    if (!operator) throw httpError("User not found", 404);
    const { count } = await prisma.lotPhoneAssignment.deleteMany({
        where: { itemId: lot.id, operatorId: operator.id, ...(bidderUuid ? { bidder: { uuid: bidderUuid } } : {}) },
    });
    const who = displayName(operator) ?? "the operator";
    return {
        message: count
            ? `Removed ${count === 1 ? `${who}'s phone bidder` : `${count} of ${who}'s phone bidders`} for Lot #${lot.itemNumber}`
            : `${who} had no ${bidderUuid ? "such " : ""}phone bidder for Lot #${lot.itemNumber}`,
        data: { lotUuid },
    };
};

/** A bid for a phone bidder on the caller's line for the live lot (`bidderUuid` picks one when the operator has several) */
export const placePhoneBidService = async ({ lotUuid, operatorId, bidderUuid, amount, ip, userAgent }) => {
    // the engine refuses a lot that isn't live
    const lot = await ensureLotState(lotUuid);

    const lines = await prisma.lotPhoneAssignment.findMany({
        where: {
            itemId: BigInt(lot.lotId),
            operatorId: BigInt(operatorId),
            // only Operations accounts hold phone lines (older pairs may name someone else)
            operator: { role: { name: { in: PHONE_OPERATOR_ROLES } } },
        },
        select: {
            bidder: {
                select: {
                    id: true,
                    uuid: true,
                    phoneBidderAt: true,
                    auctionParticipations: { where: { auctionId: BigInt(lot.auctionId) }, select: { paddleNumber: true } },
                },
            },
        },
    });
    if (lines.length === 0) throw httpError(`No phone bidder is assigned to you for Lot #${lot.itemNumber} — a super admin assigns them on Phone Assignments`, 409);
    const line = bidderUuid ? lines.find((l) => l.bidder.uuid === bidderUuid) : lines.length === 1 ? lines[0] : null;
    if (!line) {
        throw httpError(
            bidderUuid
                ? `That bidder isn't on your line for Lot #${lot.itemNumber}`
                : `You have ${lines.length} phone bidders on Lot #${lot.itemNumber} — pick which one you're bidding for`,
            409
        );
    }

    const userId = line.bidder.id.toString();
    const paddle = `#${paddleIn(line.bidder) ?? "?"}`;
    if (!line.bidder.phoneBidderAt) throw httpError(`Paddle ${paddle} is no longer a phone bidder`, 403);
    await checkRate(`phone:${operatorId}`);
    if (!(await isVerifiedBidder(lotUuid, lot.lotId, userId))) {
        throw httpError(`Paddle ${paddle} isn't verified to bid on Lot #${lot.itemNumber}`, 403);
    }
    await assertWithinBiddingLimit({ userId, auctionId: lot.auctionId, amount, currencyCode: lot.currencyCode, who: `Paddle ${paddle}` });

    const { result } = await settleBid({
        mode: "PHONE",
        lot,
        lotUuid,
        userId,
        amount,
        ip,
        userAgent,
        placedBy: operatorId,
        errors: { ...ENGINE_ERRORS, ALREADY_LEADING: () => [`Paddle ${paddle} is already the highest bidder`, 409] },
    });
    const money = (value) => formatMoney(value, lot.currencyCode);

    return {
        message: result.leading
            ? `Phone bid of ${money(amount)} for paddle ${paddle} is the highest bid`
            : `Phone bid of ${money(amount)} for paddle ${paddle} was topped by a proxy bid — the bid is now ${money(result.currentBid)}`,
        data: result,
    };
};

// =====================================================================
// DASHBOARD HOME (every running sale at a glance — Redis only)
// =====================================================================

/**
 * For each running sale ({ id, uuid, liveLotUuid }): bid totals, the live lot's
 * current position, and its latest `feedSize` bids, each with the bidder and
 * whether it still leads its lot. Returns a Map keyed by auction uuid.
 */
export const getSalesBidSnapshot = async (auctions, { feedSize = 10 } = {}) => {
    const result = new Map();
    if (auctions.length === 0) return result;

    const feedPipe = redis.pipeline();
    for (const { uuid } of auctions) feedPipe.lrange(bidKeys.auctionFeed(uuid), 0, feedSize - 1);
    const feeds = (await feedPipe.exec()).map(([, raw]) => (raw ?? []).map((bid) => JSON.parse(bid)));

    // where each lot stands now (lots in the feeds + each sale's live lot)
    const lotUuids = [...new Set([...feeds.flat().map((bid) => bid.lot), ...auctions.map((a) => a.liveLotUuid).filter(Boolean)])];
    const lotPipe = redis.pipeline();
    for (const lotUuid of lotUuids) {
        lotPipe.hmget(bidKeys.lot(lotUuid), "currentBid", "bidCount", "leaderId", "title", "currencyCode", "currencySymbol");
    }
    const lotRows = lotUuids.length ? await lotPipe.exec() : [];
    const lots = new Map(
        lotUuids.map((lotUuid, index) => {
            const [currentBid, bidCount, leaderId, title, code, symbol] = lotRows[index][1] ?? [];
            const count = Number(bidCount) || 0;
            return [
                lotUuid,
                {
                    currentBid: count > 0 ? Number(currentBid) : null,
                    bidCount: count,
                    leaderId,
                    title,
                    currency: code ? { code, symbol: symbol || null } : null,
                },
            ];
        }),
    );

    await Promise.all(
        auctions.map(async ({ id, uuid, liveLotUuid }, index) => {
            const feed = feeds[index];
            const [stats, bidders] = await Promise.all([
                readStats(uuid),
                biddersById(
                    uuid,
                    id,
                    feed.map((bid) => bid.u),
                ),
            ]);
            const live = liveLotUuid ? lots.get(liveLotUuid) : null;

            result.set(uuid, {
                stats,
                liveLot: live && live.bidCount > 0 ? { currentBid: live.currentBid, bidCount: live.bidCount } : null,
                bids: feed.map((bid) => {
                    const lot = lots.get(bid.lot);
                    return {
                        ...toPublicBid(bid.lot, bid),
                        lotUuid: bid.lot,
                        itemNumber: String(bid.n),
                        title: lot?.title ?? null,
                        currency: lot?.currency ?? null,
                        bidder: bidders.get(String(bid.u)) ?? null,
                        leading: !!lot && String(lot.leaderId) === String(bid.u) && lot.currentBid === Number(bid.a),
                    };
                }),
            });
        }),
    );

    return result;
};

// =====================================================================
// DASHBOARD BID HISTORY
// =====================================================================

/**
 * Every bid still held in Redis for these lots (running sales, or an ended
 * sale whose bids aren't written yet), oldest first, as a Map keyed by lot
 * uuid. Lots without bids here are left out — read the bids table for them.
 */
export const readLiveLotBids = async (lotUuids) => {
    const result = new Map();
    if (lotUuids.length === 0) return result;

    const pipe = redis.pipeline();
    for (const lotUuid of lotUuids) pipe.lrange(bidKeys.bids(lotUuid), 0, -1);
    const rows = await pipe.exec();

    lotUuids.forEach((lotUuid, index) => {
        const [error, raw] = rows[index];
        if (error || !raw?.length) return;
        result.set(
            lotUuid,
            raw.map((entry) => {
                const bid = JSON.parse(entry);
                return { ...toPublicBid(lotUuid, bid), seq: Number(bid.seq), userId: String(bid.u), placedById: bid.by ? String(bid.by) : null };
            }),
        );
    });
    return result;
};

// =====================================================================
// LOT + AUCTION LIFECYCLE
// =====================================================================

/**
 * Stops bids on a lot that is about to close and returns its final position
 * (null when it never had live state). Call inside the closing transaction;
 * if that transaction fails, call syncLotBidding / syncAuctionBidding to reopen.
 */
export const freezeLotBidding = async (lotUuid) => {
    const key = bidKeys.lot(lotUuid);
    const before = await readLotState(lotUuid);
    if (!before) return null;

    // the proxies are placed and bids stopped in one atomic run, so a lot closed any way
    // (hammer, stop, auction end) still goes to its highest proxy — a no-op when the
    // hammer already placed them and nothing came in since
    let closed = false;
    try {
        await ensureAuctionStatus(before.auctionUuid);
        const result = await runBidEngine({ mode: "CLOSE", lotUuid, auctionUuid: before.auctionUuid });
        if (result.ok) {
            closed = true;
            if (result.bids.length > 0 || result.proxyOutbid.length > 0) await broadcastLot(lotUuid, { ...before, ...result.state }, result);
        }
    } catch (error) {
        console.error(`[bidding] could not place proxies on lot ${lotUuid} before closing:`, error);
    }
    if (!closed) await redis.hset(key, "status", "CLOSING");

    const state = await redis.hgetall(key);
    const count = Number(state.bidCount) || 0;
    return {
        bidCount: BigInt(count),
        currentBid: count > 0 ? String(state.currentBid) : null,
        currentBidderId: count > 0 && state.leaderId ? BigInt(state.leaderId) : null,
    };
};

/**
 * Brings a lot's live state in line with the database (after it starts, stops,
 * or a failed close) and broadcasts. Proxies wait for the hammer (executeProxiesService).
 */
export const syncLotBidding = async (lotUuid) => {
    const lot = await loadLotSource(lotUuid);
    const auctionUuid = lot.auction.uuid;

    const hasState = (await redis.exists(bidKeys.lot(lotUuid))) === 1;
    if (!hasState && (lot.status !== "ACTIVE" || !BIDDING_AUCTION_STATUSES.includes(lot.auction.status))) {
        emitTo(rooms.auction(auctionUuid), "lot:update", {
            auctionUuid,
            lotUuid,
            itemNumber: lot.itemNumber.toString(),
            status: lot.status,
        });
        return;
    }

    await setAuctionStatusCache(auctionUuid, lot.auction.status);
    const fields = staticFields(lot);
    const created = await hydrateLotState({ lotUuid, auctionUuid, fields: { ...fields, ...savedPosition(lot) } });
    // existing state keeps its bids; only the lot facts are refreshed
    if (created) await restoreProxies(lotUuid, lot.id);
    else await redis.hset(bidKeys.lot(lotUuid), fields);

    const state = await readLotState(lotUuid);
    const result = await runBidEngine({ mode: "RESOLVE", lotUuid, auctionUuid });
    await broadcastLot(lotUuid, result.ok ? { ...state, ...result.state } : state, result.ok ? result : null);
};

/**
 * Call after an auction's status changes (manually or by the scheduler):
 * refreshes the cached status, reopens its live lot (proxies still wait for the hammer on
 * resume), and once the sale is over writes its bids to the database.
 */
export const syncAuctionBidding = async (auctionUuid) => {
    const auction = await prisma.auction.findUnique({
        where: { uuid: auctionUuid },
        select: { status: true, items: { where: { status: "ACTIVE" }, select: { uuid: true } } },
    });
    if (!auction) return;

    await setAuctionStatusCache(auctionUuid, auction.status);

    if (FINISHED_AUCTION_STATUSES.includes(auction.status)) {
        // closed lots that were bid on show their result before the keys go
        const lotUuids = await redis.smembers(bidKeys.auctionLots(auctionUuid));
        for (const lotUuid of lotUuids) {
            await syncLotBidding(lotUuid).catch((error) => console.error(`[bidding] could not close lot ${lotUuid}:`, error));
        }
        emitTo(rooms.auction(auctionUuid), "auction:status", { auctionUuid, status: auction.status });
        await redis.sadd(bidKeys.flushPending, auctionUuid);
        await flushAuctionBids(auctionUuid);
        return;
    }

    // reopened after it was cancelled: its proxies come back on (a no-op otherwise);
    // before the live lot loads, so it picks them up. Never blocks the status change.
    await reactivateProxies(auctionUuid).catch((error) =>
        console.error(`[bidding] could not switch the proxies of auction ${auctionUuid} back on:`, error)
    );

    for (const { uuid } of auction.items) await syncLotBidding(uuid);
    emitTo(rooms.auction(auctionUuid), "auction:status", { auctionUuid, status: auction.status });
};

// =====================================================================
// WRITING TO THE DATABASE
// =====================================================================

/** Final status of each bid once the lot's result is known */
const finalBidStatus = ({ isTop, lotStatus, auctionStatus }) => {
    if (auctionStatus === "CANCELLED") return "CANCELLED";
    if (!isTop) return "OUTBID";
    return lotStatus === "SOLD" ? "WON" : "LOST";
};

const persistLot = async ({ state, rawBids, rawProxies, auctionStatus }) => {
    const itemId = BigInt(state.lotId);
    const bids = rawBids.map((raw) => JSON.parse(raw));
    const count = Number(state.bidCount) || 0;

    await prisma.$transaction(
        async (tx) => {
            const item = await tx.auctionItem.findUnique({
                where: { id: itemId },
                select: { status: true, _count: { select: { bids: true } } },
            });
            if (!item) return;

            // bids are only ever written here, all at once — any rows mean an earlier flush got this far
            if (bids.length > 0 && item._count.bids === 0) {
                const last = bids.length - 1;
                await tx.bid.createMany({
                    data: bids.map((bid, index) => ({
                        uuid: randomUUID(),
                        itemId,
                        bidderId: BigInt(bid.u),
                        amount: String(bid.a),
                        source: BID_SOURCES[bid.s] ?? "PROXY",
                        status: finalBidStatus({ isTop: index === last, lotStatus: item.status, auctionStatus }),
                        ipAddress: bid.ip || null,
                        userAgent: bid.ua || null,
                        placedById: bid.by ? BigInt(bid.by) : null,
                        placedAt: new Date(bid.t),
                        createdAt: new Date(bid.t),
                    })),
                });

                // a sold lot's winner row was written at the hammer, before its bids existed here
                if (item.status === "SOLD") {
                    const winning = await tx.bid.findFirst({ where: { itemId, status: "WON" }, select: { id: true } });
                    if (winning) {
                        await tx.auctionWinner.updateMany({
                            where: { itemId, winningBidId: null },
                            data: { winningBidId: winning.id },
                        });
                    }
                }
            } else if (item._count.bids > 0 && auctionStatus === "CANCELLED") {
                // saved when the lot closed (saveClosedLotBids), before the sale was called off
                await tx.bid.updateMany({ where: { itemId }, data: { status: "CANCELLED" } });
            }

            // proxies are saved when they're set — this only catches any left before that (older Redis state)
            const proxies = Object.entries(rawProxies);
            if (proxies.length > 0) {
                await tx.autoBid.createMany({
                    data: proxies.map(([userId, raw]) => {
                        const { max, at } = JSON.parse(raw);
                        return { itemId, bidderId: BigInt(userId), maxAmount: String(max), isActive: false, createdAt: new Date(at) };
                    }),
                    skipDuplicates: true,
                });
            }

            if (count > 0) {
                await tx.auctionItem.update({
                    where: { id: itemId },
                    data: {
                        currentBid: String(state.currentBid),
                        currentBidderId: state.leaderId ? BigInt(state.leaderId) : null,
                        bidCount: BigInt(count),
                    },
                });
            }
        },
        { maxWait: 10_000, timeout: 60_000 },
    );
};

/**
 * Writes a lot's bids to the database as soon as it closes (hammer / stop), so
 * its history doesn't depend on Redis for the rest of the sale. Its Redis keys
 * stay until the auction ends (flushAuctionBids skips lots already written).
 * Never fails the close — the flush at the end of the sale writes them anyway.
 */
export const saveClosedLotBids = async (lotUuid) => {
    try {
        const [[, state], [, rawBids]] = await redis.pipeline().hgetall(bidKeys.lot(lotUuid)).lrange(bidKeys.bids(lotUuid), 0, -1).exec();
        if (!state || Object.keys(state).length === 0 || rawBids.length === 0) return;

        const lot = await prisma.auctionItem.findUnique({
            where: { uuid: lotUuid },
            select: { status: true, auction: { select: { status: true } } },
        });
        if (!lot || !CLOSED_LOT_STATUSES.includes(lot.status)) return;

        await persistLot({ state, rawBids, rawProxies: {}, auctionStatus: lot.auction.status });
    } catch (error) {
        console.error(`[bidding] could not save the bids of closed lot ${lotUuid} (saved when the sale ends):`, error);
    }
};

/**
 * Writes a finished auction's bids and proxy bids to the database, then drops
 * its Redis keys. Safe to run again after a failure (flushPendingAuctions retries).
 */
export const flushAuctionBids = async (auctionUuid) => {
    const auction = await prisma.auction.findUnique({ where: { uuid: auctionUuid }, select: { status: true } });
    if (!auction || !FINISHED_AUCTION_STATUSES.includes(auction.status)) {
        // reopened (e.g. cancelled → draft) or gone — nothing to flush
        await redis.srem(bidKeys.flushPending, auctionUuid);
        return { lots: 0, bids: 0 };
    }

    const lotUuids = await redis.smembers(bidKeys.auctionLots(auctionUuid));
    let bidTotal = 0;

    for (const lotUuid of lotUuids) {
        const [[, state], [, rawBids], [, rawProxies]] = await redis.pipeline().hgetall(bidKeys.lot(lotUuid)).lrange(bidKeys.bids(lotUuid), 0, -1).hgetall(bidKeys.proxies(lotUuid)).exec();

        if (state && Object.keys(state).length > 0) {
            await persistLot({ state, rawBids, rawProxies, auctionStatus: auction.status });
            bidTotal += rawBids.length;
        }
        await redis.del(...lotKeyList(lotUuid));
        await redis.srem(bidKeys.dirty, lotUuid);
    }

    // the sale is over: its proxies won't bid again (every lot, including any Redis never loaded)
    await prisma.autoBid.updateMany({ where: { item: { auction: { uuid: auctionUuid } }, isActive: true }, data: { isActive: false } });

    await redis.del(...auctionKeyList(auctionUuid));
    await redis.srem(bidKeys.flushPending, auctionUuid);

    if (lotUuids.length > 0) {
        console.info(`[bidding] saved ${bidTotal} bid(s) on ${lotUuids.length} lot(s) of auction ${auctionUuid}`);
    }
    return { lots: lotUuids.length, bids: bidTotal };
};

/** Scheduler: retries flushes that failed (e.g. the database was briefly down). */
export const flushPendingAuctions = async () => {
    const pending = await redis.smembers(bidKeys.flushPending);
    for (const auctionUuid of pending) {
        try {
            await flushAuctionBids(auctionUuid);
        } catch (error) {
            console.error(`[bidding] flush failed for auction ${auctionUuid} (will retry):`, error);
        }
    }
};

const SNAPSHOT_BATCH = 500;

/**
 * Scheduler: copies the current bid / bid count / leader of lots that changed
 * since the last tick into the database — one update per lot, however many bids.
 */
export const syncDirtyLots = async () => {
    const lotUuids = await redis.spop(bidKeys.dirty, SNAPSHOT_BATCH);
    if (!lotUuids?.length) return 0;

    const pipe = redis.pipeline();
    for (const lotUuid of lotUuids) pipe.hmget(bidKeys.lot(lotUuid), "lotId", "currentBid", "leaderId", "bidCount");
    const rows = await pipe.exec();

    const failed = [];
    for (const [index, [error, values]] of rows.entries()) {
        const [lotId, currentBid, leaderId, bidCount] = values ?? [];
        const count = Number(bidCount) || 0;
        if (error || !lotId || count === 0) continue;
        try {
            await prisma.auctionItem.updateMany({
                where: { id: BigInt(lotId) },
                data: {
                    currentBid: String(currentBid),
                    currentBidderId: leaderId ? BigInt(leaderId) : null,
                    bidCount: BigInt(count),
                },
            });
        } catch (updateError) {
            console.error(`[bidding] snapshot failed for lot ${lotUuids[index]}:`, updateError);
            failed.push(lotUuids[index]);
        }
    }
    if (failed.length) await redis.sadd(bidKeys.dirty, ...failed);
    return lotUuids.length;
};
