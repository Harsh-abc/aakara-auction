"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { FileSpreadsheet, Loader2 } from "lucide-react"
import toast from "react-hot-toast"

import { useAppSelector } from "@/hooks/redux"
import { canAccessPage } from "@/lib/constants/dashboardAccess"
import { cn } from "@/lib/utils"
import { downloadLiveUsers, getLiveUsers, type LiveUsers } from "@/services/operations/liveStream.api"

// once a minute: the count is read from Redis (no recount), but there's no need to hammer it —
// the console itself gets bids over the socket, this badge is only a glance
const POLL_MS = 60_000

const CONSOLE_URL = "/dashboard/bidding-console"

// navbar: while a sale is running — red LIVE (or amber PAUSED) with the lot on the block,
// and green with how many people are on its lot pages. Hidden when nothing is live.
export function LiveUsersBadge() {
    const token = useAppSelector((state) => state.auth.accessToken)
    const role = useAppSelector((state) => state.auth.role)
    const [auctions, setAuctions] = useState<LiveUsers["auctions"]>([])
    const [exporting, setExporting] = useState(false)
    // the sheet carries names and contacts — only roles that see bidder names (not auctioneer / operations)
    const canExport = role === "SUPER_ADMIN" || role === "ADMIN"

    useEffect(() => {
        if (!token) return
        let cancelled = false
        const load = () => {
            // a background tab doesn't need the count; it refreshes when the tab is shown again
            if (document.hidden) return
            getLiveUsers(token)
                .then((data) => !cancelled && setAuctions(data.auctions))
                .catch(() => {})
        }
        load()
        const timer = setInterval(load, POLL_MS)
        document.addEventListener("visibilitychange", load)
        return () => {
            cancelled = true
            clearInterval(timer)
            document.removeEventListener("visibilitychange", load)
        }
    }, [token])

    if (auctions.length === 0) return null

    const first = auctions[0]
    const live = auctions.some((auction) => auction.status === "LIVE")
    const viewers = auctions.reduce((total, auction) => total + auction.viewers, 0)
    const lotLabel = auctions.length > 1 ? `${auctions.length} sales` : first.liveLot !== null ? `Lot #${first.liveLot}` : first.title
    const title = auctions
        .map(
            (auction) =>
                `${auction.title} — ${auction.status === "LIVE" ? "live" : "paused"}` +
                `${auction.liveLot !== null ? `, Lot #${auction.liveLot}` : ""} · ${auction.viewers} online`
        )
        .join("\n")

    const content = (
        <>
            <span
                className={cn(
                    "flex items-center gap-1.5 rounded-l-md border px-2.5",
                    live ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-700"
                )}
            >
                <span className="relative flex size-2">
                    {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" />}
                    <span className={cn("relative inline-flex size-2 rounded-full", live ? "bg-red-600" : "bg-amber-500")} />
                </span>
                <span className="font-semibold tracking-wide">{live ? "LIVE" : "PAUSED"}</span>
                <span className="hidden max-w-40 truncate opacity-80 md:inline">· {lotLabel}</span>
            </span>
            <span className="flex items-center gap-1.5 rounded-r-md border border-l-0 border-emerald-200 bg-emerald-50 px-2.5 text-emerald-700">
                <span className="size-2 rounded-full bg-emerald-500" />
                <span className="font-semibold tabular-nums">{viewers}</span>
                <span className="hidden sm:inline">online</span>
            </span>
        </>
    )

    const className = "flex h-8 items-stretch text-[13px]"
    const badge = canAccessPage(CONSOLE_URL, role) ? (
        <Link href={CONSOLE_URL} title={title} className={cn(className, "transition-opacity hover:opacity-85")}>
            {content}
        </Link>
    ) : (
        <span title={title} className={className}>
            {content}
        </span>
    )

    if (!canExport) return badge

    const download = async () => {
        setExporting(true)
        try {
            await downloadLiveUsers(token)
        } catch {
            toast.error("Couldn't download the list of who's watching")
        } finally {
            setExporting(false)
        }
    }

    return (
        <div className="flex items-center gap-1.5">
            {badge}
            <button
                type="button"
                onClick={download}
                disabled={exporting}
                title="Download who's watching (Excel)"
                aria-label="Download who's watching as an Excel sheet"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-emerald-200 bg-white text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-60"
            >
                {exporting ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
            </button>
        </div>
    )
}
