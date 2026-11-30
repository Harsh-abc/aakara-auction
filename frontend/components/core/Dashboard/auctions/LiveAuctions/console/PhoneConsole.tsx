"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { AlertTriangle, Bot, ChevronRight, Hand, ImageOff, Loader2, PauseCircle, Phone, PhoneOff, RefreshCw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NetworkBanner } from "@/components/common/NetworkBanner";
import { useAppSelector } from "@/hooks/redux";
import { useAuctionChannel } from "@/hooks/useAuctionChannel";
import { getErrorMessage } from "@/lib/apiError";
import type { BidderRef, ConsoleLot, ConsolePosition, PhoneBidderOption, PhoneConsole as PhoneConsoleData, PhoneConsoleLot, StaffBidEvent } from "@/lib/types/bidding.types";
import { cn } from "@/lib/utils";
import { assignPhoneBidder, getPhoneConsole, getPhoneConsoleLot, placePhoneBid, releasePhoneBidder } from "@/services/operations/bidding.api";

import { BidLog } from "./AuctionConsole";
import ProxyBook from "./ProxyBook";
import { money, paddleLabel, sourceBadge } from "./consoleDisplay";

/** Bids kept in the log (the server sends the latest 100) */
const LOG_LIMIT = 100;
/** Refetched on this beat as well as on socket events */
const RESYNC_MS = 30_000;

const STATUS_LABELS: Record<string, string> = {
    DRAFT: "Upcoming",
    SCHEDULED: "Upcoming",
    ACTIVE: "Live",
    SOLD: "Sold",
    UNSOLD: "Unsold",
    PASSED: "Passed",
    WITHDRAWN: "Withdrawn",
};

