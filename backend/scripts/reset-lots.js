// Like reset-auction.js, but for chosen lots only: puts them back to SCHEDULED so the
// auctioneer can offer them again. The auction and its other lots are not touched.
// Removed for each chosen lot:
//   - its bids, its winner row (a SOLD lot), its extensions
//   - its current bid / leader / bid count, and its SOLD / UNSOLD / PASSED result
//   - its live-bidding keys in Redis, and its entries in the sale's feed / bid stats
// Proxy (auto) bids are ALWAYS kept: same maximum, same time set (equal maximums: earliest
// still wins), switched back on so they bid again when the lot is offered — the engine
// reloads them from auto_bids. Proxies that were withdrawn stay withdrawn.
// Lot windows (scheduled start / end) stay as they are.
//
//   node scripts/reset-lots.js <lotUuid> [<lotUuid> ...] [--apply]
//   node scripts/reset-lots.js --auction <auctionUuid> --lots 3,5,12 [--apply]
//
// The lots must all be in one auction that is SCHEDULED, PREVIEW, LIVE or PAUSED (for an
// ENDED sale use reset-auction.js). A lot that is live right now (ACTIVE) or WITHDRAWN is
// refused — stop / hammer the live lot first.
//
// Without --apply it only prints what would change. With --apply it first writes a JSON
// backup of every row it deletes or changes (and the lots' Redis state) to scripts/backups/.
import "dotenv/config";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import prisma from "../src/libs/prisma.js";
import redis from "../src/libs/redis.js";
import { bidKeys, lotKeyList } from "../src/libs/biddingStore.js";

const AUCTION_STATUSES = ["SCHEDULED", "PREVIEW", "LIVE", "PAUSED"];
const REFUSED_LOT_STATUSES = ["ACTIVE", "WITHDRAWN"];
const VALUE_OPTIONS = ["auction", "lots"];

const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : undefined;
};
const lotUuids = args.filter((arg, i) => !arg.startsWith("--") && !VALUE_OPTIONS.includes(args[i - 1]?.slice(2)));
const apply = args.includes("--apply");

const json = (value) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
const money = (value) => (value === null || value === undefined ? "-" : Number(value).toLocaleString("en-IN"));

const usage = () => {
    console.error(
        "Usage: node scripts/reset-lots.js <lotUuid> [<lotUuid> ...] [--apply]\n" +
            "       node scripts/reset-lots.js --auction <auctionUuid> --lots 3,5,12 [--apply]"
    );
    process.exit(1);
};

const lotNumbers = option("lots")?.split(",").map((n) => n.trim()).filter(Boolean);
if (option("auction") ? !lotNumbers?.length || lotUuids.length : !lotUuids.length) usage();

const LOT_SELECT = {
    id: true, uuid: true, itemNumber: true, title: true, status: true, auctionId: true,
    currentBid: true, currentBidderId: true, bidCount: true,
    auction: { select: { id: true, uuid: true, title: true, status: true, deletedAt: true } },
};

