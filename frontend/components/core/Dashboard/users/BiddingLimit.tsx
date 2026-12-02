"use client"

import { useState } from "react"
import toast from "react-hot-toast"
import { Gauge, IndianRupee } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAppDispatch, useAppSelector } from "@/hooks/redux"
import { useCurrencies } from "@/hooks/useCurrencies"
import { DASHBOARD_ROLES } from "@/lib/constants/roles"
import { setAuctionBiddingLimit, setBiddingLimit } from "@/services/operations/user.api"
import type { BiddingLimitUsage, RoleChangedBy, User } from "@/lib/types/user.types"

/*
 * Bidding limits — optional, below "Verified for lots". A limit is a budget for one auction: the hammer
 * prices of lots they win there are taken off it, and no bid, floor bid or proxy maximum of theirs can go
 * above what's left (the backend refuses them).
 *   - "Limit by auction": each auction they're in can have its own limit
 *   - the default limit (optional) applies, fresh, in every auction without one
 * A limit is in one currency: lots in another currency can't be bid on under it.
 */

const personName = (person: Pick<User, "username" | "profile"> | RoleChangedBy) => {
    const fullName = `${person.profile?.firstName ?? ""} ${person.profile?.lastName ?? ""}`.trim()
    return person.profile?.displayName || fullName || person.username
}

const formatDateTime = (date: string) =>
    new Date(date).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
    })

const formatMoney = (amount: number | string, currency: string) => {
    try {
        return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
            style: "currency",
            currency,
            maximumFractionDigits: 2,
        }).format(Number(amount))
    } catch {
        return `${currency} ${amount}`
    }
}

// digits and one decimal point, at most 2 decimals
const cleanAmount = (value: string) => {
    const [whole, ...rest] = value.replace(/[^\d.]/g, "").split(".")
    return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole
}

