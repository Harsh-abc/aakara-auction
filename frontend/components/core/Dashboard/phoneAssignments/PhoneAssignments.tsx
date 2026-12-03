"use client"

import { useEffect, useState } from "react"
import toast from "react-hot-toast"
import { ArrowRight, Download, Layers, Loader2, Phone, PhoneCall, Search, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAppSelector } from "@/hooks/redux"
import { getErrorMessage } from "@/lib/apiError"
import { AUCTION_STATUS_LABELS } from "@/lib/constants/auctionStatus"
import type { PhoneAssignmentLot, PhoneAssignments as PhoneAssignmentsData } from "@/lib/types/bidding.types"
import { cn } from "@/lib/utils"
import { assignPhoneBidder, getPhoneAssignments, removePhoneAssignment } from "@/services/operations/bidding.api"

import { DASHBOARD_TIME_ZONE, PanelMessage } from "../home/dashboardUi"
import { BulkAssignDialog } from "./BulkAssignDialog"

const day = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: DASHBOARD_TIME_ZONE })

const LOT_STATUS_LABELS: Record<string, string> = {
    DRAFT: "Upcoming",
    SCHEDULED: "Upcoming",
    ACTIVE: "Live",
    SOLD: "Sold",
    UNSOLD: "Unsold",
    PASSED: "Passed",
    WITHDRAWN: "Withdrawn",
}

type Filter = "with-phone" | "all"

