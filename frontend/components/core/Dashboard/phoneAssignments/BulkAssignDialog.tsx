"use client"

import { useState } from "react"
import toast from "react-hot-toast"
import { Layers, Loader2, Phone } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getErrorMessage } from "@/lib/apiError"
import type { PhoneAssignmentLot, PhoneAssignments as PhoneAssignmentsData } from "@/lib/types/bidding.types"
import { cn } from "@/lib/utils"
import { assignPhoneBidder, removePhoneAssignment } from "@/services/operations/bidding.api"

type Mode = "assign" | "remove"

/** "any bidder" in remove mode */
const ANY = "__any__"

type LotState =
    /** can be ticked */
    | { kind: "open"; note: string | null; warn?: boolean }
    /** this operator already calls this bidder on the lot */
    | { kind: "done" }
    /** another operator already calls this bidder on the lot */
    | { kind: "taken"; by: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

// One operations user ↔ one phone bidder on many lots at once.
//   Assign: pick the pair, tick the lots, assign.
//   Remove: pick the operations user (and optionally one of their bidders), tick the lots, remove.
// Each lot goes through the usual per-lot call, so the server's checks apply to every one of them.
export function BulkAssignDialog({
    open,
    onOpenChange,
    lots,
    operators,
    token,
    onDone,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    lots: PhoneAssignmentLot[]
    operators: PhoneAssignmentsData["operators"]
    token: string | null
    onDone: () => void
}) {
    const [mode, setMode] = useState<Mode>("assign")
    const [operatorUuid, setOperatorUuid] = useState<string | null>(null)
    const [bidderUuid, setBidderUuid] = useState<string | null>(null)
    // lots the user un-ticked (everything open is ticked by default)
    const [unticked, setUnticked] = useState<Set<string>>(new Set())
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
    const busy = progress !== null

    // fresh form each time it opens
    const [wasOpen, setWasOpen] = useState(open)
    if (open !== wasOpen) {
        setWasOpen(open)
        if (open) {
            setMode("assign")
            setOperatorUuid(null)
            setBidderUuid(null)
            setUnticked(new Set())
            setProgress(null)
        }
    }

    const switchMode = (next: Mode) => {
        setMode(next)
        setBidderUuid(next === "remove" ? ANY : null)
        setUnticked(new Set())
    }

    const operator = operators.find((op) => op.uuid === operatorUuid) ?? null
    const operatorLabel = operator ? operator.name ?? operator.email : ""

    // assign: every phone bidder on the open lots, with how many lots they can be called on
    // remove: the bidders the picked operator calls, with how many lots
    const bidders = new Map<string, { uuid: string; paddle: string; name: string | null; lots: number }>()
    const count = (b: { uuid: string; paddle: string | null; name: string | null }) => {
        const entry = bidders.get(b.uuid) ?? { uuid: b.uuid, paddle: b.paddle ?? "?", name: b.name, lots: 0 }
        entry.lots += 1
        bidders.set(b.uuid, entry)
    }
    // the operator's lines that can be removed: on an open lot, or on any lot when they no longer hold (as on the table)
    const removableLines = (lot: PhoneAssignmentLot) =>
        lot.assignments.filter((a) => a.operator.uuid === operatorUuid && (lot.canAssign || a.problem))
    for (const lot of lots) {
        if (mode === "assign") {
            if (lot.canAssign) lot.phoneBidders.forEach(count)
        } else if (operatorUuid) {
            for (const line of removableLines(lot)) {
                if (line.bidder.uuid) count({ uuid: line.bidder.uuid, paddle: line.bidder.paddle, name: line.bidder.name })
            }
        }
    }
    // in remove mode: the lines a lot's tick removes (all of the operator's, or only the picked bidder's)
    const linesToRemove = (lot: PhoneAssignmentLot) =>
        removableLines(lot).filter((a) => bidderUuid === ANY || a.bidder.uuid === bidderUuid)
    const bidderList = [...bidders.values()].sort((a, b) => a.paddle.localeCompare(b.paddle, undefined, { numeric: true }))
    const bidder = bidderUuid && bidderUuid !== ANY ? bidders.get(bidderUuid) ?? null : null

    // the lots to pick from
    const candidates =
        mode === "assign"
            ? bidderUuid
                ? lots.filter((lot) => lot.canAssign && lot.phoneBidders.some((b) => b.uuid === bidderUuid))
                : []
            : operatorUuid
              ? lots.filter((lot) => linesToRemove(lot).length > 0)
              : []
    const stateOf = (lot: PhoneAssignmentLot): LotState => {
        if (mode === "remove") {
            const lines = linesToRemove(lot)
            const problem = lines.find((a) => a.problem)?.problem
            return {
                kind: "open",
                note: lines.map((a) => `#${a.bidder.paddle} ${a.bidder.name ?? ""}`.trim()).join(", ") + (problem ? ` · ${problem}` : ""),
            }
        }
        const line = lot.assignments.find((a) => a.bidder.uuid === bidderUuid)
        if (line && line.operator.uuid === operatorUuid) return { kind: "done" }
        if (line) return { kind: "taken", by: line.operator.name ?? "another Operations user" }
        // an operator can have several bidders on a lot: this one is added next to theirs
        const own = lot.assignments.filter((a) => a.operator.uuid === operatorUuid).map((a) => `#${a.bidder.paddle}`)
        return { kind: "open", note: own.length ? `Adds to ${own.join(", ")} on this lot` : null }
    }
    const ready = mode === "assign" ? Boolean(operatorUuid && bidderUuid) : Boolean(operatorUuid)
    const openLots = ready ? candidates.filter((lot) => stateOf(lot).kind === "open") : []
    const selected = openLots.filter((lot) => !unticked.has(lot.uuid))
    const assignBidderUuid = mode === "assign" ? bidderUuid : null
    const interestedOf = (lot: PhoneAssignmentLot) =>
        assignBidderUuid ? lot.phoneBidders.find((b) => b.uuid === assignBidderUuid)?.phoneInterest ?? false : false

    const toggle = (lotUuid: string, checked: boolean) =>
        setUnticked((prev) => {
            const next = new Set(prev)
            if (checked) next.delete(lotUuid)
            else next.add(lotUuid)
            return next
        })
    const selectOnly = (keep: (lot: PhoneAssignmentLot) => boolean) =>
        setUnticked(new Set(openLots.filter((lot) => !keep(lot)).map((lot) => lot.uuid)))

    const run = async () => {
        if (!operatorUuid || selected.length === 0) return
        if (mode === "assign" && !bidderUuid) return
        const failed: string[] = []
        setProgress({ done: 0, total: selected.length })
        for (const [index, lot] of selected.entries()) {
            try {
                if (mode === "assign") await assignPhoneBidder(lot.uuid, operatorUuid, bidderUuid!, token)
                else for (const line of linesToRemove(lot)) await removePhoneAssignment(lot.uuid, operatorUuid, token, line.bidder.uuid)
            } catch (err) {
                failed.push(`Lot #${lot.itemNumber}: ${getErrorMessage(err, mode === "assign" ? "couldn't assign" : "couldn't remove")}`)
            }
            setProgress({ done: index + 1, total: selected.length })
        }
        const ok = selected.length - failed.length
        if (ok > 0) {
            toast.success(
                mode === "assign"
                    ? `#${bidder?.paddle} assigned to ${operatorLabel} on ${plural(ok, "lot")}`
                    : `Removed ${operatorLabel}'s assignment on ${plural(ok, "lot")}`
            )
        }
        if (failed.length > 0) toast.error(failed.join("\n"), { duration: 8000 })
        setProgress(null)
        setUnticked(new Set())
        onDone()
        if (failed.length === 0) onOpenChange(false)
    }

    const removing = mode === "remove"
    const accent = removing ? "#DC2626" : "#7C3AED"

    return (
        <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
            <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-[17px] font-semibold text-[#414141]">
                        <Layers className="h-5 w-5" style={{ color: accent }} />
                        {removing ? "Bulk remove assignments" : "Bulk assign a phone bidder"}
                    </DialogTitle>
                    <DialogDescription>
                        {removing
                            ? "Take an Operations user off their phone bidders on several lots at once."
                            : "Give one Operations user the same phone bidder on several lots at once."}
                    </DialogDescription>
                </DialogHeader>

                <div role="tablist" className="flex w-fit gap-1 rounded-md bg-slate-100 p-0.5 text-[12px]">
                    {(
                        [
                            ["assign", "Assign"],
                            ["remove", "Remove"],
                        ] as const
                    ).map(([value, label]) => (
                        <button
                            key={value}
                            type="button"
                            role="tab"
                            aria-selected={mode === value}
                            disabled={busy}
                            onClick={() => switchMode(value)}
                            className={cn(
                                "cursor-pointer rounded px-3 py-1 font-medium transition-colors",
                                mode === value
                                    ? value === "remove"
                                        ? "bg-white text-red-600 shadow-sm"
                                        : "bg-white text-[#7C3AED] shadow-sm"
                                    : "text-slate-500 hover:text-[#414141]"
                            )}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-slate-600">Operations user</label>
                        <Select
                            value={operatorUuid}
                            onValueChange={(value) => {
                                setOperatorUuid(value)
                                if (removing) setBidderUuid(ANY)
                                setUnticked(new Set())
                            }}
                        >
                            <SelectTrigger className="h-9 w-full text-[13px]" disabled={busy}>
                                <SelectValue>{operator ? operatorLabel : "Pick a user"}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {operators.map((op) => (
                                    <SelectItem key={op.uuid} value={op.uuid} className="text-[13px]">
                                        {op.name ?? op.email}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-slate-600">Phone bidder</label>
                        <Select
                            value={bidderUuid}
                            onValueChange={(value) => {
                                setBidderUuid(value)
                                setUnticked(new Set())
                            }}
                        >
                            <SelectTrigger className="h-9 w-full text-[13px]" disabled={busy || (removing && !operatorUuid)}>
                                <SelectValue>
                                    {bidder ? `#${bidder.paddle} ${bidder.name ?? ""}` : bidderUuid === ANY ? "Any bidder" : "Pick a bidder"}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent className="max-h-72">
                                {removing && (
                                    <SelectItem value={ANY} className="text-[13px]">
                                        Any bidder
                                    </SelectItem>
                                )}
                                {bidderList.map((b) => (
                                    <SelectItem key={b.uuid} value={b.uuid} className="text-[13px]">
                                        <span className="font-semibold text-purple-700">#{b.paddle}</span>
                                        <span>{b.name}</span>
                                        <span className="text-[10px] text-slate-500">· {plural(b.lots, "lot")}</span>
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                {!ready ? (
                    <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-[12px] text-slate-500">
                        {removing
                            ? "Pick an Operations user to see the lots they're assigned on."
                            : "Pick an Operations user and a phone bidder to see the lots."}
                    </p>
                ) : candidates.length === 0 ? (
                    <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-[12px] text-slate-500">
                        {removing
                            ? `${operatorLabel} has no assignments on open lots${bidder ? ` with #${bidder.paddle}` : ""}.`
                            : "This bidder isn't a phone bidder on any open lot."}
                    </p>
                ) : (
                    <div className="grid gap-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-medium text-slate-600">
                                Lots · {selected.length} of {openLots.length} selected
                            </span>
                            {openLots.length > 0 && (
                                <span className="flex gap-2">
                                    <button type="button" disabled={busy} onClick={() => selectOnly(() => true)} className={cn("cursor-pointer hover:underline", removing ? "text-red-600" : "text-purple-700")}>
                                        All
                                    </button>
                                    {!removing && (
                                        <button type="button" disabled={busy} onClick={() => selectOnly(interestedOf)} className="cursor-pointer text-purple-700 hover:underline">
                                            Interested only
                                        </button>
                                    )}
                                    <button type="button" disabled={busy} onClick={() => selectOnly(() => false)} className="cursor-pointer text-slate-500 hover:underline">
                                        None
                                    </button>
                                </span>
                            )}
                        </div>
                        <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                            {candidates.map((lot) => {
                                const state = stateOf(lot)
                                const checked = state.kind === "open" && !unticked.has(lot.uuid)
                                return (
                                    <li key={lot.uuid}>
                                        <label
                                            className={cn(
                                                "flex items-start gap-2.5 px-3 py-2 text-[12px]",
                                                state.kind === "open"
                                                    ? removing
                                                        ? "cursor-pointer hover:bg-red-50/50"
                                                        : "cursor-pointer hover:bg-purple-50/50"
                                                    : "opacity-60"
                                            )}
                                        >
                                            <Checkbox
                                                className={cn(
                                                    "mt-0.5",
                                                    removing
                                                        ? "data-checked:border-red-600 data-checked:bg-red-600"
                                                        : "data-checked:border-[#7C3AED] data-checked:bg-[#7C3AED]"
                                                )}
                                                checked={state.kind === "done" || checked}
                                                disabled={state.kind !== "open" || busy}
                                                onCheckedChange={(value) => toggle(lot.uuid, value)}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="flex items-center gap-1.5">
                                                    <span className="font-semibold text-[#7A3D5E]">Lot #{lot.itemNumber}</span>
                                                    <span className="truncate text-[#414141]">{lot.artistName || lot.title}</span>
                                                    {interestedOf(lot) && (
                                                        <span className="flex shrink-0 items-center gap-0.5 rounded bg-purple-100 px-1 text-[10px] font-medium text-purple-700">
                                                            <Phone className="h-2.5 w-2.5" />
                                                            interested
                                                        </span>
                                                    )}
                                                </span>
                                                {state.kind === "done" && <span className="text-[10px] text-emerald-700">Already assigned</span>}
                                                {state.kind === "taken" && <span className="text-[10px] text-slate-500">With {state.by}</span>}
                                                {state.kind === "open" && state.note && (
                                                    <span className={cn("block truncate text-[10px]", state.warn ? "text-amber-700" : "text-purple-700")}>
                                                        {state.note}
                                                    </span>
                                                )}
                                            </span>
                                        </label>
                                    </li>
                                )
                            })}
                        </ul>
                    </div>
                )}

                <DialogFooter>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        className="text-white hover:opacity-90"
                        style={{ backgroundColor: accent }}
                        disabled={busy || selected.length === 0}
                        onClick={run}
                    >
                        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                        {progress
                            ? `${removing ? "Removing" : "Assigning"} ${progress.done} / ${progress.total}…`
                            : `${removing ? "Remove from" : "Assign to"} ${plural(selected.length, "lot")}`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
