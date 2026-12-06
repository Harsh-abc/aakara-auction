import { apiConnector } from "../apiConnector"
import { adminEndPoints } from "../api"
import type {
    AuctionEmailAudience,
    AuctionEmailAuction,
    AuctionEmailDraft,
    AuctionEmailPreview,
    AuctionEmailRecipientList,
    AuctionEmailSendResult,
} from "@/lib/types/auctionEmail.types"

const { AUCTION_EMAILS_API, AUCTION_EMAIL_RECIPIENTS_API, AUCTION_EMAIL_PREVIEW_API, AUCTION_EMAIL_SEND_API } = adminEndPoints

const authHeader = (token: string | null) => ({ Authorization: `Bearer ${token}` })

/** Every auction, with how many bidders are registered for it */
export async function getAuctionEmailAuctions(token: string | null): Promise<AuctionEmailAuction[]> {
    const response = await apiConnector({ method: "GET", url: AUCTION_EMAILS_API, header: authHeader(token) })
    return response.data.data
}

/** Who can get the email: the bidders registered for one auction, or (all) every bidder account */
export async function getAuctionEmailRecipients(
    token: string | null,
    auctionUuid: string,
    audience: AuctionEmailAudience = "registered"
): Promise<AuctionEmailRecipientList> {
    const response = await apiConnector({
        method: "GET",
        url: AUCTION_EMAIL_RECIPIENTS_API(auctionUuid),
        header: authHeader(token),
        params: { audience },
    })
    return response.data.data
}

/** The email exactly as the first picked person would get it (built by the server) */
export async function previewAuctionEmail(
    token: string | null,
    auctionUuid: string,
    draft: AuctionEmailDraft,
    userUuids: string[],
    audience: AuctionEmailAudience = "registered"
): Promise<AuctionEmailPreview> {
    const response = await apiConnector({
        method: "POST",
        url: AUCTION_EMAIL_PREVIEW_API(auctionUuid),
        // one is enough to pick whose details fill the {{fields}}
        body: { ...draft, userUuids: userUuids.slice(0, 1), audience },
        header: authHeader(token),
    })
    return response.data.data
}

/** Emails the picked people, or (test) one copy to the signed-in super admin */
export async function sendAuctionEmail(
    token: string | null,
    auctionUuid: string,
    draft: AuctionEmailDraft,
    options: { userUuids?: string[]; test?: boolean; audience?: AuctionEmailAudience }
): Promise<AuctionEmailSendResult> {
    const response = await apiConnector({
        method: "POST",
        url: AUCTION_EMAIL_SEND_API(auctionUuid),
        body: { ...draft, userUuids: options.userUuids ?? [], test: options.test ?? false, audience: options.audience ?? "registered" },
        header: authHeader(token),
    })
    return { message: response.data.message, sent: response.data.data.sent, failed: response.data.data.failed }
}