// The operations view of a sale: pick a lot, put one phone bidder on your line for it,
// and bid for them while it's live (with a confirmation). No hammer and no callouts —
// the auctioneer runs the floor from the Bidding Console.
export default function PhoneConsole({ auctionUuid }: { auctionUuid: string }) {
    const token = useAppSelector((state) => state.auth.accessToken);

    const [sale, setSale] = useState<PhoneConsoleData | null>(null);
    const [saleError, setSaleError] = useState<string | null>(null);
    const [lotData, setLotData] = useState<PhoneConsoleLot | null>(null);
    const [lotError, setLotError] = useState<string | null>(null);
    const [reload, setReload] = useState(0);
    const refetch = useCallback(() => setReload((n) => n + 1), []);

    // the lot picked by hand; null = follow whichever lot is live
    const [pickedLot, setPickedLot] = useState<string | null>(null);
    const [picked, setPicked] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<{ amount: string } | null>(null);
    const [busy, setBusy] = useState<"bid" | "assign" | "release" | null>(null);

    const selectedUuid =
        pickedLot ?? sale?.liveLotUuid ?? sale?.lots.find((lot) => lot.canAssign)?.uuid ?? sale?.lots[0]?.uuid ?? null;

    const lotRef = useRef<PhoneConsoleLot | null>(null);
    useEffect(() => {
        lotRef.current = lotData;
    });

    // the sale's lots (and who's on my line for each)
    useEffect(() => {
        let cancelled = false;
        getPhoneConsole(auctionUuid, token)
            .then((next) => {
                if (cancelled) return;
                setSale(next);
                setSaleError(null);
            })
            .catch((err) => {
                if (!cancelled) setSaleError(getErrorMessage(err, "Couldn't load the phone console"));
            });
        return () => {
            cancelled = true;
        };
    }, [auctionUuid, token, reload]);

    // the picked lot
    useEffect(() => {
        if (!selectedUuid) return;
        let cancelled = false;
        getPhoneConsoleLot(selectedUuid, token)
            .then((next) => {
                if (cancelled) return;
                // a bid pushed over the socket may be newer than this read
                setLotData((prev) => (isBehind(next, prev) ? prev : next));
                setLotError(null);
            })
            .catch((err) => {
                if (!cancelled) setLotError(getErrorMessage(err, "Couldn't load the lot"));
            });
        return () => {
            cancelled = true;
        };
    }, [selectedUuid, token, reload]);

    useEffect(() => {
        const timer = window.setInterval(() => {
            if (document.visibilityState === "visible") refetch();
        }, RESYNC_MS);
        return () => window.clearInterval(timer);
    }, [refetch]);

    const connected = useAuctionChannel(
        auctionUuid,
        {
            onStaffBid: (event) => {
                if (lotRef.current?.lot.uuid !== event.lotUuid) return;
                setLotData((prev) => (prev ? applyBids(prev, event) : prev));
            },
            // a lot opening or closing: the live lot (and what can be assigned) changes
            onLotUpdate: (update) => {
                const current = lotRef.current;
                if (update.lotUuid !== current?.lot.uuid || update.status !== current?.lot.status) refetch();
            },
            onAuctionStatus: refetch,
            onReconnect: refetch,
        },
        { staff: true }
    );

    // ---------------- actions ----------------

    const assign = async (bidder: PhoneBidderOption) => {
        if (!lotData) return;
        setBusy("assign");
        try {
            const res = await assignPhoneBidder(lotData.lot.uuid, bidder.uuid!, token);
            toast.success(res.message);
        } catch (err) {
            toast.error(getErrorMessage(err, "Couldn't assign the phone bidder"));
        } finally {
            setBusy(null);
            refetch();
        }
    };

    const release = async () => {
        if (!lotData) return;
        setBusy("release");
        try {
            const res = await releasePhoneBidder(lotData.lot.uuid, token);
            toast.success(res.message);
        } catch (err) {
            toast.error(getErrorMessage(err, "Couldn't free the line"));
        } finally {
            setBusy(null);
            refetch();
        }
    };

    const submitBid = async (amount: string) => {
        if (!lotData) return;
        setBusy("bid");
        try {
            const res = await placePhoneBid(lotData.lot.uuid, Number(amount), token);
            toast.success(res.message);
            setConfirm(null);
            if (!connected) refetch(); // the socket normally brings the bid in
        } catch (err) {
            // e.g. a bid landed while confirming — the dialog stays open on the new figures
            toast.error(getErrorMessage(err, "Couldn't place the phone bid"));
            refetch();
        } finally {
            setBusy(null);
        }
    };

    // ---------------- states ----------------

    if (!sale) {
        return (
            <Frame title={null}>
                {saleError ? <ErrorRow message={saleError} onRetry={refetch} /> : <Skeleton />}
            </Frame>
        );
    }

    const { auction } = sale;
    const paused = auction.status === "PAUSED";
    const shownLot = lotData && lotData.lot.uuid === selectedUuid ? lotData : null;
    const lot = shownLot?.lot ?? null;
    const position = shownLot?.position ?? null;
    const code = lot?.currency.code ?? auction.currency.code;
    const myBidder = shownLot?.myBidder ?? null;

    const options = position?.bidOptions ?? [];
    const selectedAmount = picked && options.includes(picked) ? picked : options[0] ?? null;
    const myBidderLeads = Boolean(myBidder?.uuid && position?.leader?.uuid === myBidder.uuid);
    const bidBlocked = !myBidder
        ? "Assign a phone bidder to this lot first"
        : paused
          ? "Bidding is paused"
          : myBidderLeads
            ? `Paddle #${myBidder.paddle} is already the highest bidder`
            : !selectedAmount
              ? "Bidding is closed"
              : null;

    return (
        <Frame title={auction.title} status={auction.status} lots={`${auction.closedLots} / ${auction.lotCount} lots closed`}>
            <NetworkBanner audience="staff" className="mt-4 rounded-md" />
            {(saleError || lotError) && <ErrorRow message={(lotError ?? saleError)!} onRetry={refetch} compact />}

            {paused && (
                <div className="mt-3 flex shrink-0 items-center gap-2 rounded-md bg-amber-50 px-4 py-2 text-[13px] text-amber-800">
                    <PauseCircle className="h-4 w-4" />
                    Bidding is paused for this auction. Phone bids open again when it resumes.
                </div>
            )}

            <LotPicker
                sale={sale}
                selectedUuid={selectedUuid}
                following={pickedLot === null}
                onPick={(uuid) => {
                    setPickedLot(uuid === sale.liveLotUuid ? null : uuid);
                    setPicked(null);
                }}
            />

            <div className="mt-3 grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_300px]">
                {/* left: the lot, my phone bidder, the ask and the bid button */}
                <div className="flex min-w-0 flex-col gap-3 lg:h-full lg:min-h-0 lg:overflow-y-auto">
                    {!shownLot || !lot ? (
                        <Skeleton compact />
                    ) : (
                        <>
                            <LotStrip lot={lot} />

                            <PhoneLine
                                data={shownLot}
                                code={code}
                                busy={busy}
                                leaderUuid={position?.leader?.uuid ?? null}
                                onAssign={assign}
                                onRelease={release}
                            />

                            {position ? (
                                <>
                                    <AskPanel position={position} code={code} myBidder={myBidder} myBidderLeads={myBidderLeads} />

                                    <div className="shrink-0">
                                        <p className="text-[12px] font-semibold text-[#414141]">Bid amount</p>
                                        <div className="mt-1.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                                            {(options.length ? options : [null, null, null]).map((option, index) => {
                                                const selectable = Boolean(option) && !paused;
                                                const selected = option !== null && option === selectedAmount;
                                                return (
                                                    <button
                                                        key={option ?? index}
                                                        type="button"
                                                        disabled={!selectable}
                                                        onClick={() => option && setPicked(option)}
                                                        className={cn(
                                                            "flex h-12 flex-col justify-center rounded-[6px] border px-4 text-left transition-colors",
                                                            selected ? "border-[#7C3AED] bg-purple-50" : "border-[#D9D9D9] bg-white",
                                                            selectable ? "cursor-pointer hover:border-[#7C3AED]" : "cursor-default",
                                                            !option && "opacity-50"
                                                        )}
                                                    >
                                                        <span className="text-[18px] leading-tight font-semibold text-[#414141] tabular-nums">
                                                            {option ? money(option, code) : "—"}
                                                        </span>
                                                        <span className="text-[10px] text-[#777777]">
                                                            {!option ? "Bidding closed" : index === 0 ? "Next ask" : `Skip ${index}`}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <div className="shrink-0">
                                        <Button
                                            type="button"
                                            className="h-11 w-full rounded-[6px] bg-[#7C3AED] text-[14px] font-medium text-white hover:bg-[#7C3AED]/90"
                                            disabled={Boolean(bidBlocked) || busy !== null}
                                            title={bidBlocked ?? undefined}
                                            onClick={() => selectedAmount && setConfirm({ amount: selectedAmount })}
                                        >
                                            <Hand className="h-4 w-4" />
                                            {myBidder && selectedAmount
                                                ? `Place Bid ${money(selectedAmount, code)} for #${myBidder.paddle}`
                                                : "Place Bid"}
                                        </Button>
                                        {bidBlocked && <p className="mt-1 text-center text-[11px] text-slate-500">{bidBlocked}</p>}
                                    </div>
                                </>
                            ) : (
                                <NotLive status={lot.status} canAssign={shownLot.canAssign} hasBidder={Boolean(myBidder)} />
                            )}
                        </>
                    )}
                </div>

                {/* right: the lot's bids and its proxy bids */}
                <div className="flex min-w-0 flex-col gap-3 lg:h-full lg:min-h-0">
                    <BidLog bids={shownLot?.bids ?? []} code={code} connected={connected} />
                    {lot && (
                        <ProxyBook
                            token={token}
                            lotUuid={lot.uuid}
                            itemNumber={lot.itemNumber}
                            live={lot.status === "ACTIVE"}
                            startingPrice={lot.startingPrice}
                            position={position}
                            code={code}
                            reload={reload}
                            hint={
                                lot.status === "ACTIVE"
                                    ? "Placed by the auctioneer at the hammer — the highest takes the lot"
                                    : "Waiting — placed when the lot is hammered"
                            }
                        />
                    )}
                </div>
            </div>

            {lot && position && myBidder && (
                <ConfirmBidDialog
                    open={confirm !== null}
                    onOpenChange={(open) => !open && setConfirm(null)}
                    itemNumber={lot.itemNumber}
                    bidder={myBidder}
                    amount={confirm?.amount ?? position.nextBid}
                    nextBid={position.nextBid}
                    currentBid={position.currentBid}
                    leader={position.leader}
                    code={code}
                    busy={busy === "bid"}
                    onRaise={(amount) => setConfirm({ amount })}
                    onConfirm={submitBid}
                />
            )}
        </Frame>
    );
}

// =====================================================================
// STATE HELPERS
// =====================================================================

const isBehind = (next: PhoneConsoleLot, prev: PhoneConsoleLot | null) =>
    Boolean(
        prev?.position &&
            next.lot.uuid === prev.lot.uuid &&
            next.position &&
            Number(next.position.bidCount) < Number(prev.position.bidCount)
    );

/** New bids from "bid:new" on the shown lot (bids newest first; the first one leads) */
const applyBids = (prev: PhoneConsoleLot, event: StaffBidEvent): PhoneConsoleLot => {
    if (!prev.position) return prev;
    if (Number(event.bidCount) < Number(prev.position.bidCount)) return prev; // arrived late

    const known = new Set(prev.bids.map((bid) => bid.uuid));
    const top = event.bids[0];
    const reserve = prev.lot.reservePrice === null ? null : Number(prev.lot.reservePrice);
    return {
        ...prev,
        position: {
            currentBid: event.currentBid,
            bidCount: event.bidCount,
            nextBid: event.nextBid,
            bidOptions: prev.auctionStatus === "LIVE" ? event.bidOptions : [],
            reserveMet: event.currentBid !== null && (reserve === null || Number(event.currentBid) >= reserve),
            leader: top ? { ...(top.bidder ?? { uuid: null, paddle: null, name: null }), source: top.source } : prev.position.leader,
        },
        bids: [...event.bids.filter((bid) => !known.has(bid.uuid)), ...prev.bids].slice(0, LOG_LIMIT),
    };
};

// =====================================================================
// PIECES
// =====================================================================

const Frame = ({ title, status, lots, children }: { title: string | null; status?: string; lots?: string; children: ReactNode }) => (
    // fills the screen under the dashboard header (h-16) and this page's margins (my-6), so nothing scrolls the page
    <div className="mx-8 my-6 flex flex-col lg:h-[calc(100vh-7rem)] lg:min-h-150">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[12px] text-[#414141]">
                <Link href="/dashboard" className="hover:underline">
                    Dashboard
                </Link>
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                <span className="flex items-center gap-1">
                    <Phone className="h-3 w-3" />
                    Phone Console
                </span>
            </nav>
            {title && (
                <p className="flex min-w-0 items-center gap-2 text-[12px] text-slate-500">
                    <span className="truncate font-medium text-[#414141]" title={title}>
                        {title}
                    </span>
                    {status && (
                        <span
                            className={cn(
                                "rounded px-1.5 py-0.5 text-[10px] font-medium uppercase",
                                status === "LIVE" ? "bg-[#E4F7F0] text-[#00865A]" : "bg-[#FFF3D6] text-[#9A6700]"
                            )}
                        >
                            {status}
                        </span>
                    )}
                    {lots && <span className="hidden sm:inline">· {lots}</span>}
                </p>
            )}
        </div>
        {children}
    </div>
);

// the lot in one short row: image, number, artist / title, estimate and reserve
const LotStrip = ({ lot }: { lot: ConsoleLot }) => {
    const code = lot.currency.code;
    const estimate = lot.estimateLow || lot.estimateHigh ? `${money(lot.estimateLow, code)} – ${money(lot.estimateHigh, code)}` : "—";
    return (
        <section className="flex shrink-0 items-center gap-3 rounded-[8px] border border-[#E5E5E5] bg-white p-2.5">
            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-[4px] bg-[#F3F0E9]">
                {lot.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={lot.imageUrl} alt={lot.title} className="h-full w-full object-cover" />
                ) : (
                    <div className="flex h-full items-center justify-center text-slate-300">
                        <ImageOff className="h-5 w-5" />
                    </div>
                )}
            </div>
            <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-[#7A3D5E]">LOT #{lot.itemNumber}</span>
                    {lot.category && (
                        <span className="rounded-[3px] border border-[#F5C26B] bg-[#FFF8E6] px-1.5 text-[9px] font-semibold tracking-wide text-[#D69E2E] uppercase">
                            {lot.category}
                        </span>
                    )}
                </p>
                <p className="truncate text-[15px] font-semibold text-[#414141]" title={lot.artistName ?? lot.title}>
                    {lot.artistName || lot.title}
                    {lot.artistName && <span className="ml-1.5 text-[12px] font-normal text-[#555555]">{lot.title}</span>}
                </p>
            </div>
            <dl className="hidden shrink-0 gap-5 text-right sm:flex">
                <div>
                    <dt className="text-[10px] font-medium text-[#777777]">Estimate</dt>
                    <dd className="text-[13px] font-semibold text-[#414141] tabular-nums">{estimate}</dd>
                </div>
                <div>
                    <dt className="text-[10px] font-medium text-[#777777]">{lot.reservePrice ? "Reserve / Base" : "Base"}</dt>
                    <dd className="text-[13px] font-semibold text-[#414141] tabular-nums">
                        {money(lot.reservePrice ?? lot.startingPrice, code)}
                    </dd>
                </div>
            </dl>
        </section>
    );
};

// the current bid, who leads, and where my phone bidder stands — grows into the free space
const AskPanel = ({
    position,
    code,
    myBidder,
    myBidderLeads,
}: {
    position: ConsolePosition;
    code: string;
    myBidder: BidderRef | null;
    myBidderLeads: boolean;
}) => {
    const leader = position.leader;
    const hasBid = position.currentBid !== null;
    return (
        <section className="flex min-h-36 flex-1 flex-col items-center justify-center rounded-[8px] bg-[#F4F4F4] px-6 py-4 text-center">
            <p className="text-[12px] font-semibold text-[#555555]">{hasBid ? "Current Highest Bid" : "Opening Ask"}</p>
            <p
                key={position.currentBid ?? position.nextBid}
                className="text-[34px] leading-tight font-bold text-[#414141] tabular-nums animate-in fade-in-0 zoom-in-95 duration-300 xl:text-[40px]"
            >
                {money(hasBid ? position.currentBid : position.nextBid, code)}
            </p>
            {leader ? (
                <span className="mt-1 rounded-full border border-[#22C55E] bg-white px-3 py-0.5 text-[12px] font-medium text-[#16A34A]">
                    Leading: {paddleLabel(leader)}
                    {leader.paddle && leader.name ? ` · ${leader.name}` : ""} ({sourceBadge(leader.source).label})
                </span>
            ) : (
                <span className="mt-1 rounded-full border border-slate-300 bg-white px-3 py-0.5 text-[12px] text-slate-500">No bids yet</span>
            )}
            {hasBid && !position.reserveMet && <span className="mt-1 text-[11px] font-medium text-amber-700">Reserve not met</span>}
            {myBidder && (
                <span
                    className={cn(
                        "mt-2 rounded-md px-3 py-1 text-[12px] font-medium",
                        myBidderLeads ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
                    )}
                >
                    {myBidderLeads
                        ? `Your phone bidder, Paddle #${myBidder.paddle}, is leading`
                        : hasBid
                          ? `Your phone bidder is not leading — next ask ${money(position.nextBid, code)}`
                          : `Opening ask ${money(position.nextBid, code)}`}
                </span>
            )}
        </section>
    );
};

const ErrorRow = ({ message, onRetry, compact = false }: { message: string; onRetry: () => void; compact?: boolean }) => (
    <div
        className={cn(
            "mt-4 flex items-center justify-between rounded-md bg-red-50 px-4 text-red-600",
            compact ? "py-2 text-[13px]" : "py-3 text-sm"
        )}
    >
        <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            {message}
        </span>
        <Button type="button" variant="outline" className="h-8 text-xs" onClick={onRetry}>
            <RefreshCw className="h-3 w-3" />
            Retry
        </Button>
    </div>
);

const LotPicker = ({
    sale,
    selectedUuid,
    following,
    onPick,
}: {
    sale: PhoneConsoleData;
    selectedUuid: string | null;
    following: boolean;
    onPick: (lotUuid: string) => void;
}) => {
    const live = sale.lots.find((lot) => lot.uuid === sale.liveLotUuid) ?? null;
    const selected = sale.lots.find((lot) => lot.uuid === selectedUuid) ?? null;
    return (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-[#E5E5E5] bg-white px-4 py-2">
            <label className="text-[12px] font-semibold text-[#414141]">Lot</label>
            <Select value={selectedUuid} onValueChange={(value) => value && onPick(value)}>
                <SelectTrigger className="h-9 w-full max-w-md text-[13px]">
                    <SelectValue>
                        {selected
                            ? `Lot #${selected.itemNumber} · ${selected.artistName || selected.title} (${STATUS_LABELS[selected.status] ?? selected.status})${
                                  selected.myBidder ? ` · ☎ #${selected.myBidder.paddle}` : ""
                              }`
                            : "Pick a lot"}
                    </SelectValue>
                </SelectTrigger>
                <SelectContent className="max-h-80">
                    {sale.lots.map((lot) => (
                        <SelectItem key={lot.uuid} value={lot.uuid} className="text-[13px]">
                            <span className="font-semibold">Lot #{lot.itemNumber}</span>
                            <span className="max-w-48 truncate text-slate-600">{lot.artistName || lot.title}</span>
                            <span
                                className={cn(
                                    "rounded px-1.5 text-[10px] font-medium uppercase",
                                    lot.status === "ACTIVE" ? "bg-[#E4F7F0] text-[#00865A]" : "bg-slate-100 text-slate-500"
                                )}
                            >
                                {STATUS_LABELS[lot.status] ?? lot.status}
                            </span>
                            {lot.myBidder && (
                                <span className="flex items-center gap-0.5 text-[11px] font-semibold text-purple-700">
                                    <Phone className="h-3 w-3" />#{lot.myBidder.paddle}
                                </span>
                            )}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {live && !following && (
                <Button type="button" variant="outline" className="h-9 gap-1.5 text-[12px]" onClick={() => onPick(live.uuid)}>
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00865A]" />
                    Go to live Lot #{live.itemNumber}
                </Button>
            )}
            {live && following && (
                <span className="text-[11px] text-slate-500">Following the live lot — the next one opens here when it starts</span>
            )}
            {!live && <span className="text-[11px] text-slate-500">No lot is live right now — line up phone bidders for the lots ahead</span>}
        </div>
    );
};

// the phone bidder on my line for the lot, or the list to pick one from
const PhoneLine = ({
    data,
    code,
    busy,
    leaderUuid,
    onAssign,
    onRelease,
}: {
    data: PhoneConsoleLot;
    code: string;
    busy: "bid" | "assign" | "release" | null;
    leaderUuid: string | null;
    onAssign: (bidder: PhoneBidderOption) => void;
    onRelease: () => void;
}) => {
    const [changing, setChanging] = useState(false);
    const [query, setQuery] = useState("");
    const mine = data.myBidder;
    const mineRow = data.phoneBidders.find((bidder) => bidder.line?.mine) ?? null;

    // a new lot or a new assignment closes the picker
    const [seen, setSeen] = useState(`${data.lot.uuid}|${mine?.uuid ?? ""}`);
    const now = `${data.lot.uuid}|${mine?.uuid ?? ""}`;
    if (seen !== now) {
        setSeen(now);
        setChanging(false);
        setQuery("");
    }

    if (mine && !changing) {
        const leading = Boolean(leaderUuid && mine.uuid === leaderUuid);
        return (
            <section className="flex shrink-0 items-center justify-between gap-3 rounded-[8px] border border-purple-400 bg-purple-50 px-4 py-2">
                <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-600 text-white">
                        <Phone className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                        <p className="text-[10px] font-medium tracking-wide text-purple-700 uppercase">On your line · Lot #{data.lot.itemNumber}</p>
                        <p className="truncate text-[15px] font-semibold text-[#414141]">
                            Paddle #{mine.paddle} <span className="font-normal text-slate-600">· {mine.name ?? "Phone bidder"}</span>
                        </p>
                        {mineRow?.proxyMax && <p className="text-[11px] text-[#7b365d]">Also has a proxy up to {money(mineRow.proxyMax, code)}</p>}
                    </div>
                    {leading && (
                        <span className="rounded-[3px] bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-emerald-700 uppercase">
                            Leading
                        </span>
                    )}
                </div>
                {data.canAssign && (
                    <div className="flex shrink-0 gap-2">
                        <Button type="button" variant="outline" className="h-8 text-[12px]" disabled={busy !== null} onClick={() => setChanging(true)}>
                            Change
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            className="h-8 gap-1 text-[12px] text-red-600 hover:text-red-700"
                            disabled={busy !== null}
                            onClick={onRelease}
                        >
                            {busy === "release" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneOff className="h-3.5 w-3.5" />}
                            Free line
                        </Button>
                    </div>
                )}
            </section>
        );
    }

    const q = query.trim().replace(/^#/, "").toLowerCase();
    const shown = data.phoneBidders.filter(
        (bidder) => !q || bidder.paddle.toLowerCase().startsWith(q) || bidder.name?.toLowerCase().includes(q)
    );

    return (
        <section className="flex shrink-0 flex-col rounded-[8px] border border-purple-300 bg-purple-50/60 p-3">
            <div className="flex items-start justify-between gap-2 px-1 pb-2">
                <div>
                    <p className="flex items-center gap-1.5 text-[13px] font-semibold text-purple-800">
                        <Phone className="h-3.5 w-3.5" />
                        {mine ? "Change your phone bidder" : "Assign a phone bidder"} · Lot #{data.lot.itemNumber}
                    </p>
                    <p className="text-[10px] text-purple-700/80">
                        One phone bidder on your line per lot. Only phone bidders verified on this lot are listed.
                    </p>
                </div>
                {mine && (
                    <Button type="button" variant="ghost" className="h-7 text-[12px]" onClick={() => setChanging(false)}>
                        Cancel
                    </Button>
                )}
            </div>

            {!data.canAssign ? (
                <p className="rounded-[6px] bg-white px-3 py-4 text-center text-[12px] text-slate-500">
                    This lot has closed — phone bidders can&apos;t be assigned to it.
                </p>
            ) : data.phoneBidders.length === 0 ? (
                <p className="rounded-[6px] bg-white px-3 py-4 text-center text-[12px] text-slate-500">
                    No phone bidders are verified on this lot. Mark bidders as phone bidders on their user page and verify them for
                    the lot.
                </p>
            ) : (
                <>
                    {data.phoneBidders.length > 6 && (
                        <div className="relative mb-2">
                            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <Input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Paddle number or name"
                                className="h-9 bg-white pl-9 text-[13px]"
                            />
                        </div>
                    )}
                    <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                        {shown.map((bidder) => {
                            const elsewhere = bidder.line && !bidder.line.mine;
                            const isMine = bidder.line?.mine;
                            return (
                                <button
                                    key={bidder.uuid ?? bidder.paddle}
                                    type="button"
                                    disabled={Boolean(elsewhere) || Boolean(isMine) || busy !== null}
                                    onClick={() => onAssign(bidder)}
                                    title={elsewhere ? `On ${bidder.line?.operator ?? "another"}'s line` : undefined}
                                    className={cn(
                                        "flex min-w-0 flex-col rounded-[8px] border px-3 py-2 text-left transition-colors",
                                        elsewhere
                                            ? "cursor-not-allowed border-slate-200 bg-slate-50 opacity-60"
                                            : isMine
                                              ? "border-purple-600 bg-purple-100"
                                              : "cursor-pointer border-purple-200 bg-white hover:border-purple-500"
                                    )}
                                >
                                    <span className="flex items-center justify-between gap-2">
                                        <span className="flex items-center gap-1 text-[13px] font-semibold text-purple-700">
                                            <Phone className="h-3 w-3" />#{bidder.paddle}
                                        </span>
                                        {bidder.proxyMax && <Bot className="h-3.5 w-3.5 text-[#7b365d]" />}
                                    </span>
                                    <span className="truncate text-[12px] text-slate-600" title={bidder.name ?? undefined}>
                                        {bidder.name ?? "Phone bidder"}
                                    </span>
                                    {bidder.phoneInterest && (
                                        <span className="mt-0.5 text-[10px] font-semibold text-purple-700">Interested in this lot</span>
                                    )}
                                    {bidder.proxyMax && (
                                        <span className="mt-0.5 text-[10px] text-[#7b365d]">Proxy up to {money(bidder.proxyMax, code)}</span>
                                    )}
                                    {elsewhere && (
                                        <span className="mt-0.5 truncate text-[10px] text-slate-500">
                                            On {bidder.line?.operator ?? "another"}&apos;s line
                                        </span>
                                    )}
                                    {isMine && <span className="mt-0.5 text-[10px] font-semibold text-purple-700">On your line</span>}
                                </button>
                            );
                        })}
                        {shown.length === 0 && (
                            <p className="col-span-full rounded-[6px] bg-white px-3 py-4 text-center text-[12px] text-slate-500">
                                No phone bidder matches that paddle or name
                            </p>
                        )}
                    </div>
                    {busy === "assign" && (
                        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-purple-700">
                            <Loader2 className="h-3 w-3 animate-spin" /> Assigning…
                        </p>
                    )}
                </>
            )}
        </section>
    );
};

