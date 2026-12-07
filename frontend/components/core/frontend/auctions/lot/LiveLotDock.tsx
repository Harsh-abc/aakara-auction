"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { ArrowUpRight } from "lucide-react"

import { useAppSelector } from "@/hooks/redux"
import { getSocket, setSocketToken } from "@/lib/socket"
import type { LotLiveNotice as LotLive } from "@/lib/types/bidding.types"
import { getFeaturedAuction, getPublicLot, getPublicLots } from "@/services/operations/publicAuction.api"

import { isLive } from "../auctionDisplay"
import { lotHref } from "../detail/lotDisplay"

type LiveLot = { auctionUuid: string; lotUuid: string; itemNumber: string }

// the lot on the block right now, if any — the sale may read LIVE between lots, so a lot has to be ACTIVE
async function findLiveLot(): Promise<LiveLot | null> {
    const auction = await getFeaturedAuction()
    if (!auction || !isLive(auction)) return null
    const { lots: firstPage } = await getPublicLots({ auctionUuid: auction.uuid, page: 1, limit: 1 })
    if (!firstPage.length) return null
    // the lot page carries the whole order of sale
    const { lots } = await getPublicLot(auction.uuid, firstPage[0].uuid)
    const lot = lots.find((l) => l.status === "ACTIVE")
    return lot ? { auctionUuid: auction.uuid, lotUuid: lot.uuid, itemNumber: lot.itemNumber } : null
}

// the sale's live room already shows the lot on the block — no need for the way in there
const inLiveRoom = (pathname: string, auctionUuid: string) =>
    pathname.startsWith(`/auctions/${auctionUuid}/lots/`) && !pathname.endsWith("/details")

// log in / sign up and the rest of the account flow — keep those pages free of the dock
const NO_DOCK_PATHS = ["/registration", "/authenticator", "/forgot-password", "/reset-password", "/live-auction"]
const onNoDockPage = (pathname: string) =>
    NO_DOCK_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))

// re-checked on this beat, so the dock goes away once the lot is hammered down
const RECHECK_MS = 30_000

/**
 * "● Live · Lot 06 ↗" — a small dock pinned to the bottom-right of every storefront page while a lot is
 * on the block, linking straight to it in the live room.
 * Mounted once in the storefront layout.
 */
export function LiveLotDock() {
    const token = useAppSelector((state) => state.auth.accessToken)
    const pathname = usePathname()
    const [live, setLive] = useState<LiveLot | null>(null)

    const check = useCallback(() => {
        findLiveLot()
            .then(setLive)
            // can't tell — leave whatever is showing
            .catch(() => {})
    }, [])

    useEffect(() => {
        check()
        const timer = window.setInterval(check, RECHECK_MS)
        const onVisible = () => document.visibilityState === "visible" && check()
        document.addEventListener("visibilitychange", onVisible)
        return () => {
            window.clearInterval(timer)
            document.removeEventListener("visibilitychange", onVisible)
        }
    }, [check])

    // a lot went on the block — show it at once rather than waiting for the next check
    useEffect(() => {
        setSocketToken(token ?? null)
        const socket = getSocket()
        const onLive = (next: LotLive) => setLive({ auctionUuid: next.auctionUuid, lotUuid: next.lotUuid, itemNumber: next.itemNumber })
        socket.on("lot:live", onLive)
        return () => {
            socket.off("lot:live", onLive)
        }
    }, [token])

    if (!live || onNoDockPage(pathname) || inLiveRoom(pathname, live.auctionUuid)) return null

    return (
        <Link
            href={lotHref(live.auctionUuid, { uuid: live.lotUuid })}
            aria-label={`Lot ${live.itemNumber} is live — go to the live auction`}
            className="group fixed right-4 bottom-4 z-40 inline-flex h-9.25 items-center gap-2 border border-black bg-black px-3.25 text-[11px] leading-[13.2px] tracking-[0.16em] text-white uppercase shadow-lg shadow-black/20 transition-colors duration-200 outline-none hover:border-[#673364] hover:bg-[#673364] focus-visible:border-[#673364] focus-visible:bg-[#673364] sm:right-6 sm:bottom-6"
        >
            <span className="relative flex size-1.5 shrink-0" aria-hidden>
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#22c55e] opacity-75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-[#22c55e]" />
            </span>
            Live
            <span className="text-white/60 transition-colors group-hover:text-white/80 group-focus-visible:text-white/80">
                · Lot {live.itemNumber.padStart(2, "0")}
            </span>
            <ArrowUpRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
        </Link>
    )
}
