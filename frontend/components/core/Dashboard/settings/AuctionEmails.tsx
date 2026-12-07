"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import toast from "react-hot-toast"
import { CheckIcon, EyeIcon, FlaskConicalIcon, Loader2, MailIcon, SearchIcon, SendIcon, WifiIcon } from "lucide-react"

import RichTextEditor, { type MergeTag } from "@/components/common/RichTextEditor/RichTextEditor"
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
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useAppSelector } from "@/hooks/redux"
import { getErrorMessage } from "@/lib/apiError"
import { AUCTION_STATUS_LABELS } from "@/lib/constants/auctionStatus"
import type {
    AuctionEmailAudience,
    AuctionEmailAuction,
    AuctionEmailBanner,
    AuctionEmailDraft,
    AuctionEmailPreview,
    AuctionEmailRecipient,
    AuctionEmailSendResult,
    RecipientStatus,
} from "@/lib/types/auctionEmail.types"
import { cn } from "@/lib/utils"
import { isEmptyHtml } from "@/utils/sanitizeHtml"
import {
    getAuctionEmailAuctions,
    getAuctionEmailRecipients,
    previewAuctionEmail,
    sendAuctionEmail,
} from "@/services/operations/auctionEmail.api"
import { uploadEditorImage } from "@/services/operations/upload.api"

import { DASHBOARD_TIME_ZONE, PanelMessage, StatusPill, type PillTone } from "../home/dashboardUi"

const dateFmt = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: DASHBOARD_TIME_ZONE,
})

const STATUS_TONES: Record<string, PillTone> = {
    LIVE: "red",
    PAUSED: "amber",
    SCHEDULED: "green",
    PREVIEW: "green",
    DRAFT: "slate",
    ENDED: "slate",
    SETTLED: "slate",
    CANCELLED: "slate",
}

const RECIPIENT_TONES: Record<RecipientStatus, PillTone> = { APPROVED: "green", PENDING: "amber", REJECTED: "red", NOT_REGISTERED: "slate" }
const RECIPIENT_LABELS: Record<RecipientStatus, string> = {
    APPROVED: "Approved",
    PENDING: "Pending",
    REJECTED: "Rejected",
    NOT_REGISTERED: "Not registered",
}

type StatusFilter = "ALL" | RecipientStatus
const FILTERS: { value: StatusFilter; label: string }[] = [
    { value: "ALL", label: "All" },
    { value: "APPROVED", label: "Approved" },
    { value: "PENDING", label: "Pending" },
    { value: "REJECTED", label: "Rejected" },
    { value: "NOT_REGISTERED", label: "Not registered" },
]

const AUDIENCES: { value: AuctionEmailAudience; label: string; hint: string }[] = [
    {
        value: "all",
        label: "All users",
        hint: "Every user on the website, registered for this auction or not, including everyone added by an admin. Banned and deactivated accounts never get these emails.",
    },
    {
        value: "registered",
        label: "Registered for this auction",
        hint: "Only the bidders who clicked 'Register to Bid' on this auction. Banned registrations never get these emails.",
    },
]

const SUBJECT_MAX = 200
const HEADING_MAX = 120

// must match MERGE_TAGS in backend/src/mail/richText.js — filled in per bidder when sending
const MERGE_TAGS: MergeTag[] = [
    { token: "name", label: "Full name", description: "e.g. Asha Rao" },
    { token: "firstName", label: "First name", description: "e.g. Asha" },
    { token: "paddle", label: "Paddle number", description: "their paddle for this auction" },
    { token: "auction", label: "Auction name" },
    { token: "auctionDate", label: "Auction date", description: "e.g. 12 December 2026" },
    { token: "auctionDay", label: "Auction weekday", description: "e.g. Tuesday" },
    { token: "auctionTime", label: "Auction start time", description: "e.g. 7:30 PM IST" },
    { token: "auctionLink", label: "Auction link", description: "the auction's page on the website" },
]

const SITE_URL = "https://auction.akaraart.com/"

