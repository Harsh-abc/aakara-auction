// shapes returned by /api/admin/auction-emails (backend/src/services/auctionBroadcast.services.js)
import type { AuctionStatus } from "@/lib/types/auction.types"

export type AuctionEmailAuction = {
    uuid: string
    title: string
    status: AuctionStatus
    startTime: string
    endTime: string
    imageUrl: string | null
    /** registered bidders that can be emailed (banned registrations left out) */
    registeredCount: number
    approvedCount: number
}

/** NOT_REGISTERED: a site user (audience "all") who hasn't registered for this auction */
export type RecipientStatus = "APPROVED" | "PENDING" | "REJECTED" | "NOT_REGISTERED"

/** registered: the bidders registered for the auction; all: every bidder account on the site */
export type AuctionEmailAudience = "registered" | "all"

export type AuctionEmailRecipient = {
    uuid: string
    username: string
    email: string
    phone: string | null
    emailVerified: boolean
    name: string | null
    avatarUrl: string | null
    /** null for someone not registered for this auction */
    paddleNumber: string | null
    status: RecipientStatus
    registeredAt: string
}

export type AuctionEmailRecipientList = {
    auction: Pick<AuctionEmailAuction, "uuid" | "title" | "status" | "startTime">
    audience: AuctionEmailAudience
    recipients: AuctionEmailRecipient[]
}

export type AuctionEmailDraft = {
    subject: string
    heading: string
    /** rich text (HTML) from the editor — cleaned on the server before it's sent */
    message: string
    /** start the email with "Dear <name>," */
    greeting: boolean
    /** the banner under the logo — keys of AUCTION_BANNERS in backend/src/mail/templates/auctionMessage.js */
    banner: AuctionEmailBanner
}

export type AuctionEmailBanner = "24-hours" | "2-hours" | "registration" | "none"

export type AuctionEmailPreview = {
    subject: string
    html: string
    text: string
    /** whose details filled the {{fields}} */
    previewFor: { name: string | null; email: string | null; paddleNumber: string | null }
}

export type AuctionEmailSendResult = {
    message: string
    sent: number
    failed: { uuid: string; email: string | null; name: string; reason: string }[]
}
