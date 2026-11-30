"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ImageOff, Megaphone } from "lucide-react";

import { NetworkBanner } from "@/components/common/NetworkBanner";
import { Skeleton } from "@/components/ui/skeleton";
import { useLotCallout } from "@/hooks/useLotCallout";
import { cn } from "@/lib/utils";

import { BODY, Breadcrumb, BUTTON, BUTTON_INLINE, BUTTON_OUTLINE, BUTTON_SOLID, EYEBROW, PAGE_MAIN } from "../storefront";
import { auctionHref, isFinished, isLive, STOREFRONT_STATUS_LABELS } from "./auctionDisplay";
import { saleCountdown } from "./detail/AuctionDetail";
import { lotHeading, lotHref } from "./detail/lotDisplay";
import { LiveAccessComingSoon } from "./LiveAccessComingSoon";
import { BidDialog } from "./lot/BidDialog";
import { BidLadder } from "./lot/BidLadder";
import { AuctionCompleteDialog } from "./lot/AuctionCompleteDialog";
import { announceLotClosed } from "./lot/LotClosedNotice";
import { LivePlayer } from "./lot/LivePlayer";
import { LotPageMessage } from "./lot/LotPageChrome";
import { LotSummary } from "./lot/LotSummary";
import { LotStatusTag, Tag } from "./lot/LotTag";
import { OrderOfSale } from "./lot/OrderOfSale";
import { TopLots } from "./lot/TopLots";
import { lotRange, lotTag, roomLot } from "./lot/lotPageDisplay";
import { useBidAction } from "./lot/useBidAction";
import { useLotPage } from "./lot/useLotPage";

// Figma "Live Auction": 300px live video over the order of sale | lot image + 320px summary, bid ladder under them
const ROOM_GRID = "mt-6 grid grid-cols-1 gap-10 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8";
const LOT_GRID = "grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_320px] md:gap-9";

// white boxed label over the live video: "LOT 06"
const OVERLAY_TAG = "inline-flex h-5 items-center border border-[#cecece] bg-white px-2 text-[10px] leading-3 tracking-[0.12em] text-[#0d0d0d] uppercase";