// Super admin: for each lot of an auction, which operations user calls which phone bidder.
// Each operations user then sees their phone bidder for the lot on the Phone Console and bids for them.
export function PhoneAssignments() {
    const token = useAppSelector((state) => state.auth.accessToken)
    const [auctionUuid, setAuctionUuid] = useState<string | null>(null)
    const [data, setData] = useState<PhoneAssignmentsData | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [reload, setReload] = useState(0)
    const [filter, setFilter] = useState<Filter>("with-phone")
    const [search, setSearch] = useState("")
    const [bulkOpen, setBulkOpen] = useState(false)
    // loading until the read for the current auction + reload has come back
    const requestKey = `${auctionUuid ?? ""}|${reload}`
    const [loadedKey, setLoadedKey] = useState<string | null>(null)
    const loading = loadedKey !== requestKey

    useEffect(() => {
        if (!token) return
        let cancelled = false
        getPhoneAssignments(auctionUuid, token)
            .then((result) => {
                if (cancelled) return
                setData(result)
                setError(null)
            })
            .catch((err) => !cancelled && setError(getErrorMessage(err, "Could not load the phone assignments")))
            .finally(() => !cancelled && setLoadedKey(requestKey))
        return () => {
            cancelled = true
        }
    }, [token, auctionUuid, reload, requestKey])

    const refresh = () => setReload((n) => n + 1)

    if (!data) {
        return error ? (
            <PanelMessage>
                <span className="text-red-600">{error}</span>
                <Button type="button" variant="outline" className="ml-3 h-8 text-xs" onClick={refresh}>
                    Retry
                </Button>
            </PanelMessage>
        ) : (
            <div className="h-80 animate-pulse rounded-lg bg-slate-100" />
        )
    }

    if (!data.auction) {
        return <PanelMessage>There are no upcoming or running auctions to assign phone bidders for.</PanelMessage>
    }

    const q = search.trim().replace(/^#/, "").toLowerCase()
    const lots = data.lots.filter(
        (lot) =>
            (filter === "all" || lot.phoneBidders.length > 0 || lot.assignments.length > 0) &&
            (!q ||
                lot.itemNumber.toLowerCase().startsWith(q) ||
                lot.title.toLowerCase().includes(q) ||
                lot.artistName?.toLowerCase().includes(q) ||
                lot.phoneBidders.some((b) => b.paddle.toLowerCase().startsWith(q) || b.name?.toLowerCase().includes(q)))
    )
    const assignedCount = data.lots.reduce((sum, lot) => sum + lot.assignments.length, 0)
    const withPhone = data.lots.filter((lot) => lot.phoneBidders.length > 0).length
    const activeOperators = data.operators.filter((op) => op.active)

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <label className="text-[12px] font-semibold text-[#414141]">Auction</label>
                <Select value={data.auction.uuid} onValueChange={(value) => value && setAuctionUuid(value)}>
                    <SelectTrigger className="h-9 w-full max-w-md text-[13px]">
                        <SelectValue>{data.auction.title}</SelectValue>
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                        {data.auctions.map((auction) => (
                            <SelectItem key={auction.uuid} value={auction.uuid} className="text-[13px]">
                                <span className="max-w-64 truncate">{auction.title}</span>
                                <span className="text-[11px] text-slate-500">
                                    {AUCTION_STATUS_LABELS[auction.status] ?? auction.status} · {day.format(new Date(auction.startTime))}
                                </span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                <span className="ml-auto flex flex-wrap gap-2 text-[12px] text-slate-600">
                    <Stat label="Lots with phone bidders" value={`${withPhone} / ${data.lots.length}`} />
                    <Stat label="Assignments" value={String(assignedCount)} />
                    <Stat label="Operations users" value={String(activeOperators.length)} />
                </span>
            </div>

            {data.operators.length === 0 && (
                <p className="rounded-md bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800">
                    There are no Operations users yet. Give a team member the Operations role on Settings → Team to assign phone bidders
                    to them.
                </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full max-w-sm">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                        placeholder="Lot number, title, paddle or bidder"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="h-9 bg-white pl-9 text-[13px]"
                    />
                </div>
                <div role="tablist" className="flex gap-1 rounded-md bg-slate-100 p-0.5 text-[12px]">
                    {(
                        [
                            ["with-phone", "Lots with phone bidders"],
                            ["all", "All lots"],
                        ] as const
                    ).map(([value, label]) => (
                        <button
                            key={value}
                            type="button"
                            role="tab"
                            aria-selected={filter === value}
                            onClick={() => setFilter(value)}
                            className={cn(
                                "cursor-pointer rounded px-2.5 py-1 font-medium transition-colors",
                                filter === value ? "bg-white text-[#414141] shadow-sm" : "text-slate-500 hover:text-[#414141]"
                            )}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <Button
                    type="button"
                    variant="outline"
                    className="ml-auto h-9 gap-1.5 px-3 text-[12px]"
                    disabled={data.lots.length === 0}
                    onClick={() => downloadAssignmentsCsv(data)}
                >
                    <Download className="h-3.5 w-3.5" />
                    Download CSV
                </Button>
                <Button
                    type="button"
                    className="h-9 gap-1.5 bg-[#7C3AED] px-3 text-[12px] text-white hover:bg-[#7C3AED]/90"
                    disabled={activeOperators.length === 0 || (withPhone === 0 && assignedCount === 0)}
                    onClick={() => setBulkOpen(true)}
                >
                    <Layers className="h-3.5 w-3.5" />
                    Bulk assign / remove
                </Button>
            </div>

            <BulkAssignDialog
                open={bulkOpen}
                onOpenChange={setBulkOpen}
                lots={data.lots}
                operators={activeOperators}
                token={token}
                onDone={refresh}
            />

            {lots.length === 0 ? (
                <PanelMessage>
                    {filter === "with-phone" && !q
                        ? "No lot in this auction has a verified phone bidder yet. Mark bidders as phone bidders on their user page and verify them for the lots."
                        : "No lots match."}
                </PanelMessage>
            ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                    <table className="w-full min-w-225 text-left text-[12px]">
                        <thead className="bg-[#F6F6F7] text-[11px] font-semibold text-slate-700">
                            <tr>
                                <th className="px-4 py-2.5">Lot</th>
                                <th className="px-3 py-2.5">Phone bidders</th>
                                <th className="px-3 py-2.5">Assigned (Operations → Phone bidder)</th>
                                <th className="px-4 py-2.5">Assign</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 align-top text-slate-700">
                            {lots.map((lot) => (
                                <LotRow key={lot.uuid} lot={lot} operators={activeOperators} token={token} onChanged={refresh} />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    )
}

const csvCell = (value: string | number | null | undefined) => {
    let text = value == null ? "" : String(value)
    // stop a spreadsheet reading a name like "=SUM(…)" as a formula
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const slugify = (text: string) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "auction"

const csvTime = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DASHBOARD_TIME_ZONE,
})

// the whole auction, lot by lot: one row per phone bidder on the lot with the Operations user calling them
// (lots without phone bidders get one empty row, so every lot is listed)
function downloadAssignmentsCsv(data: PhoneAssignmentsData) {
    if (!data.auction) return
    const emailOf = new Map(data.operators.map((op) => [op.uuid, op.email]))
    const header = [
        "Lot #",
        "Artist",
        "Title",
        "Lot status",
        "Paddle",
        "Phone bidder",
        "Interested in lot",
        "Operations user",
        "Operations email",
        "Assigned by",
        "Assigned at",
        "Assignment status",
    ]
    const rows: (string | null)[][] = []
    for (const lot of data.lots) {
        const lotCells = [lot.itemNumber, lot.artistName, lot.title, LOT_STATUS_LABELS[lot.status] ?? lot.status]
        const lineOf = new Map(lot.assignments.map((a) => [a.bidder.uuid, a]))
        const listed = new Set<string | null>()
        const assignmentCells = (a: PhoneAssignmentLot["assignments"][number] | undefined) =>
            a
                ? [
                      a.operator.name ?? "Operations user",
                      emailOf.get(a.operator.uuid) ?? "",
                      a.assignedBy,
                      csvTime.format(new Date(a.updatedAt)),
                      a.problem ? `Problem: ${a.problem}` : "Assigned",
                  ]
                : ["", "", "", "", "Not assigned"]

        for (const b of lot.phoneBidders) {
            listed.add(b.uuid)
            rows.push([...lotCells, b.paddle, b.name, b.phoneInterest ? "Yes" : "No", ...assignmentCells(lineOf.get(b.uuid))])
        }
        // pairs whose bidder is no longer a verified phone bidder on the lot
        for (const a of lot.assignments) {
            if (listed.has(a.bidder.uuid)) continue
            rows.push([...lotCells, a.bidder.paddle, a.bidder.name, "", ...assignmentCells(a)])
        }
        if (lot.phoneBidders.length === 0 && lot.assignments.length === 0) {
            rows.push([...lotCells, "", "", "", "", "", "", "", "No phone bidders"])
        }
    }
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")

    // BOM so Excel reads names in UTF-8
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `${slugify(data.auction.title)}-phone-assignments.csv`
    link.click()
    URL.revokeObjectURL(url)
}

const Stat = ({ label, value }: { label: string; value: string }) => (
    <span className="rounded-full bg-slate-100 px-2.5 py-0.5">
        {label}: <span className="font-semibold text-[#414141]">{value}</span>
    </span>
)

function LotRow({
    lot,
    operators,
    token,
    onChanged,
}: {
    lot: PhoneAssignmentLot
    operators: PhoneAssignmentsData["operators"]
    token: string | null
    onChanged: () => void
}) {
    const [operatorUuid, setOperatorUuid] = useState<string | null>(null)
    const [bidderUuid, setBidderUuid] = useState<string | null>(null)
    const [busy, setBusy] = useState<string | null>(null) // "assign" or "<operator uuid>:<bidder uuid>" being removed

    // a phone bidder is on one line per lot; an operations user can have several bidders on it
    const lineOfBidder = new Map(lot.assignments.map((a) => [a.bidder.uuid, a]))
    const paddlesOf = (opUuid: string) =>
        lot.assignments.filter((a) => a.operator.uuid === opUuid).map((a) => `#${a.bidder.paddle}`)
    const operator = operators.find((op) => op.uuid === operatorUuid) ?? null
    const bidder = lot.phoneBidders.find((b) => b.uuid === bidderUuid) ?? null

    const assign = async () => {
        if (!operatorUuid || !bidderUuid) return
        setBusy("assign")
        try {
            const res = await assignPhoneBidder(lot.uuid, operatorUuid, bidderUuid, token)
            toast.success(res.message)
            setOperatorUuid(null)
            setBidderUuid(null)
            onChanged()
        } catch (err) {
            toast.error(getErrorMessage(err, "Couldn't assign the phone bidder"))
        } finally {
            setBusy(null)
        }
    }

    const remove = async (opUuid: string, removeBidderUuid: string | null) => {
        setBusy(`${opUuid}:${removeBidderUuid}`)
        try {
            const res = await removePhoneAssignment(lot.uuid, opUuid, token, removeBidderUuid)
            toast.success(res.message)
            onChanged()
        } catch (err) {
            toast.error(getErrorMessage(err, "Couldn't remove the assignment"))
        } finally {
            setBusy(null)
        }
    }

    return (
        <tr>
            <td className="w-64 px-4 py-3">
                <p className="flex items-center gap-2">
                    <span className="font-semibold text-[#7A3D5E]">Lot #{lot.itemNumber}</span>
                    <span
                        className={cn(
                            "rounded px-1.5 text-[10px] font-medium uppercase",
                            lot.status === "ACTIVE" ? "bg-[#E4F7F0] text-[#00865A]" : "bg-slate-100 text-slate-500"
                        )}
                    >
                        {LOT_STATUS_LABELS[lot.status] ?? lot.status}
                    </span>
                </p>
                <p className="truncate text-[13px] font-medium text-[#414141]" title={lot.artistName ?? lot.title}>
                    {lot.artistName || lot.title}
                </p>
                {lot.artistName && <p className="truncate text-[11px] text-slate-500">{lot.title}</p>}
            </td>

            <td className="w-56 px-3 py-3">
                {lot.phoneBidders.length === 0 ? (
                    <span className="text-slate-400">None verified</span>
                ) : (
                    <div className="flex flex-wrap gap-1">
                        {lot.phoneBidders.map((b) => (
                            <span
                                key={b.uuid}
                                title={[b.name, b.phoneInterest ? "Interested in this lot" : null].filter(Boolean).join(" · ")}
                                className={cn(
                                    "inline-flex items-center gap-0.5 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-semibold",
                                    lineOfBidder.has(b.uuid)
                                        ? "border-purple-500 bg-purple-100 text-purple-800"
                                        : "border-purple-200 bg-white text-purple-700"
                                )}
                            >
                                <Phone className="h-2.5 w-2.5" />#{b.paddle}
                                {b.phoneInterest && <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-purple-500" />}
                            </span>
                        ))}
                    </div>
                )}
            </td>

            <td className="px-3 py-3">
                {lot.assignments.length === 0 ? (
                    <span className="text-slate-400">Not assigned</span>
                ) : (
                    <ul className="flex flex-col gap-1.5">
                        {lot.assignments.map((a) => (
                            <li
                                key={`${a.operator.uuid}:${a.bidder.uuid}`}
                                className={`rounded-md border px-2 py-1 ${
                                    a.problem ? "border-amber-300 bg-amber-50" : "border-purple-200 bg-purple-50/60"
                                }`}
                                title={a.assignedBy ? `Assigned by ${a.assignedBy}` : undefined}
                            >
                              <div className="flex items-center gap-2">
                                <PhoneCall className={`h-3.5 w-3.5 shrink-0 ${a.problem ? "text-amber-600" : "text-purple-600"}`} />
                                <span className="truncate font-medium text-[#414141]">{a.operator.name ?? "Operations user"}</span>
                                <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                                <span className="truncate">
                                    <span className="font-semibold text-purple-700">#{a.bidder.paddle}</span>{" "}
                                    <span className="text-slate-600">{a.bidder.name}</span>
                                </span>
                                {(lot.canAssign || a.problem) && (
                                    <button
                                        type="button"
                                        aria-label={`Remove ${a.operator.name ?? "operator"}'s assignment`}
                                        disabled={busy !== null}
                                        onClick={() => remove(a.operator.uuid, a.bidder.uuid)}
                                        className="ml-auto cursor-pointer rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-default"
                                    >
                                        {busy === `${a.operator.uuid}:${a.bidder.uuid}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                                    </button>
                                )}
                              </div>
                              {/* a pair from before this page, or one that no longer holds — not used for phone bids */}
                              {a.problem && <p className="mt-0.5 pl-5.5 text-[11px] text-amber-700">{a.problem}</p>}
                            </li>
                        ))}
                    </ul>
                )}
            </td>

            <td className="w-90 px-4 py-3">
                {!lot.canAssign ? (
                    <span className="text-slate-400">Lot closed</span>
                ) : lot.phoneBidders.length === 0 ? (
                    <span className="text-slate-400">No phone bidders to assign</span>
                ) : (
                    <div className="flex flex-col gap-1.5">
                        <div className="flex gap-2">
                            <Select value={operatorUuid} onValueChange={(value) => setOperatorUuid(value)}>
                                <SelectTrigger className="h-8 min-w-0 flex-1 text-[12px]">
                                    <SelectValue>{operator ? operator.name ?? operator.email : "Operations user"}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                    {operators.map((op) => (
                                        <SelectItem key={op.uuid} value={op.uuid} className="text-[12px]">
                                            {op.name ?? op.email}
                                            {paddlesOf(op.uuid).length > 0 && (
                                                <span className="text-[10px] text-purple-600">· has {paddlesOf(op.uuid).join(", ")}</span>
                                            )}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <Select value={bidderUuid} onValueChange={(value) => setBidderUuid(value)}>
                                <SelectTrigger className="h-8 min-w-0 flex-1 text-[12px]">
                                    <SelectValue>{bidder ? `#${bidder.paddle} ${bidder.name ?? ""}` : "Phone bidder"}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                    {lot.phoneBidders.map((b) => {
                                        const taken = lineOfBidder.get(b.uuid)
                                        return (
                                            <SelectItem key={b.uuid} value={b.uuid} disabled={Boolean(taken)} className="text-[12px]">
                                                <span className="font-semibold text-purple-700">#{b.paddle}</span>
                                                <span>{b.name}</span>
                                                {taken && <span className="text-[10px] text-slate-500">· with {taken.operator.name}</span>}
                                            </SelectItem>
                                        )
                                    })}
                                </SelectContent>
                            </Select>
                            <Button
                                type="button"
                                className="h-8 bg-[#7C3AED] px-3 text-[12px] text-white hover:bg-[#7C3AED]/90"
                                disabled={!operatorUuid || !bidderUuid || busy !== null || lineOfBidder.has(bidderUuid)}
                                onClick={assign}
                            >
                                {busy === "assign" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Assign"}
                            </Button>
                        </div>
                        {operatorUuid && paddlesOf(operatorUuid).length > 0 && (
                            <p className="text-[10px] text-purple-700">
                                Adds to {operator?.name ?? "their"} {paddlesOf(operatorUuid).join(", ")} on this lot
                            </p>
                        )}
                    </div>
                )}
            </td>
        </tr>
    )
}
