import type { LotStatus, PublicLot } from "@/lib/types/publicAuction.types"
import { formatLotSize } from "@/utils/dimensions"

// "₹ 4,50,000" for INR (lakh grouping), "$ 45,000" etc. for the rest
export function formatMoney(amount: string | number | null, currency: PublicLot["currency"]) {
    if (amount === null || amount === "") return null
    const value = Number(amount)
    if (!Number.isFinite(value)) return null
    try {
        const parts = new Intl.NumberFormat(currency.code === "INR" ? "en-IN" : "en-US", {
            style: "currency",
            currency: currency.code,
            maximumFractionDigits: 0,
        }).formatToParts(value)
        // non-breaking space after the symbol so it never wraps away from the amount
        return parts
            .map((part, i) => (part.type === "currency" && parts[i + 1]?.type !== "literal" ? `${part.value} ` : part.value))
            .join("")
            .trim()
    } catch {
        // unknown currency code
        return `${currency.symbol ?? currency.code} ${value.toLocaleString("en-IN")}`
    }
}

export const lotNumber = (lot: PublicLot) => `Lot ${lot.itemNumber.padStart(2, "0")}`

// "Artist name · Work title"
export const lotHeading = (lot: PublicLot) => [lot.artistName, lot.title].filter(Boolean).join(" · ")

/**
 * "Krishnaji Howlaji Ara (1914 – 1985)", "Artist (b. 1955)", "Artist (d. 1890)".
 * Left as typed when the name already carries its dates, e.g. "S. H. Raza (1922 - 2016)".
 */
type ArtistDates = {
    artistName: string | null
    artistBirthYear?: string | null
    artistDeathYear?: string | null
}

/** "1914 – 1985", "b. 1955", "d. 1890" — null when there are none, or the name already carries them. */
export function artistLifeDates(lot: ArtistDates) {
    const name = lot.artistName?.trim()
    const born = lot.artistBirthYear?.trim()
    const died = lot.artistDeathYear?.trim()
    if (!name || (!born && !died)) return null
    if (/\(\s*[^)]*\d{3,4}[^)]*\)/.test(name)) return null
    return born && died ? `${born} – ${died}` : born ? `b. ${born}` : `d. ${died}`
}

// "15.5 × 10.5 in (39.5 × 26.5 cm)"
export function lotDimensions(lot: PublicLot) {
    return formatLotSize(lot.dimension)
}

// "Oil on canvas · 1978" — the dimensions go on their own line (lotDimensions)
export function lotDetails(lot: PublicLot) {
    return [lot.medium, lot.yearCreated].filter(Boolean).join(" · ")
}

export function lotEstimate(lot: PublicLot) {
    const low = formatMoney(lot.estimateLow, lot.currency)
    const high = formatMoney(lot.estimateHigh, lot.currency)
    if (low && high) return `${low} – ${high}`
    return low ?? high
}

const bids = (count: number) => `${count} ${count === 1 ? "bid" : "bids"}`

// a sold lot's hammer price, without the buyer's premium (null until it's sold). soldPrice includes the
// premium, so it only tells us the sale is on record — the closing bid is the hammer price
export const lotSoldPrice = (lot: PublicLot) => (lot.status === "SOLD" && lot.soldPrice ? formatMoney(lot.currentBid, lot.currency) : null)

// the bid line under the estimate — a sold price carries a "*" for the premium note
export function lotBidLine(lot: PublicLot) {
    const count = Number(lot.bidCount) || 0
    const current = formatMoney(lot.currentBid, lot.currency)
    const sold = lotSoldPrice(lot)

    if (sold) return `Sold for ${sold}*`
    if (lot.status === "SOLD") return current ? `Sold for ${current}` : "Sold"
    if (lot.status === "WITHDRAWN") return "Withdrawn from sale"
    if ((lot.status === "UNSOLD" || lot.status === "PASSED") && count === 0) return "Unsold"
    if (count > 0 && current) return `Current bid ${current} · ${bids(count)}`
    return `Starting bid ${formatMoney(lot.startingPrice, lot.currency) ?? "—"} · ${bids(0)}`
}

export const LOT_BADGES: Partial<Record<LotStatus, { label: string; live?: boolean }>> = {
    ACTIVE: { label: "Live", live: true },
    SOLD: { label: "Sold" },
    UNSOLD: { label: "Unsold" },
    PASSED: { label: "Passed" },
    WITHDRAWN: { label: "Withdrawn" },
}

export const lotHref = (auctionUuid: string, lot: Pick<PublicLot, "uuid">) => `/auctions/${auctionUuid}/lots/${lot.uuid}`

// the full catalogue page for a lot
export const lotDetailsHref = (auctionUuid: string, lot: Pick<PublicLot, "uuid">) => `${lotHref(auctionUuid, lot)}/details`