// the live auction room, focused on one lot
export function LotDetailPage({ auctionUuid, lotUuid }: { auctionUuid: string; lotUuid: string }) {
    // the room moves on fast after the hammer — tell everyone the lot has closed
    const state = useLotPage(auctionUuid, lotUuid, {
        onLotClosed: ({ lot, auctionTitle, hasNext }) =>
            announceLotClosed({ lotUuid: lot.uuid, itemNumber: lot.itemNumber, title: lot.title, artistName: lot.artistName, auctionTitle, hasNext }),
    });
    const callout = useLotCallout(auctionUuid);
    const { onBid, target, setTarget, savedCount, onSaved } = useBidAction();
    const router = useRouter();

    // the room isn't a lot browser: it stays on the lot on the block (else the next up),
    // and moves on with the sale when the next lot opens
    const followUuid = state.status === "ready" ? roomLot(state.data.lots)?.uuid : undefined;
    useEffect(() => {
        if (followUuid && followUuid !== lotUuid) router.replace(lotHref(auctionUuid, { uuid: followUuid }));
    }, [followUuid, lotUuid, auctionUuid, router]);

    if (state.status === "loading" || (followUuid && followUuid !== lotUuid)) {
        return (
            <main className={PAGE_MAIN}>
                <section>
                    <div className="page-container">
                        <Breadcrumb crumbs={[]} />
                        <Skeleton className="mt-6 h-8 w-full max-w-sm rounded-none" />
                        <Skeleton className="mt-1.75 h-3.5 w-full max-w-xs rounded-none" />
                        <div className={ROOM_GRID}>
                            <Skeleton className="hidden h-150 rounded-none lg:block" />
                            <div className={LOT_GRID}>
                                <Skeleton className="aspect-square rounded-none" />
                                <div>
                                    <Skeleton className="h-5 w-24 rounded-none" />
                                    <Skeleton className="mt-4 h-8 w-48 rounded-none" />
                                    <Skeleton className="mt-6 h-36 w-full rounded-none" />
                                    <Skeleton className="mt-5 h-11 w-full rounded-none" />
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </main>
        );
    }

    // live, and only open to the bidders picked for it (Settings → Live Access)
    if (state.status === "restricted") return <LiveAccessComingSoon />;

    if (state.status !== "ready") {
        return <LotPageMessage auctionUuid={auctionUuid} notFound={state.status === "not-found"} message={state.status === "error" ? state.message : undefined} />;
    }

    const { auction, lot, lots } = state.data;
    const countdown = saleCountdown(auction);
    const saleStatus = (STOREFRONT_STATUS_LABELS[auction.status] ?? auction.status).toLowerCase();
    const subline = lotRange(lots);
    const liveLot = lots.find((item) => item.status === "ACTIVE") ?? null;
    const showCallout = callout !== null && callout.lotUuid === lot.uuid;
    // the sale is over (ended by the auctioneer, or every lot has closed): the room locks behind the "concluded" popup
    const auctionComplete = isFinished(auction) || (lots.length > 0 && roomLot(lots) === null);

    // shown while the video isn't playing: the lot on the block, else the next one up (the room follows it)
    const lotPoster = (
        <div className="absolute inset-0 flex items-center justify-center bg-white">
            {lot.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lot.image} alt={lotHeading(lot)} className="h-full w-full object-contain" />
            ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#ebebeb]">
                    <ImageOff className="size-8 text-[#cecece]" />
                </div>
            )}
        </div>
    );

    return (
        <main className={PAGE_MAIN}>
            {/* the room: sale header, order of sale, the lot on view and its ladder */}
            <section>
                <div className="page-container">
                    {isLive(auction) && <NetworkBanner audience="bidder" className="mb-4" />}
                    <Breadcrumb crumbs={[{ label: "Live auction" }]} />

                    <header className="mt-6 flex flex-col gap-4 border-b border-[#cecece] pb-4 md:flex-row md:items-end md:justify-between">
                        <div>
                            <h1 className="text-[24px] leading-8 font-medium tracking-tight text-[#0d0d0d]">{auction.title}</h1>
                            {subline && <p className={cn(EYEBROW, "mt-2")}>{subline}</p>}
                        </div>
                        <span className={EYEBROW}>{liveLot ? `${lotTag(liveLot)} on the block` : countdown ? "No lot on the block" : "Sale closed"}</span>
                    </header>

                    <div className={ROOM_GRID}>
                        <OrderOfSale
                            lots={lots}
                            saleClosed={!countdown}
                            // mobile: the video on top, the lot and its ladder, then the order of sale
                            className="lg:order-1"
                            mediaClassName="max-lg:order-1"
                            listClassName="max-lg:order-3"
                            media={
                                // the auctioneer's live video (signed-in users only); the lot on the block / up next until it plays.
                                // LOT 06 top left, LIVE top right, mute / full screen bottom right
                                <div className="relative aspect-video overflow-hidden bg-[#ebebeb]">
                                    {isLive(auction) ? <LivePlayer auctionUuid={auction.uuid} fallback={lotPoster} /> : lotPoster}

                                    {/* one row so both tags share the same top edge and height */}
                                    <div className="pointer-events-none absolute inset-x-2 top-2 z-2 flex items-center justify-between gap-1.5">
                                        <span className={OVERLAY_TAG}>{lotTag(lot)}</span>
                                        {lot.status === "ACTIVE" ? (
                                            <Tag tone="live" label="Live" className="h-5 gap-1 px-2 text-[10px] leading-3 tracking-[0.12em]" />
                                        ) : (
                                            <LotStatusTag lot={lot} className="h-5 gap-1 bg-white px-2 text-[10px] leading-3 tracking-[0.12em]" />
                                        )}
                                    </div>
                                </div>
                            }
                        />

                        <div className="order-2 min-w-0">
                            <div className={LOT_GRID}>
                                {/* the lot on view */}
                                {/* mobile: the image sets its own height; desktop: square frame */}
                                <div className="relative overflow-hidden bg-white lg:aspect-square">
                                    {lot.image ? (
                                        <>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={lot.image} alt={lotHeading(lot)} className="block h-auto w-full object-contain lg:hidden" />
                                            <div className="hidden lg:block">{lotPoster}</div>
                                        </>
                                    ) : (
                                        <div className="aspect-square lg:aspect-auto">{lotPoster}</div>
                                    )}
                                </div>
                                <LotSummary auctionUuid={auction.uuid} lot={lot} onBid={onBid} bidRefreshKey={savedCount} proxyEnabled={auction.proxyBiddingEnabled} />
                            </div>

                            {/* the auctioneer's callout, between the lot and its ladder */}
                            {showCallout && (
                                // keyed so each new callout animates in
                                <div
                                    key={callout.id}
                                    role="status"
                                    aria-live="polite"
                                    className="mt-8 flex items-center gap-3 border border-[#d0a55d] bg-[#fdedd6] px-4 py-3 animate-in fade-in-0 slide-in-from-top-1 duration-300"
                                >
                                    <Megaphone className="size-4 shrink-0 text-[#0d0d0d]" />
                                    <p className="text-[14px] leading-5 text-[#0d0d0d]">
                                        <span className="mr-2 text-[11px] font-semibold tracking-[0.12em] uppercase">Auctioneer</span>
                                        {callout.message}
                                    </p>
                                </div>
                            )}

                            <BidLadder lot={lot} className={showCallout ? "mt-5" : "mt-8"} />
                        </div>
                    </div>
                </div>
            </section>

            <TopLots auctionUuid={auction.uuid} lots={lots} saleStatus={saleStatus} countdown={countdown} onBid={onBid} proxyEnabled={auction.proxyBiddingEnabled} />

            <section>
                <div className="page-container">
                    <div className="flex flex-col gap-4 bg-white px-5 py-5 md:flex-row md:items-center md:justify-between">
                        <p className={BODY}>Ready to bid on one of these lots? Register once, then bid live or leave a proxy bid.</p>
                        <div className="flex shrink-0 gap-2">
                            <button type="button" onClick={() => onBid(lot.status === "ACTIVE" || !auction.proxyBiddingEnabled ? "bid" : "proxy", lot)} className={cn(BUTTON, BUTTON_SOLID, BUTTON_INLINE)}>
                                Place bid
                            </button>
                            <Link href={auctionHref(auction)} className={cn(BUTTON, BUTTON_OUTLINE, BUTTON_INLINE)}>
                                Browse all lots
                            </Link>
                        </div>
                    </div>
                </div>
            </section>

            {/* the lot comes from the live page state, so the dialog sees new bids as they land */}
            <BidDialog
                auctionUuid={auction.uuid}
                lot={target ? (target.lotUuid === lot.uuid ? lot : (lots.find((item) => item.uuid === target.lotUuid) ?? null)) : null}
                kind={target?.kind ?? "bid"}
                onKindChange={(kind) => setTarget((prev) => (prev ? { ...prev, kind } : prev))}
                onClose={() => setTarget(null)}
                onSaved={onSaved}
            />

            {auctionComplete && <AuctionCompleteDialog auctionTitle={auction.title} lotsHref={auctionHref(auction)} />}
        </main>
    );
}
