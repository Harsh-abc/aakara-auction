"use client"

import Link from "next/link"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

import { BUTTON, BUTTON_OUTLINE, BUTTON_SOLID, EYEBROW } from "../../storefront"

/**
 * "This auction has concluded" — shown in the live room once every lot has closed.
 * It can't be dismissed: the room has nothing left to show, so the bidder leaves for the
 * home page or the sale's lots.
 */
export function AuctionCompleteDialog({ auctionTitle, lotsHref }: { auctionTitle: string; lotsHref: string }) {
    return (
        // controlled and never closed from inside: Escape, outside clicks and the close button are all ignored
        <Dialog open disablePointerDismissal onOpenChange={() => {}}>
            <DialogContent showCloseButton={false} className="gap-0 rounded-none bg-white p-0 sm:max-w-md">
                <div className="border-b border-[#cecece] px-6 pt-8 pb-6 text-center">
                    <p className={EYEBROW}>{auctionTitle}</p>
                    <DialogTitle className="mt-2 text-[24px] leading-8 font-medium tracking-tight text-[#0d0d0d]">
                        The auction has concluded
                    </DialogTitle>
                    <DialogDescription className="mt-1 text-[14px] leading-5 text-[#717171]">
                        Every lot in this sale has now closed. Thank you for taking part.
                    </DialogDescription>
                </div>

                <div className="px-6 py-5 text-center">
                    <p className="text-[14px] leading-5 text-[#717171]">
                        Browse the results for every lot, or head back to the home page to find upcoming sales.
                    </p>

                    <div className="mt-6 grid gap-3 sm:grid-cols-2">
                        <Link href="/" className={cn(BUTTON, BUTTON_OUTLINE)}>
                            Home
                        </Link>
                        <Link href={lotsHref} className={cn(BUTTON, BUTTON_SOLID)}>
                            View all lots
                        </Link>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    )
}
