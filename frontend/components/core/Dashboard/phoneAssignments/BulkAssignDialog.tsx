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
import { assignPhoneBidder } from "@/services/operations/bidding.api"

type LotState =
    /** can be assigned (maybe replacing the operator's other bidder on that lot) */
    | { kind: "open"; replaces: string | null }
    /** this operator already calls this bidder on the lot */
    | { kind: "done" }
    /** another operator already calls this bidder on the lot */
    | { kind: "taken"; by: string }

// One operations user → one phone bidder, on many lots at once: pick the pair, tick the lots, assign.
// Each lot goes through the usual per-lot assignment, so the server's checks apply to every one of them.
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
            setOperatorUuid(null)
            setBidderUuid(null)
            setUnticked(new Set())
            setProgress(null)
        }
    }

    // every phone bidder on the open lots, with how many lots they can be called on
    const bidders = new Map<string, { uuid: string; paddle: string; name: string | null; lots: number }>()
    for (const lot of lots) {
        if (!lot.canAssign) continue
        for (const b of lot.phoneBidders) {
            const entry = bidders.get(b.uuid) ?? { uuid: b.uuid, paddle: b.paddle, name: b.name, lots: 0 }
            entry.lots += 1
            bidders.set(b.uuid, entry)
        }
    }
    const bidderList = [...bidders.values()].sort((a, b) => a.paddle.localeCompare(b.paddle, undefined, { numeric: true }))
    const operator = operators.find((op) => op.uuid === operatorUuid) ?? null
    const bidder = bidderUuid ? bidders.get(bidderUuid) ?? null : null

    // the lots this bidder is a verified phone bidder on, still open for assignment
    const candidates = bidderUuid
        ? lots.filter((lot) => lot.canAssign && lot.phoneBidders.some((b) => b.uuid === bidderUuid))
        : []
    const stateOf = (lot: PhoneAssignmentLot): LotState => {
        const line = lot.assignments.find((a) => a.bidder.uuid === bidderUuid)
        if (line && line.operator.uuid === operatorUuid) return { kind: "done" }
        if (line) return { kind: "taken", by: line.operator.name ?? "another Operations user" }
        const own = lot.assignments.find((a) => a.operator.uuid === operatorUuid)
        return { kind: "open", replaces: own ? own.bidder.paddle : null }
    }
    const openLots = operatorUuid ? candidates.filter((lot) => stateOf(lot).kind === "open") : []
    const selected = openLots.filter((lot) => !unticked.has(lot.uuid))
    const interestedOf = (lot: PhoneAssignmentLot) => lot.phoneBidders.find((b) => b.uuid === bidderUuid)?.phoneInterest ?? false

    const toggle = (lotUuid: string, checked: boolean) =>
        setUnticked((prev) => {
            const next = new Set(prev)
            if (checked) next.delete(lotUuid)
            else next.add(lotUuid)
            return next
        })
    const selectOnly = (keep: (lot: PhoneAssignmentLot) => boolean) =>
        setUnticked(new Set(openLots.filter((lot) => !keep(lot)).map((lot) => lot.uuid)))

    const assign = async () => {
        if (!operatorUuid || !bidderUuid || selected.length === 0) return
        const failed: string[] = []
        setProgress({ done: 0, total: selected.length })
        for (const [index, lot] of selected.entries()) {
            try {
                await assignPhoneBidder(lot.uuid, operatorUuid, bidderUuid, token)
            } catch (err) {
                failed.push(`Lot #${lot.itemNumber}: ${getErrorMessage(err, "couldn't assign")}`)
            }
            setProgress({ done: index + 1, total: selected.length })
        }
        const assigned = selected.length - failed.length
        if (assigned > 0) {
            toast.success(
                `#${bidder?.paddle} assigned to ${operator?.name ?? operator?.email} on ${assigned} lot${assigned === 1 ? "" : "s"}`
            )
        }
        if (failed.length > 0) toast.error(failed.join("\n"), { duration: 8000 })
        setProgress(null)
        onDone()
        if (failed.length === 0) onOpenChange(false)
    }

    return (
        <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
            <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-[17px] font-semibold text-[#414141]">
                        <Layers className="h-5 w-5 text-[#7C3AED]" />
                        Bulk assign a phone bidder
                    </DialogTitle>
                    <DialogDescription>
                        Give one Operations user the same phone bidder on several lots at once.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-2 gap-2">
                    <div className="grid gap-1">
                        <label className="text-[11px] font-medium text-slate-600">Operations user</label>
                        <Select value={operatorUuid} onValueChange={(value) => { setOperatorUuid(value); setUnticked(new Set()) }}>
                            <SelectTrigger className="h-9 w-full text-[13px]" disabled={busy}>
                                <SelectValue>{operator ? operator.name ?? operator.email : "Pick a user"}</SelectValue>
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
                        <Select value={bidderUuid} onValueChange={(value) => { setBidderUuid(value); setUnticked(new Set()) }}>
                            <SelectTrigger className="h-9 w-full text-[13px]" disabled={busy}>
                                <SelectValue>{bidder ? `#${bidder.paddle} ${bidder.name ?? ""}` : "Pick a bidder"}</SelectValue>
                            </SelectTrigger>
                            <SelectContent className="max-h-72">
                                {bidderList.map((b) => (
                                    <SelectItem key={b.uuid} value={b.uuid} className="text-[13px]">
                                        <span className="font-semibold text-purple-700">#{b.paddle}</span>
                                        <span>{b.name}</span>
                                        <span className="text-[10px] text-slate-500">
                                            · {b.lots} lot{b.lots === 1 ? "" : "s"}
                                        </span>
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                {!operatorUuid || !bidderUuid ? (
                    <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-[12px] text-slate-500">
                        Pick an Operations user and a phone bidder to see the lots.
                    </p>
                ) : (
                    <div className="grid gap-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-medium text-slate-600">
                                Lots · {selected.length} of {openLots.length} selected
                            </span>
                            {openLots.length > 0 && (
                                <span className="flex gap-2">
                                    <button type="button" disabled={busy} onClick={() => selectOnly(() => true)} className="cursor-pointer text-purple-700 hover:underline">
                                        All
                                    </button>
                                    <button type="button" disabled={busy} onClick={() => selectOnly(interestedOf)} className="cursor-pointer text-purple-700 hover:underline">
                                        Interested only
                                    </button>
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
                                                state.kind === "open" ? "cursor-pointer hover:bg-purple-50/50" : "opacity-60"
                                            )}
                                        >
                                            <Checkbox
                                                className="mt-0.5 data-checked:border-[#7C3AED] data-checked:bg-[#7C3AED]"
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
                                                {state.kind === "open" && state.replaces && (
                                                    <span className="text-[10px] text-amber-700">Replaces #{state.replaces} on this lot</span>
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
                        className="bg-[#7C3AED] text-white hover:bg-[#7C3AED]/90"
                        disabled={busy || selected.length === 0}
                        onClick={assign}
                    >
                        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                        {progress
                            ? `Assigning ${progress.done} / ${progress.total}…`
                            : `Assign to ${selected.length} lot${selected.length === 1 ? "" : "s"}`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
