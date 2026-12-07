import prisma from "../libs/prisma.js";
import { DASHBOARD_ROLES } from "../libs/dashboardMfa.js";
import { LIVE_STATUSES } from "../libs/liveAccess.js";
import { LOGO_INLINE_IMAGE } from "../mail/logo.js";
import { emailSafeHtml, fillMergeTags, htmlToText, isEmptyRichText } from "../mail/richText.js";
import sendEmail from "../mail/sendMail.js";
import { AUCTION_EMAIL } from "../mail/templates/registrationReceived.js";
import { auctionBannerImages, auctionMessageTemplate, auctionMessageText, auctionPageUrl } from "../mail/templates/auctionMessage.js";
import { serializeBigInt } from "../utils/serialize.js";
import { searchWhere } from "./lotBidder.services.js";

// =====================================================================
// Settings → Auction Emails (super admin). Pick an auction, pick bidders
// registered for it (AuctionParticipant), write a message and send it —
// one email per bidder, so nobody sees anyone else's address.
// =====================================================================

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// banned registrations never get auction messages
const SENDABLE_PARTICIPANT_STATUSES = ["APPROVED", "PENDING", "REJECTED"];

export const MAX_RECIPIENTS_PER_SEND = 10000;
// emails in flight at once — keeps Mailgun happy and the request reasonably quick
const SEND_CONCURRENCY = 10;

// auction emails always point people at the live website, even when sent from UAT / localhost
// (FRONTEND_URL is the site this server runs for — it's also the CORS origin, so it can't change)
const EMAIL_SITE_URL = process.env.EMAIL_SITE_URL || "https://auction.akaraart.com";

// each email carries only the banner picked for it (the logo is added by sendMail.js)
const mailOptions = (banner, text) => ({ fromName: "AKARA AUCTIONS", replyTo: AUCTION_EMAIL, inline: auctionBannerImages(banner), text });

const PROFILE_SELECT = { select: { firstName: true, lastName: true, displayName: true, avatarUrl: true } };

const personName = (user) =>
    user?.profile?.displayName || [user?.profile?.firstName, user?.profile?.lastName].filter(Boolean).join(" ") || user?.username || "";

const formatDate = (date) =>
    date ? new Date(date).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }) : "";

