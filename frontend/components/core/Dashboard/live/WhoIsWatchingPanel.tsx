"use client"

import { useCallback, useState } from "react"
import { ExternalLink, FileSpreadsheet, Loader2, RefreshCw, Users } from "lucide-react"
import toast from "react-hot-toast"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useAppSelector } from "@/hooks/redux"
import { cn } from "@/lib/utils"
import { downloadLiveUsers, getLiveUsersDetail, type LiveUsersDetail } from "@/services/operations/liveStream.api"

const time = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })

// the failure in words, from the HTTP status — so "why is this empty?" answers itself
export const describeFailure = (error: unknown) => {
    const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response
    const status = response?.status
    const serverMessage = response?.data?.message
    if (!response) return "No answer from the backend — it isn't running or can't be reached."
    if (status === 404) return "404 — the backend is running older code without this feature. Deploy / restart the backend."
    if (status === 401) return "401 — your session expired. Sign in again."
    if (status === 403) return `403 — ${serverMessage ?? "your role or authenticator check doesn't allow this"}.`
    return `${status} — ${serverMessage ?? "the backend hit an error"}. Check the backend logs.`
}

// the page part of a URL, for showing — the full URL is the link
const pathOf = (url: string) => {
    try {
        return new URL(url).pathname
    } catch {
        return url
    }
}

const PageLinks = ({ pages }: { pages: string[] }) =>
    pages.length === 0 ? (
        <span className="text-[11px] text-slate-400">Page not reported yet (reload on their side)</span>
    ) : (
        <span className="flex flex-col gap-0.5">
            {pages.map((url) => (
                <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={url}
                    className="flex min-w-0 items-center gap-1 text-[11px] text-sky-700 hover:underline"
                >
                    <ExternalLink className="size-3 shrink-0" />
                    <span className="truncate">{pathOf(url)}</span>
                </a>
            ))}
        </span>
    )

// navbar (super admin / admin): who's on the live sales' pages right now and the page each has open,
// fetched when the panel opens (not polled), with the Excel download
export function WhoIsWatchingPanel() {
    const token = useAppSelector((state) => state.auth.accessToken)
    const [open, setOpen] = useState(false)
    const [data, setData] = useState<LiveUsersDetail | null>(null)
    const [loading, setLoading] = useState(false)
    // why the last fetch failed, in words — null when it worked
    const [failed, setFailed] = useState<string | null>(null)
    const [exporting, setExporting] = useState(false)

    const load = useCallback(() => {
        setLoading(true)
        getLiveUsersDetail(token)
            .then((result) => {
                setData(result)
                setFailed(null)
            })
            .catch((error) => {
                console.warn("[who's watching] fetch failed:", error)
                setFailed(describeFailure(error))
            })
            .finally(() => setLoading(false))
    }, [token])

    const onOpenChange = (next: boolean) => {
        setOpen(next)
        if (next) load()
    }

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

    const auctions = data?.auctions ?? []

    return (
        <Popover open={open} onOpenChange={onOpenChange}>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        title="Who's watching — names and the page each has open"
                        aria-label="Who's watching"
                        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-emerald-200 bg-white px-2.5 text-[13px] font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
                    />
                }
            >
                <Users className="size-4" />
                <span className="hidden lg:inline">Who&apos;s watching</span>
            </PopoverTrigger>

            <PopoverContent align="end" className="w-[min(30rem,calc(100vw-2rem))] gap-0 p-0">
                <div className="flex items-center justify-between gap-2 border-b px-3 py-2.5">
                    <p className="text-[13px] font-semibold text-[#414141]">Who&apos;s watching right now</p>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={load}
                            disabled={loading}
                            title="Refresh"
                            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-60"
                        >
                            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
                        </button>
                        <button
                            type="button"
                            onClick={download}
                            disabled={exporting}
                            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-emerald-200 px-2 text-[12px] font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
                        >
                            {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />}
                            Excel
                        </button>
                    </div>
                </div>

                <div className="max-h-[60vh] overflow-y-auto">
                    {failed ? (
                        <p className="px-3 py-6 text-center text-[12px] text-red-600">{failed}</p>
                    ) : !data && loading ? (
                        <p className="flex items-center justify-center gap-2 px-3 py-6 text-[12px] text-slate-500">
                            <Loader2 className="size-3.5 animate-spin" /> Loading…
                        </p>
                    ) : auctions.length === 0 ? (
                        <p className="px-3 py-6 text-center text-[12px] text-slate-500">No sale is live right now.</p>
                    ) : (
                        auctions.map((auction) => (
                            <section key={auction.uuid} className="border-b last:border-b-0">
                                <div className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-1.5">
                                    <span className="truncate text-[12px] font-semibold text-[#414141]">{auction.title}</span>
                                    <span
                                        className={cn(
                                            "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                                            auction.status === "LIVE" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"
                                        )}
                                    >
                                        {auction.status === "LIVE" ? "LIVE" : "PAUSED"}
                                        {auction.liveLot !== null && ` · Lot #${auction.liveLot}`}
                                    </span>
                                </div>

                                {auction.people.length === 0 && auction.guests.count === 0 && (
                                    <p className="px-3 py-3 text-[12px] text-slate-500">Nobody on this sale&apos;s pages.</p>
                                )}

                                <ul>
                                    {auction.people.map((person) => (
                                        <li key={person.uuid ?? person.username} className="flex gap-3 border-t border-slate-100 px-3 py-2 first:border-t-0">
                                            <div className="min-w-0 flex-1">
                                                <p className="flex items-baseline gap-1.5 text-[12px]">
                                                    <span className="truncate font-medium text-[#414141]">{person.name || person.username}</span>
                                                    {person.paddle && <span className="shrink-0 text-slate-500">#{person.paddle}</span>}
                                                </p>
                                                <p className="truncate text-[11px] text-slate-500">
                                                    {[person.email, person.phone].filter(Boolean).join(" · ")}
                                                </p>
                                                <PageLinks pages={person.pages} />
                                            </div>
                                            <span className="shrink-0 text-right text-[10px] leading-tight text-slate-400">
                                                {time.format(new Date(person.lastSeen))}
                                                {person.tabs > 1 && <span className="block">{person.tabs} tabs</span>}
                                            </span>
                                        </li>
                                    ))}
                                    {auction.guests.count > 0 && (
                                        <li className="flex gap-3 border-t border-slate-100 px-3 py-2">
                                            <div className="min-w-0 flex-1">
                                                <p className="text-[12px] font-medium text-[#414141]">
                                                    {auction.guests.count} guest{auction.guests.count === 1 ? "" : "s"}{" "}
                                                    <span className="font-normal text-slate-500">(not signed in)</span>
                                                </p>
                                                <PageLinks pages={auction.guests.pages} />
                                            </div>
                                        </li>
                                    )}
                                </ul>
                            </section>
                        ))
                    )}
                </div>
            </PopoverContent>
        </Popover>
    )
}
