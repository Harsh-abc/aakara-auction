import { readFileSync } from "fs";
import {
    AUCTION_EMAIL,
    REGISTRATION_INLINE_IMAGES,
    connectivityNoticeRow,
    connectivityNoticeText,
    emailLayout,
    escapeHtml,
    link,
    siteBase,
    textFooter,
} from "./registrationReceived.js";

// =====================================================================
// Settings → Auction Emails: a message a super admin writes in the rich
// text editor and sends to the bidders registered for one auction
// (auctionBroadcast.services.js). `messageHtml` must already be cleaned
// and filled in (mail/richText.js emailSafeHtml + fillMergeTags);
// `messageText` is its plain-text version. Every one carries the
// internet connectivity notice.
// =====================================================================

// the banner under the logo — the super admin picks one per send. Each travels inside the
// email (cid:) like the registration banner; keys must match AUCTION_EMAIL_BANNERS in
// frontend/components/core/Dashboard/settings/AuctionEmails.tsx
const inlineImage = (filename) => ({ filename, data: readFileSync(new URL(`../assets/${filename}`, import.meta.url)) });

export const AUCTION_BANNERS = {
    "24-hours": {
        filename: "auction-banner-24-hours.jpg",
        alt: "AKARA — Inaugural Fine Art Auction. 24 hours to go.",
    },
    "2-hours": {
        filename: "auction-banner-2-hours.jpg",
        alt: "AKARA — Inaugural Fine Art Auction. 2 hours to go.",
    },
    registration: { images: REGISTRATION_INLINE_IMAGES },
    none: null,
};
for (const banner of Object.values(AUCTION_BANNERS)) {
    if (banner?.filename) banner.images = [inlineImage(banner.filename)];
}
export const AUCTION_BANNER_KEYS = Object.keys(AUCTION_BANNERS);

// the image files an email with this banner must carry
export const auctionBannerImages = (banner) => AUCTION_BANNERS[banner]?.images ?? [];

// emailLayout's `banner` for this choice
const layoutBanner = (banner) => {
    if (banner === "registration") return true;
    const choice = AUCTION_BANNERS[banner];
    return choice ? { filename: choice.filename, alt: choice.alt } : false;
};

export const auctionPageUrl = (siteUrl, auctionUuid) => {
    const site = siteBase(siteUrl);
    return auctionUuid ? `${site}/auctions/${auctionUuid}` : site;
};

export const auctionMessageTemplate = ({
    userName = "",
    siteUrl = "",
    auctionTitle = "",
    auctionDate = "",
    auctionUuid = "",
    paddleNumber = "",
    heading = "",
    greeting = true,
    banner = "registration",
    messageHtml = "",
    messageText = "",
}) => {
    const site = siteBase(siteUrl);
    const hello = userName ? `Dear ${escapeHtml(userName)},` : "Dear Collector,";
    const preheader = escapeHtml(messageText.replace(/\s+/g, " ").trim().slice(0, 140) || `A message about ${auctionTitle}`);

    const content = `
                        <!-- Body -->
                        <tr>
                            <td style="padding: 32px 48px 0 48px; font-size: 14px; line-height: 22px; color:#555555;">
                                ${greeting ? `<p style="margin:0 0 16px 0; font-size: 14px; line-height: 22px; color:#1a1a1a;">${hello}</p>` : ""}
                                ${messageHtml}
                            </td>
                        </tr>

                        ${connectivityNoticeRow()}

                        <!-- Button -->
                        <tr>
                            <td align="center" style="padding: 32px 40px 8px 40px;">
                                <a href="${escapeHtml(site)}" style="display:inline-block; background-color:#1a1a1a; color:#ffffff; padding: 14px 32px; font-size: 12px; letter-spacing: 2px; text-transform: uppercase; text-decoration:none;">
                                    View the auction
                                </a>
                            </td>
                        </tr>

                        <tr>
                            <td style="padding: 24px 48px 32px 48px;">
                                <p style="margin:0; font-size: 14px; line-height: 22px; color:#555555;">
                                    If you have any questions or require assistance, please contact us at
                                    ${link(`mailto:${AUCTION_EMAIL}`, AUCTION_EMAIL)}.
                                </p>
                            </td>
                        </tr>`;

    return emailLayout({
        site,
        heading: heading || auctionTitle || "A Message from AKARA",
        preheader,
        eyebrow: auctionTitle ? escapeHtml(auctionTitle) : undefined,
        content,
        banner: layoutBanner(banner),
        // the message itself ends with its own sign-off
        signOff: false,
    });
};

// plain-text part, for clients that don't show HTML (and better deliverability)
export const auctionMessageText = ({
    userName = "",
    siteUrl = "",
    auctionTitle = "",
    auctionDate = "",
    auctionUuid = "",
    paddleNumber = "",
    greeting = true,
    messageText = "",
}) => {
    const site = siteBase(siteUrl);
    return [
        ...(greeting ? [userName ? `Dear ${userName},` : "Dear Collector,", ""] : []),
        messageText,
        "",
        `View the auction: ${site}`,
        "",
        ...connectivityNoticeText(),
        "",
        `If you have any questions or require assistance, please contact us at ${AUCTION_EMAIL}`,
        "",
        ...textFooter(site, true, false),
    ].join("\n");
};