const NotLive = ({ status, canAssign, hasBidder }: { status: string; canAssign: boolean; hasBidder: boolean }) => (
    <div className="flex min-h-48 flex-1 flex-col items-center justify-center rounded-[8px] border border-dashed border-gray-300 bg-gray-50/70 px-6 py-8 text-center">
        <h3 className="text-[15px] font-semibold text-[#414141]">
            {canAssign ? "This lot isn't live yet" : `This lot is ${(STATUS_LABELS[status] ?? status).toLowerCase()}`}
        </h3>
        <p className="mt-2 max-w-md text-[13px] leading-6 text-gray-500">
            {canAssign
                ? hasBidder
                    ? "Your phone bidder is lined up. The bid button appears here once the auctioneer starts the lot."
                    : "Line up the phone bidder you'll be calling for this lot. You can bid once the auctioneer starts it."
                : "Bidding on this lot is over. Pick another lot above."}
        </p>
    </div>
);

const ConfirmBidDialog = ({
    open,
    onOpenChange,
    itemNumber,
    bidder,
    amount,
    nextBid,
    currentBid,
    leader,
    code,
    busy,
    onRaise,
    onConfirm,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    itemNumber: string;
    bidder: BidderRef;
    amount: string;
    nextBid: string;
    currentBid: string | null;
    leader: ConsolePosition["leader"];
    code: string;
    busy: boolean;
    onRaise: (amount: string) => void;
    onConfirm: (amount: string) => void;
}) => {
    // a bid landed while the dialog was open and left this amount below the ask
    const stale = Number(amount) < Number(nextBid);
    const leaderIsMine = Boolean(bidder.uuid && leader?.uuid === bidder.uuid);

    return (
        <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
            <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-[18px] font-semibold text-[#414141]">
                        <Phone className="h-5 w-5 text-purple-600" />
                        Confirm phone bid · Lot #{itemNumber}
                    </DialogTitle>
                    <DialogDescription>Check the amount with the bidder on the phone before you confirm.</DialogDescription>
                </DialogHeader>

                <div className="grid gap-3">
                    <div className="rounded-[8px] border border-purple-300 bg-purple-50 px-4 py-3 text-center">
                        <p className="text-[11px] font-medium text-purple-700">Bid for {paddleLabel(bidder)}</p>
                        <p className="text-[30px] leading-tight font-bold text-[#414141] tabular-nums">{money(amount, code)}</p>
                        {bidder.name && <p className="text-[12px] text-slate-600">{bidder.name}</p>}
                    </div>
                    <p className="text-center text-[12px] text-slate-500">
                        {currentBid !== null ? (
                            <>
                                Current bid {money(currentBid, code)}
                                {leader && ` · ${leaderIsMine ? "your bidder leads" : `${paddleLabel(leader)} leads`}`}
                            </>
                        ) : (
                            "No bids yet — this opens the lot"
                        )}
                    </p>
                    {stale && (
                        <div className="flex items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
                            <span>A new bid came in — the ask is now {money(nextBid, code)}</span>
                            <Button type="button" variant="outline" className="h-7 text-[11px]" onClick={() => onRaise(nextBid)}>
                                Bid {money(nextBid, code)}
                            </Button>
                        </div>
                    )}
                    {leaderIsMine && (
                        <p className="rounded-md bg-emerald-50 px-3 py-2 text-[12px] text-emerald-700">Your bidder is already leading.</p>
                    )}
                </div>

                <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        disabled={busy || stale || leaderIsMine}
                        className="bg-[#7C3AED] text-white hover:bg-[#7C3AED]/90"
                        onClick={() => onConfirm(amount)}
                    >
                        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                        {busy ? "Placing…" : `Confirm ${money(amount, code)}`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

const Skeleton = ({ compact = false }: { compact?: boolean }) =>
    compact ? (
        <div className="space-y-4">
            <div className="h-34 animate-pulse rounded-[8px] bg-slate-100" />
            <div className="h-24 animate-pulse rounded-[8px] bg-slate-100" />
            <div className="h-55 animate-pulse rounded-[8px] bg-slate-100" />
        </div>
    ) : (
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="space-y-5">
                <div className="h-14 animate-pulse rounded-[8px] bg-slate-100" />
                <div className="h-34 animate-pulse rounded-[8px] bg-slate-100" />
                <div className="h-55 animate-pulse rounded-[8px] bg-slate-100" />
            </div>
            <div className="h-120 animate-pulse rounded-[8px] bg-slate-100" />
        </div>
    );