const formatWeekday = (date) => (date ? new Date(date).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long" }) : "");

// e.g. "7:30 PM IST"
const formatTime = (date) =>
    date
        ? `${new Date(date)
              .toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })
              .toUpperCase()} IST`
        : "";

const findAuction =async (auctionUuid) => {
    const auction = await prisma.auction.findFirst({
        where: { uuid: auctionUuid, deletedAt: null },
        select: { id: true, uuid: true, title: true, status: true, startTime: true },
    });
    if (!auction) throw httpError("Auction not found", 404);
    return auction;
};

// registrations whose bidder can be emailed
const sendableWhere = (auctionId) => ({
    auctionId,
    status: { in: SENDABLE_PARTICIPANT_STATUSES },
    user: { deletedAt: null },
});

// audience "all": every user on the site, registered for the auction or not — bidders who
// signed up, every account an admin created (whatever its role) and everyone registered for
// this auction; other staff, banned / deactivated accounts and anyone banned from this
// auction left out
const UNSENDABLE_USER_STATUSES = ["BANNED", "DEACTIVATED"];
const allUsersWhere = (auctionId) => ({
    deletedAt: null,
    status: { notIn: UNSENDABLE_USER_STATUSES },
    OR: [
        { role: { name: { notIn: DASHBOARD_ROLES } } },
        { createdById: { not: null } },
        { auctionParticipations: { some: { auctionId, status: { in: SENDABLE_PARTICIPANT_STATUSES } } } },
    ],
    auctionParticipations: { none: { auctionId, status: "BANNED" } },
});

// a user's registration for this auction, if any
const participationSelect = (auctionId) => ({
    where: { auctionId },
    take: 1,
    select: { paddleNumber: true, status: true, registeredAt: true },
});

const recipientStatusWhere = (auctionId, status) => {
    if (!status) return {};
    if (status === "NOT_REGISTERED") return { auctionParticipations: { none: { auctionId } } };
    return { auctionParticipations: { some: { auctionId, status } } };
};

// =====================================================================
// READS
// =====================================================================

/** Every auction with how many bidders are registered for it; running sales first, then upcoming, then past. */
export const listBroadcastAuctionsService = async () => {
    const auctions = await prisma.auction.findMany({
        where: { deletedAt: null },
        orderBy: [{ startTime: "desc" }],
        select: {
            id: true,
            uuid: true,
            title: true,
            status: true,
            startTime: true,
            endTime: true,
            coverImageUrl: true,
            thumbnailImageUrl: true,
        },
    });

    const counts = await prisma.auctionParticipant.groupBy({
        by: ["auctionId", "status"],
        where: { status: { in: SENDABLE_PARTICIPANT_STATUSES }, user: { deletedAt: null } },
        _count: { _all: true },
    });
    const byAuction = new Map();
    for (const row of counts) {
        const key = String(row.auctionId);
        const entry = byAuction.get(key) ?? { total: 0, approved: 0 };
        entry.total += row._count._all;
        if (row.status === "APPROVED") entry.approved += row._count._all;
        byAuction.set(key, entry);
    }

    const rank = (status) => (LIVE_STATUSES.includes(status) ? 0 : ["DRAFT", "SCHEDULED", "PREVIEW"].includes(status) ? 1 : 2);
    return serializeBigInt(
        auctions
            .sort((a, b) => rank(a.status) - rank(b.status))
            .map(({ id, coverImageUrl, thumbnailImageUrl, ...auction }) => {
                const count = byAuction.get(String(id)) ?? { total: 0, approved: 0 };
                return {
                    ...auction,
                    imageUrl: thumbnailImageUrl ?? coverImageUrl ?? null,
                    registeredCount: count.total,
                    approvedCount: count.approved,
                };
            })
    );
};

/** Every bidder account (audience "all"), with their registration for this auction if they have one. */
const listAllUserRecipients = async (auction, { search, status }) => {
    const users = await prisma.user.findMany({
        where: {
            AND: [allUsersWhere(auction.id), searchWhere(search), recipientStatusWhere(auction.id, status)],
        },
        orderBy: [{ createdAt: "asc" }],
        select: {
            uuid: true,
            username: true,
            email: true,
            phone: true,
            emailVerified: true,
            createdAt: true,
            profile: PROFILE_SELECT,
            auctionParticipations: participationSelect(auction.id),
        },
    });
    return users.map(({ auctionParticipations, createdAt, profile, ...user }) => {
        const participant = auctionParticipations[0];
        return {
            ...user,
            name: personName({ ...user, profile }) || null,
            avatarUrl: profile?.avatarUrl ?? null,
            paddleNumber: participant?.paddleNumber ?? null,
            status: participant?.status ?? "NOT_REGISTERED",
            registeredAt: participant?.registeredAt ?? createdAt,
        };
    });
};

/**
 * The people who can get an email about one auction, matching `search` / `status`:
 * audience "registered" — the bidders registered for it (banned registrations left out);
 * audience "all" — every bidder account on the site.
 */
export const listBroadcastRecipientsService = async ({ auctionUuid, search, status, audience = "registered" }) => {
    const auction = await findAuction(auctionUuid);
    const auctionInfo = { uuid: auction.uuid, title: auction.title, status: auction.status, startTime: auction.startTime };

    if (audience === "all") {
        return serializeBigInt({ auction: auctionInfo, audience, recipients: await listAllUserRecipients(auction, { search, status }) });
    }
    if (status === "NOT_REGISTERED") return serializeBigInt({ auction: auctionInfo, audience, recipients: [] });

    const rows = await prisma.auctionParticipant.findMany({
        where: {
            ...sendableWhere(auction.id),
            ...(status ? { status } : {}),
            ...(search ? { user: { deletedAt: null, ...searchWhere(search) } } : {}),
        },
        orderBy: [{ registeredAt: "asc" }],
        select: {
            paddleNumber: true,
            status: true,
            registeredAt: true,
            user: { select: { uuid: true, username: true, email: true, phone: true, emailVerified: true, profile: PROFILE_SELECT } },
        },
    });

    return serializeBigInt({
        auction: auctionInfo,
        audience,
        recipients: rows.map(({ user, ...participant }) => ({
            uuid: user.uuid,
            username: user.username,
            email: user.email,
            phone: user.phone,
            emailVerified: user.emailVerified,
            name: personName(user) || null,
            avatarUrl: user.profile?.avatarUrl ?? null,
            paddleNumber: participant.paddleNumber,
            status: participant.status,
            registeredAt: participant.registeredAt,
        })),
    });
};

// =====================================================================
// SEND
// =====================================================================

// runs `task` over `items`, at most `limit` at a time
const runPool = async (items, limit, task) => {
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const item = items[next++];
            await task(item);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
};

const RECIPIENT_USER_SELECT = { uuid: true, email: true, username: true, profile: PROFILE_SELECT };

/**
 * The picked people who can get this auction's email, as { paddleNumber, user } — for audience
 * "all" any bidder account (paddle only if they've registered), else only registered bidders.
 * `limit` caps how many are read (the preview needs one).
 */
const findRecipients = async (auction, uuids, audience, limit) => {
    if (audience === "all") {
        const users = await prisma.user.findMany({
            where: { AND: [allUsersWhere(auction.id), uuids ? { uuid: { in: uuids } } : {}] },
            orderBy: { createdAt: "asc" },
            ...(limit ? { take: limit } : {}),
            select: { ...RECIPIENT_USER_SELECT, auctionParticipations: participationSelect(auction.id) },
        });
        return users.map(({ auctionParticipations, ...user }) => ({ paddleNumber: auctionParticipations[0]?.paddleNumber ?? "", user }));
    }
    return prisma.auctionParticipant.findMany({
        where: { ...sendableWhere(auction.id), ...(uuids ? { user: { deletedAt: null, uuid: { in: uuids } } } : {}) },
        orderBy: { registeredAt: "asc" },
        ...(limit ? { take: limit } : {}),
        select: { paddleNumber: true, user: { select: RECIPIENT_USER_SELECT } },
    });
};

// the editor's HTML, cleaned once per send (mail/richText.js) — per bidder only the merge tags change
const prepareMessage = (message) => {
    if (isEmptyRichText(message)) throw httpError("Write a message");
    return emailSafeHtml(message);
};

// {{tag}} values for one bidder (subject, heading and message all take them)
const mergeValues = (auction, user, paddleNumber) => ({
    name: personName(user) || "Collector",
    firstName: user?.profile?.firstName || personName(user) || "Collector",
    paddle: paddleNumber ? String(paddleNumber) : "",
    auction: auction.title,
    auctionDate: formatDate(auction.startTime),
    auctionDay: formatWeekday(auction.startTime),
    auctionTime: formatTime(auction.startTime),
    auctionLink: auctionPageUrl(EMAIL_SITE_URL, auction.uuid),
});

// subject / heading are plain text — fill the tags without HTML escaping
const fillPlain = (text, values) => htmlToText(fillMergeTags(text, values)).replace(/\s+/g, " ").trim();

const mailFor = ({ auction, subject, heading, greeting, banner, safeHtml, user, paddleNumber }) => {
    const values = mergeValues(auction, user, paddleNumber);
    const messageHtml = fillMergeTags(safeHtml, values);
    const fields = {
        userName: personName(user),
        siteUrl: EMAIL_SITE_URL,
        auctionTitle: auction.title,
        auctionDate: values.auctionDate,
        auctionUuid: auction.uuid,
        paddleNumber: values.paddle,
        heading: fillPlain(heading, values),
        greeting,
        banner,
        messageHtml,
        messageText: htmlToText(messageHtml),
    };
    return { subject: fillPlain(subject, values), html: auctionMessageTemplate(fields), text: auctionMessageText(fields) };
};

// cid: images only exist inside a sent email — inline them so the dashboard preview shows them
const withDataImages = (html, banner) =>
    [LOGO_INLINE_IMAGE, ...auctionBannerImages(banner)].reduce((out, { filename, data }) => {
        const type = filename.endsWith(".png") ? "image/png" : "image/jpeg";
        return out.replaceAll(`cid:${filename}`, `data:${type};base64,${Buffer.from(data).toString("base64")}`);
    }, html);

/**
 * The email exactly as one bidder would get it — the first of `userUuids` registered for the
 * auction, else the first registered bidder, else the super admin previewing it.
 */
export const previewAuctionMessageService = async ({ auctionUuid, subject, heading, message, greeting, banner, userUuids, audience, actorId }) => {
    const auction = await findAuction(auctionUuid);
    const safeHtml = prepareMessage(message);

    const [participant] = await findRecipients(auction, userUuids?.length ? userUuids : null, audience, 1);
    const user =
        participant?.user ??
        (await prisma.user.findUnique({ where: { id: BigInt(actorId) }, select: { email: true, username: true, profile: PROFILE_SELECT } }));

    const mail = mailFor({ auction, subject, heading, greeting, banner, safeHtml, user, paddleNumber: participant?.paddleNumber ?? "" });
    return {
        subject: mail.subject,
        html: withDataImages(mail.html, banner),
        text: mail.text,
        previewFor: { name: personName(user) || null, email: user?.email ?? null, paddleNumber: participant?.paddleNumber || null },
    };
};

/**
 * Sends the message to the picked bidders of the auction (one email each, no CC).
 * `test: true` sends a single copy to the super admin who is writing it instead.
 */
export const sendAuctionMessageService = async ({ auctionUuid, subject, heading, message, greeting, banner, userUuids, audience, test, actorId }) => {
    const auction = await findAuction(auctionUuid);
    const safeHtml = prepareMessage(message);

    if (test) {
        const actor = await prisma.user.findUnique({
            where: { id: BigInt(actorId) },
            select: { email: true, username: true, profile: PROFILE_SELECT },
        });
        if (!actor?.email) throw httpError("Your account has no email address to send the test to");
        const mail = mailFor({ auction, subject, heading, greeting, banner, safeHtml, user: actor, paddleNumber: "" });
        await sendEmail(actor.email, `[TEST] ${mail.subject}`, mail.html, null, mailOptions(banner, mail.text));
        return { auction: { uuid: auction.uuid, title: auction.title }, test: true, sentTo: actor.email, sent: 1, failed: [] };
    }

    const uuids = [...new Set(userUuids ?? [])];
    if (!uuids.length) throw httpError("Pick at least one bidder");
    if (uuids.length > MAX_RECIPIENTS_PER_SEND) throw httpError(`Send to at most ${MAX_RECIPIENTS_PER_SEND} people at a time`);

    const participants = await findRecipients(auction, uuids, audience);
    if (participants.length !== uuids.length) {
        const missing = uuids.length - participants.length;
        const who = audience === "all" ? (missing === 1 ? "person" : "people") : missing === 1 ? "bidder" : "bidders";
        throw httpError(
            audience === "all"
                ? `${missing} of the selected ${who} can't be emailed any more — reload the list and try again`
                : `${missing} of the selected ${who} ${missing === 1 ? "isn't" : "aren't"} registered for this auction (or can't be emailed) — reload the list and try again`
        );
    }

    const sendable = participants.filter((p) => p.user.email);
    const failed = participants
        .filter((p) => !p.user.email)
        .map((p) => ({ uuid: p.user.uuid, email: null, name: personName(p.user), reason: "No email address" }));
    let sent = 0;

    await runPool(sendable, SEND_CONCURRENCY, async ({ paddleNumber, user }) => {
        const mail = mailFor({ auction, subject, heading, greeting, banner, safeHtml, user, paddleNumber });
        try {
            await sendEmail(user.email, mail.subject, mail.html, null, mailOptions(banner, mail.text));
            sent += 1;
        } catch (error) {
            failed.push({ uuid: user.uuid, email: user.email, name: personName(user), reason: error?.message || "Send failed" });
        }
    });

    console.info(`[auction-email] "${subject}" for auction ${auction.uuid} (${audience}): ${sent} sent, ${failed.length} failed`);
    return { auction: { uuid: auction.uuid, title: auction.title }, test: false, audience, sent, failed };
};
