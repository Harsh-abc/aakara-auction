import { z } from "zod";
import { AUCTION_BANNER_KEYS } from "../mail/templates/auctionMessage.js";

export const broadcastAuctionParamsSchema = z.object({
    auctionUuid: z.uuid({ message: "Invalid auction id" }),
});

// "registered": the bidders registered for the auction; "all": every bidder account on the site
const audience = z.enum(["registered", "all"]).optional().default("registered");

export const broadcastRecipientsQuerySchema = z.object({
    search: z.string().trim().max(100).optional().default(""),
    status: z.enum(["APPROVED", "PENDING", "REJECTED", "NOT_REGISTERED"]).optional(),
    audience,
});

const draftFields = {
    subject: z.string().trim().min(1, "Add a subject").max(200, "Keep the subject under 200 characters"),
    heading: z.string().trim().max(120, "Keep the heading under 120 characters").optional().default(""),
    // rich text (HTML from the editor) — cleaned on the server before it goes out (mail/richText.js)
    message: z.string().min(1, "Write a message").max(200000, "The message is too long"),
    // start the email with "Dear <name>,"
    greeting: z.boolean().optional().default(true),
    // the banner under the logo (mail/templates/auctionMessage.js AUCTION_BANNERS)
    banner: z.enum(AUCTION_BANNER_KEYS, { message: "Pick a banner" }).optional().default("registration"),
    userUuids: z.array(z.uuid({ message: "Invalid user id" })).max(10000, "Send to at most 10000 people at a time").optional().default([]),
    audience,
};

export const previewAuctionMessageSchema = z.object(draftFields);

export const sendAuctionMessageSchema = z
    .object({
        ...draftFields,
        // true: one copy to the super admin sending it, nobody else
        test: z.boolean().optional().default(false),
    })
    .refine((body) => body.test || body.userUuids.length > 0, { message: "Pick at least one bidder", path: ["userUuids"] });
