import redis from "./redis.js";

// =====================================================================
// How many people are watching a sale's live room — people, not tabs.
// A signed-in viewer is their account (every tab and device counts once);
// a guest is their browser (a random id the storefront keeps in localStorage,
// shared by all its tabs). A connection without either counts on its own.
//
//   viewers:{auctionUuid}     ZSET    "{viewer}#{socketId}" → when that tab was last seen (ms)
//   viewers:{auctionUuid}:n   STRING  "{count}|{version}" — the count last announced
//
// Tabs are added on join and removed on leave / disconnect. Every API instance
// re-stamps its own tabs on a heartbeat, so the tabs of an instance that died
// age out instead of counting forever. Counts are announced to the auction room
// only when they change; each carries a version (Redis time) so a client never
// swaps a newer count for an older one that arrived late.
// =====================================================================

const HEARTBEAT_MS = 15_000;
// a tab not re-stamped for three heartbeats belonged to an instance that's gone
const STALE_MS = 3 * HEARTBEAT_MS;
const KEY_TTL_SECONDS = 120;
// joins and leaves arriving together (a sale opening) are counted once
const RECOUNT_DELAY_MS = 1_000;

export const VIEWERS_EVENT = "auction:viewers";

const keys = {
    tabs: (auctionUuid) => `viewers:${auctionUuid}`,
    announced: (auctionUuid) => `viewers:${auctionUuid}:n`,
    // HASH "{viewer}#{socketId}" → the page path that tab is on (the dashboard's "who's watching" sheet)
    pages: (auctionUuid) => `viewers:${auctionUuid}:pages`,
};

/** A storefront path the tab reported, or null — only a plain path, kept short. */
export const readPagePath = (value) =>
    typeof value === "string" && /^\/[\w\-./%~]*$/.test(value) && value.length <= 300 ? value : null;