// the "24 hours to go" reminder — pre-filled so it only needs a check before sending; the
// {{tags}} take the picked auction's name, date and start time
const DEFAULT_MESSAGE = [
    "<p>Dear Patron,</p>",
    "<p>The {{auction}} goes live tomorrow evening. We look forward to your participation.</p>",
    "<h3>Auction Details</h3>",
    "<ul>",
    "<li><p><strong>Date:</strong> {{auctionDay}}, {{auctionDate}}</p></li>",
    "<li><p><strong>Time:</strong> {{auctionTime}} onwards</p></li>",
    "<li><p><strong>Format:</strong> Online Auction</p></li>",
    "</ul>",
    "<h3>How to Participate</h3>",
    "<p>The auction will follow a sequential, lot-by-lot format, with one lot open for bidding at a time. Each lot will close at the auctioneer’s discretion.</p>",
    "<p>A live video stream of the auctioneer will accompany the sale.</p>",
    "<p>Please ensure your registration and KYC verification are completed in advance. You must also click <strong>'Register to Bid'</strong> on the auction page to receive your paddle number and activate bidding.</p>",
    "<p><strong>Please note:</strong> Proxy bidding closes 24 hours before the auction.</p>",
    "<p>For assistance please contact:</p>",
    "<p>Sachin: <a href=\"tel:+919619100541\">+91 96191 00541</a><br>Rupal: <a href=\"tel:+919082692799\">+91 90826 92799</a><br>Akara: <a href=\"tel:+919820941300\">+91 98209 41300</a></p>",
    `<p><strong><a href="${SITE_URL}">VIEW AUCTION &amp; REGISTER TO BID</a></strong></p>`,
    "<p>We look forward to your participation.</p>",
    "<p>Warm regards,<br>Team Akara</p>",
].join("")

const DEFAULT_DRAFT: AuctionEmailDraft = {
    subject: "24 Hours to Go | {{auction}} – {{auctionDate}}",
    heading: "24 Hours to Go",
    message: DEFAULT_MESSAGE,
    // the message opens with "Dear Patron," itself
    greeting: false,
    banner: "24-hours",
}

// must match AUCTION_BANNERS in backend/src/mail/templates/auctionMessage.js; `image` is the
// same picture from frontend/public, for the thumbnail here
const AUCTION_EMAIL_BANNERS: { value: AuctionEmailBanner; label: string; image: string | null }[] = [
    { value: "24-hours", label: "24 Hours to Go", image: "/banners/banner_image_02.jpeg" },
    { value: "2-hours", label: "2 Hours to Go", image: "/banners/banner_image_01.jpeg" },
    { value: "registration", label: "Registrations Now Open", image: "/email/akara-registration-banner.jpg" },
    { value: "none", label: "No banner", image: null },
]

const personLabel = (p: AuctionEmailRecipient) => p.name || p.username || p.email

const initials = (p: AuctionEmailRecipient) =>
    personLabel(p)
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/**
 * Settings → Auction Emails: write a message and email it to the bidders registered for one
 * auction, e.g. a last-minute reminder before the sale opens. One email per bidder; every
 * email carries the "Important: Internet Connectivity" notice. Super admin only.
 */
export function AuctionEmails() {
    const token = useAppSelector((state) => state.auth.accessToken)

    const [auctions, setAuctions] = useState<AuctionEmailAuction[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [selectedUuid, setSelectedUuid] = useState<string | null>(null)
    // kept while switching auctions, so a half-written message isn't lost
    const [draft, setDraft] = useState<AuctionEmailDraft>(DEFAULT_DRAFT)
    // also kept while switching auctions
    const [audience, setAudience] = useState<AuctionEmailAudience>("all")

    useEffect(() => {
        if (!token) return
        let cancelled = false
        getAuctionEmailAuctions(token)
            .then((list) => {
                if (cancelled) return
                setAuctions(list)
                setSelectedUuid((current) => current ?? list[0]?.uuid ?? null)
            })
            .catch((err) => !cancelled && setError(getErrorMessage(err)))
        return () => {
            cancelled = true
        }
    }, [token])

    if (!auctions) {
        return (
            <PanelMessage>
                {error ?? (
                    <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Loading auctions…
                    </>
                )}
            </PanelMessage>
        )
    }

    if (auctions.length === 0) return <PanelMessage>No auctions yet.</PanelMessage>

    const selected = auctions.find((a) => a.uuid === selectedUuid) ?? null

    return (
        <div className="grid items-start gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
            {/* ───────── AUCTIONS ───────── */}
            <section className="rounded-xl bg-[#F6F6F7] p-4 md:p-5">
                <div className="mb-3">
                    <h2 className="text-[15px] font-semibold text-slate-900">Auctions</h2>
                    <p className="text-[12px] text-[#62666F]">Pick the auction whose registered bidders should get the email.</p>
                </div>
                <div className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                    {auctions.map((auction) => {
                        const active = auction.uuid === selectedUuid
                        return (
                            <button
                                key={auction.uuid}
                                type="button"
                                onClick={() => setSelectedUuid(auction.uuid)}
                                aria-current={active || undefined}
                                className={cn(
                                    "flex w-full items-center gap-3 px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
                                    active ? "bg-[#F6E9EF]/60" : "hover:bg-slate-50"
                                )}
                            >
                                {auction.imageUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={auction.imageUrl} alt="" className="size-10 shrink-0 rounded-md bg-slate-100 object-cover" />
                                ) : (
                                    <span className="size-10 shrink-0 rounded-md bg-slate-100" />
                                )}
                                <span className="min-w-0">
                                    <span className="block truncate text-[13px] font-semibold text-slate-900">{auction.title}</span>
                                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8A8D94]">
                                        <StatusPill tone={STATUS_TONES[auction.status] ?? "slate"}>
                                            {AUCTION_STATUS_LABELS[auction.status] ?? auction.status}
                                        </StatusPill>
                                        {plural(auction.registeredCount, "registered bidder")}
                                    </span>
                                </span>
                            </button>
                        )
                    })}
                </div>
            </section>

            {/* ───────── COMPOSE + RECIPIENTS ───────── */}
            {selected ? (
                <AuctionComposer
                    // a fresh list (picks, filters, last result) for each auction and audience
                    key={`${selected.uuid}:${audience}`}
                    auction={selected}
                    token={token}
                    draft={draft}
                    onDraftChange={setDraft}
                    audience={audience}
                    onAudienceChange={setAudience}
                />
            ) : (
                <PanelMessage>Pick an auction to email its bidders.</PanelMessage>
            )}
        </div>
    )
}