export function BiddingLimit({ user }: { user: User }) {
    const dispatch = useAppDispatch()
    const myRole = useAppSelector((state) => state.auth.role)
    const isChanging = useAppSelector((state) => state.user.changingBiddingLimitFor) === user.uuid
    const { currencies } = useCurrencies()

    const [editOpen, setEditOpen] = useState(false)
    const [removeOpen, setRemoveOpen] = useState(false)
    const [amount, setAmount] = useState("")
    const [currency, setCurrency] = useState("INR")
    // the auction picked in the auction-wise view (null = the first: a live one if any)
    const [selectedAuction, setSelectedAuction] = useState<string | null>(null)

    // team members don't bid
    if (DASHBOARD_ROLES.includes(user.role.name)) return null

    const hasLimit = user.biddingLimit != null
    const limitCurrency = user.biddingLimitCurrency ?? "INR"
    const canEdit = myRole === "SUPER_ADMIN"
    const usage = user.biddingLimitUsage ?? []
    // a default limit, or any auction with its own: the card is shown in amber
    const anyLimit = hasLimit || usage.some((u) => u.limit?.source === "AUCTION")
    const name = personName(user)

    const by = user.biddingLimitSetBy ? ` by ${personName(user.biddingLimitSetBy)}` : ""
    const when = user.biddingLimitSetAt ? ` on ${formatDateTime(user.biddingLimitSetAt)}` : ""
    const message = hasLimit
        ? `Set${by}${when}. Used in every auction that has no limit of its own below — a fresh budget in each: lots they win there are taken off it, and they can't bid above what's left.`
        : "Optional. Auctions without their own limit below have no limit."

    const openEdit = () => {
        setAmount(hasLimit ? String(Number(user.biddingLimit)) : "")
        setCurrency(limitCurrency)
        setEditOpen(true)
    }

    const save = async (value: number | null) => {
        try {
            const { data } = await dispatch(setBiddingLimit({ uuid: user.uuid, amount: value, currency })).unwrap()
            const proxyNotes = [
                data.proxiesCapped && `${data.proxiesCapped} maximum bid${data.proxiesCapped > 1 ? "s" : ""} lowered to the limit`,
                data.proxiesWithdrawn && `${data.proxiesWithdrawn} in another currency withdrawn`,
            ].filter(Boolean)
            toast.success(
                (value === null
                    ? `${name} no longer has a default bidding limit`
                    : `${name}'s default bidding limit is ${formatMoney(value, currency)}`) +
                    (proxyNotes.length ? ` (${proxyNotes.join(", ")})` : "")
            )
            setEditOpen(false)
            setRemoveOpen(false)
        } catch (error) {
            toast.error(typeof error === "string" ? error : "Could not change the bidding limit. Try again.")
        }
    }

    const handleSave = (event: React.FormEvent) => {
        event.preventDefault()
        const value = Number(amount)
        if (!amount || !Number.isFinite(value) || value <= 0) {
            toast.error("Enter a limit greater than zero")
            return
        }
        save(value)
    }

    return (
        <>
            <div className={`mb-6 w-full rounded-[12px] p-3.5 ${anyLimit ? "bg-[#FEF3C7]" : "bg-[#f8f8f8]"}`}>
              <div className="flex w-full items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                    <Gauge className={`mt-0.5 h-5 w-5 shrink-0 ${hasLimit ? "text-[#B45309]" : "text-[#414141]"}`} />
                    <div>
                        <h2 className={`text-[16px] font-bold ${hasLimit ? "text-[#B45309]" : "text-[#0F172A]"}`}>
                            {hasLimit ? `Default bidding limit: ${formatMoney(user.biddingLimit!, limitCurrency)}` : "No default bidding limit"}
                        </h2>
                        <p className="text-[13px] text-[#414141]">{message}</p>
                    </div>
                </div>

                {canEdit && (
                    <div className="flex shrink-0 items-center gap-2">
                        {hasLimit && (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={isChanging}
                                onClick={() => setRemoveOpen(true)}
                                className="h-9 bg-white text-[13px] text-red-600 hover:text-red-600"
                            >
                                Remove
                            </Button>
                        )}
                        <Button
                            type="button"
                            disabled={isChanging}
                            onClick={openEdit}
                            className="h-9 bg-[#491B3A] text-[13px] text-white hover:bg-[#491B3A]/90"
                        >
                            {isChanging ? "Updating..." : hasLimit ? "Change default" : "Set default limit"}
                        </Button>
                    </div>
                )}
              </div>

              <LimitByAuction
                  usage={usage}
                  userUuid={user.uuid}
                  name={name}
                  canEdit={canEdit}
                  busy={isChanging}
                  selectedUuid={selectedAuction}
                  onSelect={setSelectedAuction}
              />
            </div>

            <Dialog
                open={editOpen}
                onOpenChange={(open) => {
                    if (!isChanging) setEditOpen(open)
                }}
            >
                <DialogContent className="gap-6 bg-white p-6 sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-bold">
                            {hasLimit ? "Change default bidding limit" : "Set default bidding limit"}
                        </DialogTitle>
                        <DialogDescription className="text-[13px] text-[#62666F]">
                            {name}&apos;s budget in every auction that has no limit of its own (set those under Limit by
                            auction). Lots they win in a sale are taken off it, and they can&apos;t bid above what&apos;s left there.
                            Maximum bids they&apos;ve already left above it are lowered to fit.
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSave} className="flex flex-col gap-6">
                        <div className="flex items-center gap-2">
                            <Select value={currency} onValueChange={(value) => value !== null && setCurrency(value)}>
                                <SelectTrigger className="h-11! w-28 bg-white" aria-label="Currency">
                                    <SelectValue>{currency}</SelectValue>
                                </SelectTrigger>
                                <SelectContent className="bg-white">
                                    <SelectGroup>
                                        {currencies.map((option) => (
                                            <SelectItem key={option.code} value={option.code}>
                                                {option.code} {option.symbol ? `(${option.symbol})` : ""}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>
                            <div className="relative flex-1">
                                {currency === "INR" && (
                                    <IndianRupee className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                )}
                                <Input
                                    autoFocus
                                    inputMode="decimal"
                                    placeholder="e.g. 500000"
                                    value={amount}
                                    onChange={(e) => setAmount(cleanAmount(e.target.value))}
                                    className={`h-11 bg-white ${currency === "INR" ? "pl-9" : ""}`}
                                    aria-label="Bidding limit amount"
                                />
                            </div>
                        </div>

                        {Number(amount) > 0 && (
                            <p className="-mt-3 text-[13px] text-[#414141]">
                                Budget per auction: <b>{formatMoney(amount, currency)}</b>, less what they win there
                            </p>
                        )}

                        <DialogFooter className="gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={isChanging}
                                onClick={() => setEditOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={isChanging || !(Number(amount) > 0)}
                                className="bg-[#491B3A] text-white hover:bg-[#491B3A]/90"
                            >
                                {isChanging ? "Saving..." : "Save limit"}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog
                open={removeOpen}
                onOpenChange={(open) => {
                    if (!open && !isChanging) setRemoveOpen(false)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Remove the default bidding limit?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Auctions without their own limit for <b>{name}</b> will have no limit. Limits set for single
                            auctions stay. Maximum bids that were lowered stay as they are.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={isChanging}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => save(null)}
                            disabled={isChanging}
                            className="bg-red-600 text-white hover:bg-red-600/90"
                        >
                            {isChanging ? "Removing..." : "Remove limit"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}

const AUCTION_STATUS_TEXT: Record<string, string> = {
    LIVE: "Live",
    PAUSED: "Paused",
    PREVIEW: "Preview",
    SCHEDULED: "Upcoming",
}

// Limits auction by auction: pick one of the sales they're registered in to see — and, for a super admin,
// set — the limit there. A sale's own limit overrides the default; lots won there are taken off it.
function LimitByAuction({
    usage,
    userUuid,
    name,
    canEdit,
    busy,
    selectedUuid,
    onSelect,
}: {
    usage: BiddingLimitUsage[]
    userUuid: string
    name: string
    canEdit: boolean
    busy: boolean
    selectedUuid: string | null
    onSelect: (uuid: string) => void
}) {
    const dispatch = useAppDispatch()
    const [editOpen, setEditOpen] = useState(false)
    const [removeOpen, setRemoveOpen] = useState(false)
    const [amount, setAmount] = useState("")

    if (usage.length === 0) {
        return (
            <p className="mt-3 rounded-[10px] bg-white/80 px-3 py-2.5 text-[12px] text-slate-500">
                Not registered in any running or upcoming auction yet — once they are, you can set a limit for each auction here.
            </p>
        )
    }

    const row = usage.find((u) => u.auction.uuid === selectedUuid) ?? usage[0]
    const limit = row.limit
    const code = limit?.currency ?? row.auction.currency
    const own = limit?.source === "AUCTION"
    const spent = Number(row.spent)
    const left = row.remaining === null ? null : Number(row.remaining)
    const used = limit && Number(limit.amount) > 0 ? Math.min(100, (spent / Number(limit.amount)) * 100) : 0

    const save = async (value: number | null) => {
        try {
            const { data } = await dispatch(setAuctionBiddingLimit({ uuid: userUuid, auctionUuid: row.auction.uuid, amount: value })).unwrap()
            const proxyNotes = [
                data.proxiesCapped && `${data.proxiesCapped} maximum bid${data.proxiesCapped > 1 ? "s" : ""} lowered to fit`,
                data.proxiesWithdrawn && `${data.proxiesWithdrawn} withdrawn`,
            ].filter(Boolean)
            toast.success(
                (value === null
                    ? `${name}'s own limit for ${row.auction.title} removed`
                    : `${name}'s limit for ${row.auction.title} is ${formatMoney(value, row.auction.currency)}`) +
                    (proxyNotes.length ? ` (${proxyNotes.join(", ")})` : "")
            )
            setEditOpen(false)
            setRemoveOpen(false)
        } catch (error) {
            toast.error(typeof error === "string" ? error : "Could not change the auction's bidding limit. Try again.")
        }
    }

    const handleSave = (event: React.FormEvent) => {
        event.preventDefault()
        const value = Number(amount)
        if (!amount || !Number.isFinite(value) || value <= 0) {
            toast.error("Enter a limit greater than zero")
            return
        }
        save(value)
    }

    return (
        <div className="mt-3 rounded-[10px] bg-white/80 p-3 text-[12px] text-[#414141]">
            <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#0F172A]">Limit by auction</span>
                <Select value={row.auction.uuid} onValueChange={(value) => value && onSelect(value)}>
                    <SelectTrigger className="h-8 max-w-md min-w-56 bg-white text-[12px]" aria-label="Auction">
                        <SelectValue>{row.auction.title}</SelectValue>
                    </SelectTrigger>
                    <SelectContent className="max-h-72 bg-white">
                        {usage.map((u) => (
                            <SelectItem key={u.auction.uuid} value={u.auction.uuid} className="text-[12px]">
                                <span className="max-w-56 truncate">{u.auction.title}</span>
                                <span className="text-[10px] text-slate-500">
                                    {AUCTION_STATUS_TEXT[u.auction.status] ?? u.auction.status} ·{" "}
                                    {u.limit
                                        ? `${formatMoney(u.limit.amount, u.limit.currency)}${u.limit.source === "DEFAULT" ? " (default)" : ""}`
                                        : "no limit"}
                                </span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        row.auction.status === "LIVE" ? "bg-[#E4F7F0] text-[#00865A]" : "bg-slate-100 text-slate-500"
                    }`}
                >
                    {AUCTION_STATUS_TEXT[row.auction.status] ?? row.auction.status}
                </span>

                {canEdit && (
                    <span className="ml-auto flex gap-2">
                        {own && (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => setRemoveOpen(true)}
                                className="h-8 bg-white text-[12px] text-red-600 hover:text-red-600"
                            >
                                Remove
                            </Button>
                        )}
                        <Button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                setAmount(own && limit ? String(Number(limit.amount)) : "")
                                setEditOpen(true)
                            }}
                            className="h-8 bg-[#491B3A] text-[12px] text-white hover:bg-[#491B3A]/90"
                        >
                            {own ? "Change limit" : "Set limit for this auction"}
                        </Button>
                    </span>
                )}
            </div>

            {limit ? (
                <>
                    <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div>
                            <dt className="text-[11px] text-slate-500">
                                Limit{" "}
                                <span
                                    className={`ml-0.5 rounded px-1 text-[9px] font-semibold uppercase ${
                                        own ? "bg-[#FEF3C7] text-[#B45309]" : "bg-slate-100 text-slate-500"
                                    }`}
                                >
                                    {own ? "this auction" : "default"}
                                </span>
                            </dt>
                            <dd className="text-[14px] font-semibold">{formatMoney(limit.amount, code)}</dd>
                        </div>
                        <div>
                            <dt className="text-[11px] text-slate-500">Lots won</dt>
                            <dd className="text-[14px] font-semibold">{row.lotsWon}</dd>
                        </div>
                        <div>
                            <dt className="text-[11px] text-slate-500">Used (hammer)</dt>
                            <dd className="text-[14px] font-semibold text-[#B45309]">{formatMoney(spent, code)}</dd>
                        </div>
                        <div>
                            <dt className="text-[11px] text-slate-500">Left to bid</dt>
                            <dd className={`text-[14px] font-semibold ${left !== null && left > 0 ? "text-[#15803D]" : "text-red-600"}`}>
                                {formatMoney(left ?? 0, code)}
                            </dd>
                        </div>
                    </dl>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#F3E8C8]">
                        <div className="h-full rounded-full bg-[#B45309]" style={{ width: `${used}%` }} />
                    </div>
                    {own && limit.setAt && (
                        <p className="mt-1.5 text-[11px] text-slate-500">
                            Set{limit.setBy ? ` by ${limit.setBy}` : ""} on {formatDateTime(limit.setAt)}
                        </p>
                    )}
                    {left !== null && left <= 0 && (
                        <p className="mt-1.5 text-[11px] text-red-600">
                            The limit is used up in this auction — they can&apos;t bid on its other lots.
                        </p>
                    )}
                </>
            ) : (
                <p className="mt-2 text-[12px] text-slate-500">
                    No limit in this auction{spent > 0 ? ` (${row.lotsWon} lot${row.lotsWon === 1 ? "" : "s"} won for ${formatMoney(spent, code)})` : ""}
                    {" "}— they can bid any amount on the lots they&apos;re verified for.
                </p>
            )}

            <Dialog open={editOpen} onOpenChange={(open) => !busy && setEditOpen(open)}>
                <DialogContent className="gap-6 bg-white p-6 sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-bold">
                            {own ? "Change" : "Set"} limit · {row.auction.title}
                        </DialogTitle>
                        <DialogDescription className="text-[13px] text-[#62666F]">
                            {name}&apos;s budget in this auction only{limit?.source === "DEFAULT" ? " — it replaces their default limit here" : ""}.
                            Lots they win in it are taken off, and they can&apos;t bid above what&apos;s left. Maximum bids they&apos;ve left
                            in it above that are lowered to fit.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSave} className="flex flex-col gap-6">
                        <div className="flex items-center gap-2">
                            <span className="flex h-11 w-20 items-center justify-center rounded-md border bg-slate-50 text-[13px] font-medium">
                                {row.auction.currency}
                            </span>
                            <div className="relative flex-1">
                                {row.auction.currency === "INR" && (
                                    <IndianRupee className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                )}
                                <Input
                                    autoFocus
                                    inputMode="decimal"
                                    placeholder="e.g. 10000000"
                                    value={amount}
                                    onChange={(e) => setAmount(cleanAmount(e.target.value))}
                                    className={`h-11 bg-white ${row.auction.currency === "INR" ? "pl-9" : ""}`}
                                    aria-label="Auction bidding limit amount"
                                />
                            </div>
                        </div>
                        {Number(amount) > 0 && (
                            <p className="-mt-3 text-[13px] text-[#414141]">
                                Limit <b>{formatMoney(amount, row.auction.currency)}</b>
                                {spent > 0 && (
                                    <>
                                        {" "}· already won {formatMoney(spent, row.auction.currency)} · left{" "}
                                        <b>{formatMoney(Math.max(0, Number(amount) - spent), row.auction.currency)}</b>
                                    </>
                                )}
                            </p>
                        )}
                        <DialogFooter className="gap-2">
                            <Button type="button" variant="outline" disabled={busy} onClick={() => setEditOpen(false)}>
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={busy || !(Number(amount) > 0)}
                                className="bg-[#491B3A] text-white hover:bg-[#491B3A]/90"
                            >
                                {busy ? "Saving..." : "Save limit"}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog open={removeOpen} onOpenChange={(open) => !open && !busy && setRemoveOpen(false)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Remove the limit for {row.auction.title}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {name}&apos;s own limit for this auction goes. Their default limit applies here again, or no limit if they
                            don&apos;t have one. Maximum bids that were lowered stay as they are.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => save(null)} disabled={busy} className="bg-red-600 text-white hover:bg-red-600/90">
                            {busy ? "Removing..." : "Remove limit"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
