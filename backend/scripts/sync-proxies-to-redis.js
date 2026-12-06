// Puts an auction's proxy (maximum) bids from auto_bids back into Redis, where the
// storefront ("your maximum bid") and the bidding engine read them.
//
// Why: a lot's proxies are copied from auto_bids into Redis only when the lot's live
// state is first created there. A proxy switched on in the database after that
// (e.g. by SQL, after the auction was cancelled and reopened) is never copied, so the
// bidder can't see it and it won't bid when the lot opens.
//
//   node scripts/sync-proxies-to-redis.js <auctionUuid> [--apply]
//
// Without --apply it only reports, lot by lot, what Redis is missing or holds differently.
// With --apply it adds the missing proxies (HSETNX: never overwrites a proxy already in
// Redis, never deletes one). Lots not loaded in Redis yet are left alone — they copy
// every active proxy from auto_bids when they load. Only lots that haven't opened.
import "dotenv/config";

import prisma from "../src/libs/prisma.js";
import redis from "../src/libs/redis.js";
import { bidKeys } from "../src/libs/biddingStore.js";

const UNOPENED_LOT_STATUSES = ["DRAFT", "SCHEDULED"];

const args = process.argv.slice(2);
const auctionUuid = args.find((arg) => !arg.startsWith("--"));
const apply = args.includes("--apply");

if (!auctionUuid) {
    console.error("Usage: node scripts/sync-proxies-to-redis.js <auctionUuid> [--apply]");
    process.exit(1);
}

try {
    const auction = await prisma.auction.findUnique({
        where: { uuid: auctionUuid },
        select: {
            title: true,
            status: true,
            deletedAt: true,
            items: {
                orderBy: { itemNumber: "asc" },
                select: {
                    uuid: true,
                    itemNumber: true,
                    status: true,
                    autoBids: {
                        where: { isActive: true, withdrawnAt: null },
                        select: { bidderId: true, maxAmount: true, createdAt: true, bidder: { select: { username: true } } },
                    },
                },
            },
        },
    });
    if (!auction || auction.deletedAt) throw new Error(`No auction ${auctionUuid}`);

    console.log(`\n${apply ? "SYNCING" : "DRY RUN —"} "${auction.title}" (${auction.status})`);
    let missingTotal = 0;
    let differentTotal = 0;

    for (const lot of auction.items) {
        if (lot.autoBids.length === 0) continue;
        const label = `lot #${lot.itemNumber}`;

        if (!UNOPENED_LOT_STATUSES.includes(lot.status)) {
            console.log(`  ${label}: ${lot.status} — skipped (already opened or closed)`);
            continue;
        }
        if (!(await redis.exists(bidKeys.lot(lot.uuid)))) {
            console.log(`  ${label}: not loaded in Redis — its ${lot.autoBids.length} proxy bid(s) load from the database when it does`);
            continue;
        }

        const inRedis = await redis.hgetall(bidKeys.proxies(lot.uuid));
        const missing = [];
        for (const row of lot.autoBids) {
            const raw = inRedis[row.bidderId.toString()];
            const who = `${row.bidder.username} (user ${row.bidderId}) max ${row.maxAmount}`;
            if (!raw) {
                missing.push(row);
                console.log(`  ${label}: MISSING   ${who}`);
            } else if (Number(JSON.parse(raw).max) !== Number(row.maxAmount)) {
                differentTotal++;
                console.log(`  ${label}: DIFFERENT ${who} — Redis has max ${JSON.parse(raw).max} (left as it is, check by hand)`);
            }
        }
        if (missing.length === 0) {
            console.log(`  ${label}: ok (${lot.autoBids.length} proxy bid(s) in Redis)`);
            continue;
        }
        missingTotal += missing.length;

        if (apply) {
            const pipe = redis.pipeline();
            for (const row of missing) {
                // original time: equal maximums keep their order (earliest wins)
                pipe.hsetnx(bidKeys.proxies(lot.uuid), row.bidderId.toString(), JSON.stringify({ max: Number(row.maxAmount), at: row.createdAt.getTime() }));
            }
            await pipe.exec();
        }
    }

    console.log(
        `\n${missingTotal} proxy bid(s) missing from Redis${apply ? " — added" : ""}` +
            (differentTotal ? `, ${differentTotal} different (not changed)` : "") +
            (apply || missingTotal === 0 ? "." : ". Run again with --apply to add them.")
    );
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
    redis.disconnect();
}