function AuctionComposer({
    auction,
    token,
    draft,
    onDraftChange,
    audience,
    onAudienceChange,
}: {
    auction: AuctionEmailAuction
    token: string | null
    draft: AuctionEmailDraft
    onDraftChange: (draft: AuctionEmailDraft) => void
    audience: AuctionEmailAudience
    onAudienceChange: (audience: AuctionEmailAudience) => void
}) {
    const [recipients, setRecipients] = useState<AuctionEmailRecipient[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [picked, setPicked] = useState<Set<string>>(new Set())
    const [query, setQuery] = useState("")
    const [filter, setFilter] = useState<StatusFilter>("ALL")
    const [sending, setSending] = useState<"test" | "send" | null>(null)
    const [confirmOpen, setConfirmOpen] = useState(false)
    const [result, setResult] = useState<AuctionEmailSendResult | null>(null)

    useEffect(() => {
        let cancelled = false
        getAuctionEmailRecipients(token, auction.uuid, audience)
            .then((data) => {
                if (cancelled) return
                setRecipients(data.recipients)
                // everyone in the list is picked to start with — the reminder goes to all of them
                setPicked(new Set(data.recipients.map((r) => r.uuid)))
            })
            .catch((err) => !cancelled && setError(getErrorMessage(err)))
        return () => {
            cancelled = true
        }
    }, [token, auction.uuid, audience])

    const who = (n: number) => (audience === "all" ? `${n} ${n === 1 ? "person" : "people"}` : plural(n, "bidder"))

    const visible = useMemo(() => {
        const q = query.trim().toLowerCase()
        return (recipients ?? []).filter(
            (r) =>
                (filter === "ALL" || r.status === filter) &&
                (!q || [r.name, r.username, r.email, r.phone, r.paddleNumber].some((v) => v?.toLowerCase().includes(q)))
        )
    }, [recipients, query, filter])

    const allVisiblePicked = visible.length > 0 && visible.every((r) => picked.has(r.uuid))

    const togglePick = (uuid: string) =>
        setPicked((current) => {
            const next = new Set(current)
            if (next.has(uuid)) next.delete(uuid)
            else next.add(uuid)
            return next
        })

    const toggleVisible = () =>
        setPicked((current) => {
            const next = new Set(current)
            for (const r of visible) {
                if (allVisiblePicked) next.delete(r.uuid)
                else next.add(r.uuid)
            }
            return next
        })

    const set = (field: "subject" | "heading" | "message") => (value: string) => onDraftChange({ ...draft, [field]: value })

    const draftReady = draft.subject.trim().length > 0 && !isEmptyHtml(draft.message)

    const [preview, setPreview] = useState<AuctionEmailPreview | null>(null)
    const [previewing, setPreviewing] = useState(false)

    const uploadImage = useCallback((file: File) => uploadEditorImage(file, token), [token])

    const openPreview = async () => {
        setPreviewing(true)
        try {
            setPreview(await previewAuctionEmail(token, auction.uuid, draft, [...picked], audience))
        } catch (err) {
            toast.error(getErrorMessage(err))
        } finally {
            setPreviewing(false)
        }
    }

    const send = async (test: boolean) => {
        setSending(test ? "test" : "send")
        setResult(null)
        try {
            const outcome = await sendAuctionEmail(token, auction.uuid, draft, { test, audience, userUuids: test ? [] : [...picked] })
            if (outcome.failed.length) toast.error(outcome.message)
            else toast.success(outcome.message)
            if (!test) setResult(outcome)
        } catch (err) {
            toast.error(getErrorMessage(err))
        } finally {
            setSending(null)
        }
    }

    return (
        <section className="space-y-4">
            {/* summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="truncate text-[16px] font-semibold text-slate-900">{auction.title}</p>
                <p className="mt-0.5 text-[12px] text-[#8A8D94]">
                    {AUCTION_STATUS_LABELS[auction.status] ?? auction.status} · starts {dateFmt.format(new Date(auction.startTime))} ·{" "}
                    {plural(auction.registeredCount, "registered bidder")} ({auction.approvedCount} approved)
                </p>
            </div>

            {/* compose */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 md:p-5">
                <h3 className="text-[15px] font-semibold text-slate-900">Message</h3>
                <p className="text-[12px] text-[#62666F]">
                    Each bidder gets their own email. Use <span className="font-medium">Insert field</span> to add their name, paddle number or the
                    auction&apos;s link — you can also type fields like <code className="text-[11px]">{"{{firstName}}"}</code> into the subject and heading.
                </p>

                <div className="mt-4 space-y-3">
                    <div>
                        <span className="mb-1 block text-[12px] font-medium text-slate-900">Banner</span>
                        <div className="grid grid-cols-2 gap-2 md:grid-cols-4" role="radiogroup" aria-label="Banner">
                            {AUCTION_EMAIL_BANNERS.map((b) => (
                                <button
                                    key={b.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={draft.banner === b.value}
                                    onClick={() => onDraftChange({ ...draft, banner: b.value })}
                                    className={cn(
                                        "overflow-hidden rounded-lg border bg-white text-left transition-colors",
                                        draft.banner === b.value ? "border-[#7B2D52] ring-2 ring-[#7B2D52]/30" : "border-slate-200 hover:border-slate-300"
                                    )}
                                >
                                    {b.image ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={b.image} alt="" className="aspect-[16/9] w-full object-cover" />
                                    ) : (
                                        <div className="flex aspect-[16/9] w-full items-center justify-center bg-[#F6F6F7] text-[11px] text-[#8A8D94]">
                                            Logo only
                                        </div>
                                    )}
                                    <span className="flex items-center gap-1 px-2 py-1.5 text-[12px] text-slate-900">
                                        {draft.banner === b.value && <CheckIcon className="size-3.5 text-[#7B2D52]" />}
                                        {b.label}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                    <Field label="Subject" count={draft.subject.length} max={SUBJECT_MAX}>
                        <Input
                            value={draft.subject}
                            onChange={(e) => set("subject")(e.target.value)}
                            maxLength={SUBJECT_MAX}
                            placeholder="e.g. The Fine Art Sale opens in one hour"
                            className="h-9"
                        />
                    </Field>
                    <Field label="Heading (optional)" hint="Shown large at the top of the email. Defaults to the auction's name." count={draft.heading.length} max={HEADING_MAX}>
                        <Input
                            value={draft.heading}
                            onChange={(e) => set("heading")(e.target.value)}
                            maxLength={HEADING_MAX}
                            placeholder={auction.title}
                            className="h-9"
                        />
                    </Field>
                    <div>
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[12px] font-medium text-slate-900">Message</span>
                            <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[#62666F]">
                                <Switch
                                    checked={draft.greeting}
                                    onCheckedChange={(greeting) => onDraftChange({ ...draft, greeting })}
                                    className="data-checked:bg-[#7B2D52]"
                                />
                                Start with &ldquo;Dear &lt;name&gt;,&rdquo;
                            </label>
                        </div>
                        <RichTextEditor
                            variant="email"
                            value={draft.message}
                            onChange={set("message")}
                            mergeTags={MERGE_TAGS}
                            onImageUpload={uploadImage}
                            placeholder={
                                draft.greeting
                                    ? "“Dear <name>,” is added for you — start straight with your message, e.g. The sale opens at 6 PM IST today…"
                                    : "Write your message — add a greeting with Insert field → First name…"
                            }
                        />
                    </div>
                </div>

                <div className="mt-4 flex gap-3 rounded-lg bg-[#F7F1E3] px-4 py-3 text-[12px] text-[#5c4a1e]">
                    <WifiIcon className="mt-0.5 size-4 shrink-0" />
                    <p>
                        Every email also includes the <span className="font-semibold">Important: Internet Connectivity</span> notice — a stable
                        connection is needed to bid, AKARA isn&apos;t responsible for bids lost to the bidder&apos;s connection, and a proxy bid or
                        phone bidding is suggested if theirs is unreliable.
                    </p>
                </div>
            </div>

            {/* recipients */}
            <div className="rounded-xl bg-[#F6F6F7] p-4 md:p-5">
                <div
                    className="mb-3 flex w-fit flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1"
                    role="group"
                    aria-label="Who gets the email"
                >
                    {AUDIENCES.map((a) => (
                        <button
                            key={a.value}
                            type="button"
                            onClick={() => onAudienceChange(a.value)}
                            aria-pressed={audience === a.value}
                            className={cn(
                                "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
                                audience === a.value ? "bg-[#7B2D52] text-white" : "text-[#62666F] hover:bg-slate-100"
                            )}
                        >
                            {a.label}
                        </button>
                    ))}
                </div>
                <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <h3 className="text-[15px] font-semibold text-slate-900">{audience === "all" ? "All users" : "Registered bidders"}</h3>
                        <p className="text-[12px] text-[#62666F]">
                            Everyone is picked to start with. {AUDIENCES.find((a) => a.value === audience)?.hint}
                        </p>
                    </div>
                    {recipients && (
                        <span className="font-mono text-[12px] text-[#8A8D94]">
                            {picked.size} / {recipients.length} picked
                        </span>
                    )}
                </div>

                {!recipients ? (
                    <PanelMessage>
                        {error ?? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                {audience === "all" ? "Loading users…" : "Loading bidders…"}
                            </>
                        )}
                    </PanelMessage>
                ) : recipients.length === 0 ? (
                    <PanelMessage>{audience === "all" ? "There are no users to email yet." : "Nobody has registered for this auction yet."}</PanelMessage>
                ) : (
                    <>
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                            <div className="relative min-w-48 flex-1">
                                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                                <Input
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    placeholder="Search name, email, phone or paddle…"
                                    maxLength={100}
                                    className="h-9 bg-white pl-9"
                                    aria-label="Search recipients"
                                />
                            </div>
                            <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1" role="group" aria-label="Filter by registration status">
                                {FILTERS.filter((f) => audience === "all" || f.value !== "NOT_REGISTERED").map((f) => (
                                    <button
                                        key={f.value}
                                        type="button"
                                        onClick={() => setFilter(f.value)}
                                        aria-pressed={filter === f.value}
                                        className={cn(
                                            "rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                                            filter === f.value ? "bg-[#7B2D52] text-white" : "text-[#62666F] hover:bg-slate-100"
                                        )}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                            <button
                                type="button"
                                onClick={toggleVisible}
                                disabled={!visible.length}
                                className="flex w-full items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2 text-left text-[12px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                                <Tick on={allVisiblePicked} />
                                {allVisiblePicked ? "Unpick" : "Pick"} {visible.length === recipients.length ? "everyone" : `these ${visible.length}`}
                            </button>
                            {visible.length === 0 ? (
                                <p className="px-4 py-6 text-center text-[13px] text-[#62666F]">Nobody matches.</p>
                            ) : (
                                <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
                                    {visible.map((person) => {
                                        const on = picked.has(person.uuid)
                                        return (
                                            <li key={person.uuid}>
                                                <button
                                                    type="button"
                                                    onClick={() => togglePick(person.uuid)}
                                                    aria-pressed={on}
                                                    className={cn(
                                                        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
                                                        on ? "bg-[#F6E9EF]/60" : "hover:bg-slate-50"
                                                    )}
                                                >
                                                    <Tick on={on} />
                                                    {person.avatarUrl ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img src={person.avatarUrl} alt="" className="size-8 shrink-0 rounded-full object-cover" />
                                                    ) : (
                                                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#491B3A] text-[11px] font-medium text-white">
                                                            {initials(person)}
                                                        </span>
                                                    )}
                                                    <span className="min-w-0 flex-1">
                                                        <span className="flex flex-wrap items-center gap-2">
                                                            <span className="truncate text-[13px] font-semibold text-slate-900">{personLabel(person)}</span>
                                                            {person.paddleNumber && <StatusPill tone="maroon">Paddle {person.paddleNumber}</StatusPill>}
                                                            <StatusPill tone={RECIPIENT_TONES[person.status]}>{RECIPIENT_LABELS[person.status]}</StatusPill>
                                                        </span>
                                                        <span className="block truncate text-[11px] text-[#8A8D94]">
                                                            {[person.email, person.emailVerified ? null : "email not verified", person.phone].filter(Boolean).join(" · ")}
                                                        </span>
                                                    </span>
                                                </button>
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </div>
                    </>
                )}
            </div>

            {/* last send's failures */}
            {result && result.failed.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-[12px] text-red-800">
                    <p className="font-semibold">
                        Sent to {who(result.sent)}; {result.failed.length} could not be sent:
                    </p>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5">
                        {result.failed.map((f) => (
                            <li key={f.uuid}>
                                {f.name || f.email} {f.email && f.name ? `(${f.email})` : ""} — {f.reason}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* actions */}
            <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="button" variant="outline" onClick={openPreview} disabled={!draftReady || previewing}>
                    {previewing ? <Loader2 className="size-3.5 animate-spin" /> : <EyeIcon className="size-3.5" />}
                    Preview
                </Button>
                <Button type="button" variant="outline" onClick={() => send(true)} disabled={!draftReady || sending !== null}>
                    {sending === "test" ? <Loader2 className="size-3.5 animate-spin" /> : <FlaskConicalIcon className="size-3.5" />}
                    Send test to me
                </Button>
                <Button
                    type="button"
                    onClick={() => setConfirmOpen(true)}
                    disabled={!draftReady || !picked.size || sending !== null}
                    className="bg-[#7B2D52] text-white hover:bg-[#7B2D52]/90"
                >
                    {sending === "send" ? <Loader2 className="size-3.5 animate-spin" /> : <SendIcon className="size-3.5" />}
                    {sending === "send" ? "Sending…" : picked.size ? `Send to ${who(picked.size)}` : "Send"}
                </Button>
            </div>

            <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
                <DialogContent className="flex max-h-[92vh] flex-col gap-3 sm:max-w-[720px]">
                    <DialogHeader>
                        <DialogTitle className="truncate">{preview?.subject}</DialogTitle>
                        <DialogDescription>
                            As{" "}
                            {preview?.previewFor.name || preview?.previewFor.email || "a bidder"}
                            {preview?.previewFor.paddleNumber ? ` (paddle ${preview.previewFor.paddleNumber})` : ""} will get it. Mail apps may differ
                            slightly — send yourself a test to check.
                        </DialogDescription>
                    </DialogHeader>
                    {preview && (
                        <iframe
                            title="Email preview"
                            srcDoc={preview.html}
                            // the server already cleaned it; no scripts may run here either way
                            sandbox="allow-popups allow-popups-to-escape-sandbox"
                            className="min-h-[60vh] w-full flex-1 rounded-lg border border-slate-200 bg-[#f5f5f3]"
                        />
                    )}
                </DialogContent>
            </Dialog>

            <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Email {who(picked.size)}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            &ldquo;{draft.subject.trim()}&rdquo; goes out now to {who(picked.size)}
                            {audience === "all" ? " (all users)" : <> registered for &ldquo;{auction.title}&rdquo;</>}. Emails can&apos;t be
                            recalled once sent — send yourself a test first if you haven&apos;t.
                            {picked.size > 500 && " A send this large takes a few minutes — keep this page open until it finishes."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                setConfirmOpen(false)
                                send(false)
                            }}
                            className="bg-[#7B2D52] text-white hover:bg-[#7B2D52]/90"
                        >
                            <MailIcon className="size-3.5" />
                            Send emails
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    )
}

function Field({ label, hint, count, max, children }: { label: string; hint?: string; count: number; max: number; children: React.ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1 flex items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-slate-900">{label}</span>
                <span className="font-mono text-[11px] text-[#8A8D94]">
                    {count}/{max}
                </span>
            </span>
            {children}
            {hint && <span className="mt-1 block text-[11px] text-[#8A8D94]">{hint}</span>}
        </label>
    )
}

function Tick({ on }: { on: boolean }) {
    return (
        <span
            className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded border",
                on ? "border-[#7B2D52] bg-[#7B2D52] text-white" : "border-slate-300 bg-white"
            )}
        >
            {on && <CheckIcon className="size-3" />}
        </span>
    )
}