// KEYS: 1 tabs zset, 2 announced
// ARGV: 1 drop tabs last seen before (ms), 2 key ttl (s)
// → { count, version, changed (1/0) }
const COUNT_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', '(' .. ARGV[1])
local seen, count = {}, 0
for _, tab in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do
    local viewer = string.match(tab, '^(.*)#') or tab
    if not seen[viewer] then
        seen[viewer] = true
        count = count + 1
    end
end

local last = redis.call('GET', KEYS[2])
local lastCount, lastVersion = nil, 0
if last then
    local c, v = string.match(last, '^(%d+)|(%d+)$')
    lastCount, lastVersion = tonumber(c), tonumber(v) or 0
end

if lastCount == count then
    redis.call('EXPIRE', KEYS[2], ARGV[2])
    return { count, lastVersion, 0 }
end

local now = redis.call('TIME')
local version = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
if version <= lastVersion then version = lastVersion + 1 end
redis.call('SET', KEYS[2], count .. '|' .. version, 'EX', ARGV[2])
return { count, version, 1 }
`;

redis.defineCommand("viewerCount", { numberOfKeys: 2, lua: COUNT_LUA });

/**
 * The last announced viewer count of each sale, in one Redis round trip — no recount.
 * A sale nobody has watched for KEY_TTL_SECONDS reads 0.
 */
export const readViewerCounts = async (auctionUuids) => {
    if (auctionUuids.length === 0) return new Map();
    const values = await redis.mget(auctionUuids.map((auctionUuid) => keys.announced(auctionUuid)));
    return new Map(auctionUuids.map((auctionUuid, index) => [auctionUuid, Number(values[index]?.split("|")[0]) || 0]));
};

/**
 * Who has the sale's lot pages open right now, one entry per person (account, guest browser or
 * bare connection): { kind: "user" | "guest" | "socket", id, tabs, lastSeen (ms) }. Stale tabs are skipped.
 */
export const listViewers = async (auctionUuid) => {
    const [raw, pageByTab] = await Promise.all([
        redis.zrangebyscore(keys.tabs(auctionUuid), Date.now() - STALE_MS, "+inf", "WITHSCORES"),
        redis.hgetall(keys.pages(auctionUuid)),
    ]);
    const people = new Map();
    for (let index = 0; index < raw.length; index += 2) {
        const tab = raw[index];
        const seenAt = Number(raw[index + 1]);
        const viewer = tab.includes("#") ? tab.slice(0, tab.lastIndexOf("#")) : tab;
        const [prefix, ...rest] = viewer.split(":");
        const entry = people.get(viewer) ?? {
            kind: prefix === "u" ? "user" : prefix === "g" ? "guest" : "socket",
            id: rest.join(":"),
            tabs: 0,
            lastSeen: 0,
            pages: [],
        };
        entry.tabs += 1;
        entry.lastSeen = Math.max(entry.lastSeen, seenAt);
        const page = pageByTab?.[tab];
        if (page && !entry.pages.includes(page)) entry.pages.push(page);
        people.set(viewer, entry);
    }
    return [...people.values()];
};

const GUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The handshake's guest id, if it's a well-formed one. */
export const readVisitorId = (value) => (typeof value === "string" && GUEST_ID_RE.test(value) ? value.toLowerCase() : null);

// who a connection belongs to: the account, else the browser, else just this connection
const viewerOf = (socket) => {
    const user = socket.data.user;
    if (user) return `u:${user.userId}`;
    if (socket.data.visitor) return `g:${socket.data.visitor}`;
    return `s:${socket.id}`;
};

const tabOf = (socket) => `${viewerOf(socket)}#${socket.id}`;

const watchedBy = (socket) => {
    if (!socket.data.watching) socket.data.watching = new Set();
    return socket.data.watching;
};

/**
 * Starts counting viewers on this instance. `roomOf(auctionUuid)` is the room the counts go to.
 * Returns the hooks the socket handlers call.
 */
export const startViewerTracking = (io, roomOf) => {
    // auctionUuid → { timer, joiners } — a recount waiting to run, and who joined since the last one
    const pending = new Map();

    const recount = async (auctionUuid) => {
        const entry = pending.get(auctionUuid);
        pending.delete(auctionUuid);

        const [count, version, changed] = await redis.viewerCount(
            keys.tabs(auctionUuid),
            keys.announced(auctionUuid),
            Date.now() - STALE_MS,
            KEY_TTL_SECONDS
        );
        const payload = { auctionUuid, count: Number(count), version: Number(version) };

        if (changed) {
            io.to(roomOf(auctionUuid)).emit(VIEWERS_EVENT, payload);
        } else {
            // nothing new for the room, but a tab that just joined hasn't heard the count yet
            for (const socket of entry?.joiners ?? []) if (socket.connected) socket.emit(VIEWERS_EVENT, payload);
        }
    };

    const scheduleRecount = (auctionUuid, joiner) => {
        let entry = pending.get(auctionUuid);
        if (!entry) {
            entry = {
                joiners: new Set(),
                timer: setTimeout(() => {
                    recount(auctionUuid).catch((error) => console.error("[viewers] recount failed:", error));
                }, RECOUNT_DELAY_MS),
            };
            pending.set(auctionUuid, entry);
        }
        if (joiner) entry.joiners.add(joiner);
    };

    const stamp = (pipeline, auctionUuid, socket, now) => {
        pipeline.zadd(keys.tabs(auctionUuid), now, tabOf(socket));
        pipeline.expire(keys.tabs(auctionUuid), KEY_TTL_SECONDS);
        pipeline.expire(keys.pages(auctionUuid), KEY_TTL_SECONDS);
    };

    const savePage = (pipeline, auctionUuid, socket, page) => {
        const path = readPagePath(page);
        if (!path) return;
        pipeline.hset(keys.pages(auctionUuid), tabOf(socket), path);
        pipeline.expire(keys.pages(auctionUuid), KEY_TTL_SECONDS);
    };

    // re-stamp every tab this instance holds, then recount the sales they're watching
    const heartbeat = setInterval(() => {
        const now = Date.now();
        const pipeline = redis.pipeline();
        const auctions = new Set();
        for (const socket of io.of("/").sockets.values()) {
            for (const auctionUuid of socket.data.watching ?? []) {
                stamp(pipeline, auctionUuid, socket, now);
                auctions.add(auctionUuid);
            }
        }
        if (auctions.size === 0) return;
        pipeline
            .exec()
            .then(() => auctions.forEach((auctionUuid) => scheduleRecount(auctionUuid)))
            .catch((error) => console.error("[viewers] heartbeat failed:", error));
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    const forget = async (socket, auctionUuid) => {
        watchedBy(socket).delete(auctionUuid);
        await redis
            .pipeline()
            .zrem(keys.tabs(auctionUuid), tabOf(socket))
            .hdel(keys.pages(auctionUuid), tabOf(socket))
            .exec();
        scheduleRecount(auctionUuid);
    };

    return {
        /** A tab opened the sale's live room; `page` is the path it's on. */
        join: async (socket, auctionUuid, page) => {
            watchedBy(socket).add(auctionUuid);
            const pipeline = redis.pipeline();
            stamp(pipeline, auctionUuid, socket, Date.now());
            savePage(pipeline, auctionUuid, socket, page);
            await pipeline.exec();
            scheduleRecount(auctionUuid, socket);
        },

        /** A tab in the sale moved to another page (e.g. the next lot). */
        page: async (socket, auctionUuid, page) => {
            if (!watchedBy(socket).has(auctionUuid)) return;
            const pipeline = redis.pipeline();
            savePage(pipeline, auctionUuid, socket, page);
            await pipeline.exec();
        },

        /** A tab left the sale's live room. */
        leave: (socket, auctionUuid) => {
            if (!watchedBy(socket).has(auctionUuid)) return Promise.resolve();
            return forget(socket, auctionUuid);
        },

        /** A tab closed — it leaves every room it was watching. */
        disconnect: (socket) => Promise.all([...watchedBy(socket)].map((auctionUuid) => forget(socket, auctionUuid))),
    };
};