try {
    // 1. Find the lots
    let lots;
    if (option("auction")) {
        lots = await prisma.auctionItem.findMany({
            where: { auction: { uuid: option("auction") }, itemNumber: { in: lotNumbers.map((n) => BigInt(n)) } },
            orderBy: { itemNumber: "asc" },
            select: LOT_SELECT,
        });
        const found = new Set(lots.map((lot) => String(lot.itemNumber)));
        const missing = lotNumbers.filter((n) => !found.has(String(BigInt(n))));
        if (missing.length) throw new Error(`No lot ${missing.join(", ")} in auction ${option("auction")}`);
    } else {
        lots = await prisma.auctionItem.findMany({ where: { uuid: { in: lotUuids } }, orderBy: { itemNumber: "asc" }, select: LOT_SELECT });
        const found = new Set(lots.map((lot) => lot.uuid));
        const missing = lotUuids.filter((uuid) => !found.has(uuid));
        if (missing.length) throw new Error(`No lot ${missing.join(", ")}`);
    }

    const auction = lots[0].auction;
    if (lots.some((lot) => lot.auctionId !== auction.id)) throw new Error("All the lots must be in the same auction");
    if (auction.deletedAt) throw new Error(`Auction "${auction.title}" is deleted`);
    if (!AUCTION_STATUSES.includes(auction.status)) {
        throw new Error(`Auction "${auction.title}" is ${auction.status} — lots can only be reset while it is ${AUCTION_STATUSES.join(" / ")} (use reset-auction.js for a finished sale)`);
    }
    const refused = lots.filter((lot) => REFUSED_LOT_STATUSES.includes(lot.status));
    if (refused.length) {
        throw new Error(refused.map((lot) => `Lot #${lot.itemNumber} is ${lot.status}${lot.status === "ACTIVE" ? " (live now — stop or hammer it first)" : ""}`).join("\n"));
    }

    // 2. What goes
    const itemIds = lots.map((lot) => lot.id);
    const [bids, autoBids, winners, extensions] = await Promise.all([
        prisma.bid.findMany({ where: { itemId: { in: itemIds } } }),
        prisma.autoBid.findMany({ where: { itemId: { in: itemIds } } }),
        prisma.auctionWinner.findMany({ where: { itemId: { in: itemIds } } }),
        prisma.auctionExtension.findMany({ where: { itemId: { in: itemIds } } }),
    ]);

    // while the sale runs, a lot's bids live in Redis (written to the database when it closes / the sale ends)
    const redisState = {};
    for (const lot of lots) {
        const [[, state], [, rawBids], [, proxies]] = await redis
            .pipeline()
            .hgetall(bidKeys.lot(lot.uuid))
            .lrange(bidKeys.bids(lot.uuid), 0, -1)
            .hgetall(bidKeys.proxies(lot.uuid))
            .exec();
        redisState[lot.uuid] = { state, bids: rawBids, proxies };
    }

    const countFor = (rows, lot) => rows.filter((row) => String(row.itemId) === String(lot.id)).length;
    const liveProxies = autoBids.filter((row) => !row.withdrawnAt);

    console.log(`\n${apply ? "RESETTING" : "DRY RUN —"} ${lots.length} lot(s) of "${auction.title}" (${auction.status}), keeping proxies`);
    for (const lot of lots) {
        const redisBids = redisState[lot.uuid].bids.length;
        console.log(
            `  lot #${lot.itemNumber} "${lot.title}": ${lot.status} -> SCHEDULED` +
                ` | current bid ${money(lot.currentBid)}, ${lot.bidCount} bid(s)` +
                ` | delete ${countFor(bids, lot)} bid row(s), ${redisBids} live bid(s) in Redis, ${countFor(winners, lot)} winner, ${countFor(extensions, lot)} extension(s)` +
                ` | proxies: ${countFor(liveProxies, lot)} kept and switched on, ${countFor(autoBids, lot) - countFor(liveProxies, lot)} withdrawn (stay withdrawn)`
        );
    }
    if (winners.length) console.log(`  note: ${winners.length} winner row(s) go — any "you won" email already sent can't be taken back`);
    console.log("  kept: proxy bids, the auction, its other lots, registrations, paddle numbers, lot bidder verifications");

    if (!apply) {
        console.log("\nNothing changed. Run again with --apply to reset.");
    } else {
        // 3. Back up everything that is about to be deleted or changed
        const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "backups");
        await mkdir(dir, { recursive: true });
        const file = path.join(dir, `lots-${auction.uuid}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
        await writeFile(file, json({ auction, lots, bids, autoBids, winners, extensions, redis: redisState }));
        console.log(`\nBackup: ${file}`);

        // 4. Redis: drop the lots' live state and take their bids out of the sale's feed / stats
        const feed = await redis.lrange(bidKeys.auctionFeed(auction.uuid), 0, -1);
        const lotSet = new Set(lots.map((lot) => lot.uuid));
        const pipe = redis.pipeline();
        for (const raw of feed) {
            try {
                if (lotSet.has(JSON.parse(raw).lot)) pipe.lrem(bidKeys.auctionFeed(auction.uuid), 0, raw);
            } catch {
                /* not ours to judge */
            }
        }
        const perUser = new Map();
        let total = 0;
        let proxy = 0;
        for (const lot of lots) {
            for (const raw of redisState[lot.uuid].bids) {
                const bid = JSON.parse(raw);
                total += 1;
                if (bid.s === "P") proxy += 1;
                perUser.set(String(bid.u), (perUser.get(String(bid.u)) ?? 0) + 1);
            }
            pipe.del(...lotKeyList(lot.uuid));
            pipe.srem(bidKeys.auctionLots(auction.uuid), lot.uuid);
            pipe.srem(bidKeys.dirty, lot.uuid);
        }
        if (total) {
            const stats = bidKeys.auctionStats(auction.uuid);
            pipe.hincrby(stats, "total", -total);
            if (proxy) pipe.hincrby(stats, "proxy", -proxy);
            if (total - proxy) pipe.hincrby(stats, "manual", -(total - proxy));
            for (const [userId, count] of perUser) pipe.zincrby(bidKeys.auctionCounts(auction.uuid), -count, userId);
            pipe.zremrangebyscore(bidKeys.auctionCounts(auction.uuid), "-inf", 0);
        }
        await pipe.exec();

        // 5. Database
        const resetLots = (tx) =>
            tx.auctionItem.updateMany({
                where: { id: { in: itemIds }, status: { not: "ACTIVE" } },
                data: { status: "SCHEDULED", currentBid: null, currentBidderId: null, bidCount: 0n },
            });

        await prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT id FROM auctions WHERE id = ${auction.id} FOR UPDATE`;
                // a lot that went live since the dry run is not reset under the auctioneer
                const live = await tx.auctionItem.findFirst({ where: { id: { in: itemIds }, status: "ACTIVE" }, select: { itemNumber: true } });
                if (live) throw new Error(`Lot #${live.itemNumber} went live in the meantime — nothing in the database was changed`);

                await tx.auctionWinner.deleteMany({ where: { itemId: { in: itemIds } } });
                await tx.auctionExtension.deleteMany({ where: { itemId: { in: itemIds } } });
                await tx.bid.deleteMany({ where: { itemId: { in: itemIds } } });
                // proxies are kept. Any only in Redis (normally none — they're saved when set) are
                // written first, since the lot's Redis keys were dropped and it reloads them from auto_bids
                const redisOnly = lots.flatMap((lot) =>
                    Object.entries(redisState[lot.uuid].proxies ?? {}).map(([userId, raw]) => {
                        const { max, at } = JSON.parse(raw);
                        return { itemId: lot.id, bidderId: BigInt(userId), maxAmount: String(max), isActive: true, createdAt: new Date(at) };
                    })
                );
                if (redisOnly.length) await tx.autoBid.createMany({ data: redisOnly, skipDuplicates: true });
                // switched back on; createdAt (who set it first) is left as it was
                await tx.autoBid.updateMany({ where: { itemId: { in: itemIds }, withdrawnAt: null }, data: { isActive: true } });
                await resetLots(tx);
            },
            { maxWait: 10_000, timeout: 60_000 }
        );

        // 6. A scheduler tick may have copied an old Redis bid back in between — clear the lots once more
        await prisma.$transaction(resetLots);

        console.log(`Done. ${lots.length} lot(s) are SCHEDULED again — the auctioneer can start them from the live console.`);
        console.log("Open storefront / console tabs show the change after a refresh.");
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
    redis.disconnect();
}
