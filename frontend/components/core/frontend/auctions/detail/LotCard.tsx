import Link from "next/link";
import { Check, ImageOff } from "lucide-react";

import { cn } from "@/lib/utils";
import type { PublicLot } from "@/lib/types/publicAuction.types";

import { BUTTON, BUTTON_SOLID, EYEBROW } from "../../storefront";
import { LotBadge } from "./LotBadge";
import { SpecialLotIcon } from "./SpecialLotIcon";
// View used to open the live room (lotHref) — now it opens the lot details page; switch back if needed
// import { lotBidLine, lotDetails, lotEstimate, lotHeading, lotHref, lotNumber } from "./lotDisplay";
import { lotBidLine, lotDetails, lotDetailsHref, lotDimensions, lotEstimate, lotHeading, lotNumber, lotSoldPrice } from "./lotDisplay";
import type { GalleryControls } from "./useGallery";

// Figma "All lots" card: 16px inset, 251px image well, 44px actions
const VIEW_BUTTON = cn(BUTTON, BUTTON_SOLID, "w-19.5 shrink-0");

function LotImage({ lot, className }: { lot: PublicLot; className?: string }) {
    return (
        <div className={cn("flex items-center justify-center overflow-hidden bg-white", className)}>
            {lot.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lot.image} alt={lotHeading(lot)} className="h-full w-full object-contain" loading="lazy" />
            ) : (
                <ImageOff className="size-6 text-[#cecece]" />
            )}
        </div>
    );
}

function LotNumberLine({ lot, upNext }: { lot: PublicLot; upNext?: boolean }) {
    return (
        // as tall as the status tag, so cards without one line up with those that have it
        <div className="flex min-h-5 items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] leading-3.75 font-semibold tracking-[0.12em] text-[#0d0d0d] uppercase">
                {lotNumber(lot)}
                <SpecialLotIcon lot={lot} />
            </span>
            <LotBadge lot={lot} upNext={upNext} />
        </div>
    );
}

function LotText({ lot }: { lot: PublicLot }) {
    const details = lotDetails(lot);
    const dimensions = lotDimensions(lot);
    const estimate = lotEstimate(lot);
    // Hide the "Starting bid · 0 bids" placeholder; keep current bid / sold / withdrawn / unsold lines
    const bidLine = lotBidLine(lot);
    const showBidLine = !bidLine.startsWith("Starting bid");

    return (
        <>
            <h3 className="text-[14px] leading-5 font-medium text-[#0d0d0d]">{lotHeading(lot)}</h3>
            {details && <p className={cn(EYEBROW, "mt-1")}>{details}</p>}
            {/* the extra measurement is on its own row(s) below the size */}
            {dimensions && <p className={cn(EYEBROW, "whitespace-pre-line", !details && "mt-1")}>{dimensions}</p>}
            <div className="mt-4 flex flex-col gap-1 border-t border-[#cecece] pt-3.25">
                {estimate && <p className="text-[14px] leading-5 font-medium text-[#0d0d0d]">Estimate · {estimate}</p>}
                {showBidLine && <p className="text-[14px] leading-5 font-medium text-[#0d0d0d]">{bidLine}</p>}
                {lotSoldPrice(lot) && <p className="text-[11px] leading-4 text-[#717171] italic">*Hammer Price excluding buyer&apos;s premium.</p>}
            </div>
        </>
    );
}

// "+ Add to my auction gallery" / "✓ In my auction gallery"
function GalleryButton({ lot, gallery, className }: { lot: PublicLot; gallery: GalleryControls; className?: string }) {
    const saved = gallery.isSaved(lot.uuid);
    const pending = gallery.isPending(lot.uuid);

    return (
        <button
            type="button"
            onClick={() => gallery.toggle(lot.uuid)}
            disabled={pending}
            aria-pressed={saved}
            title={saved ? "Remove from my auction gallery" : "Add to my auction gallery"}
            className={cn(
                "inline-flex h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 border px-3.25 text-[11px] leading-[16.5px] tracking-[0.12em] text-[#0d0d0d] uppercase transition-colors duration-200 not-disabled:hover:border-[#d0a55d] not-disabled:hover:bg-[#fdedd6] disabled:cursor-wait disabled:opacity-60",
                saved ? "border-[#d0a55d] bg-[#fdedd6]" : "border-[#333] bg-white",
                className,
            )}
        >
            {saved ? <Check className="size-3 shrink-0" /> : <span aria-hidden>+</span>}
            <span className="truncate">{saved ? "In my auction gallery" : "Add to my auction gallery"}</span>
        </button>
    );
}

/** gallery: when passed, the lot gets the "Add to my auction gallery" button next to View */
/** upNext: the next lot to open, tagged "Upcoming" */
type LotProps = { lot: PublicLot; auctionUuid: string; gallery?: GalleryControls; upNext?: boolean };

export function LotCard({ lot, auctionUuid, gallery, upNext }: LotProps) {
    return (
        <article className="flex flex-col border border-[#cecece] bg-white p-4">
            <LotImage lot={lot} className="h-62.75" />
            <div className="mt-4">
                <LotNumberLine lot={lot} upNext={upNext} />
            </div>
            <div className="mt-4 flex-1">
                <LotText lot={lot} />
            </div>
            <div className="mt-4 flex gap-2">
                {gallery && <GalleryButton lot={lot} gallery={gallery} className="flex-1" />}
                {/* <Link href={lotHref(auctionUuid, lot)} className={cn(VIEW_BUTTON, !gallery && "w-full")}> */}
                <Link href={lotDetailsHref(auctionUuid, lot)} className={cn(VIEW_BUTTON, !gallery && "w-full")}>
                    View
                </Link>
            </div>
        </article>
    );
}

export function LotRow({ lot, auctionUuid, gallery, upNext }: LotProps) {
    return (
        <article className="grid grid-cols-[96px_minmax(0,1fr)] gap-4 border-b border-[#cecece] py-6 sm:grid-cols-[160px_minmax(0,1fr)_280px] sm:items-center sm:gap-6">
            <LotImage lot={lot} className="h-30 sm:h-40" />
            <div className="min-w-0">
                <div className="mb-4">
                    <LotNumberLine lot={lot} upNext={upNext} />
                </div>
                <LotText lot={lot} />
            </div>
            {/* stacked: gallery button on top, View pinned to the bottom of the row */}
            <div className="col-span-2 flex flex-col justify-center gap-2 sm:col-span-1 sm:self-stretch">
                {gallery && <GalleryButton lot={lot} gallery={gallery} className="w-full" />}
                {/* <Link href={lotHref(auctionUuid, lot)} className={cn(VIEW_BUTTON, !gallery && "flex-1")}> */}
                <Link href={lotDetailsHref(auctionUuid, lot)} className={cn(VIEW_BUTTON, "w-full")}>
                    View
                </Link>
            </div>
        </article>
    );
}
