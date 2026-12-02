import { apiConnector } from "../apiConnector"
import { biddingEndPoints } from "../api"
import type {
    LotProxies,
    LotProxyBidder,
    LotProxyLadder,
    ProxyBidFilters,
    ProxyBidPage,
    ProxyBidSummary,
    ProxySettingsAuction,
    StaffProxyAuction,
} from "@/lib/types/proxyBid.types"

const {
    PROXY_BIDS_API,
    PROXY_BIDS_SUMMARY_API,
    PROXY_BIDS_EXPORT_API,
    LOT_PROXIES_API,
    PROXY_SETTINGS_API,
    PROXY_BIDDING_API,
    STAFF_PROXY_OPTIONS_API,
    LOT_PROXY_BIDDERS_API,
    STAFF_SET_PROXY_API,
} = biddingEndPoints

const authHeader = (token: string | null) => ({ Authorization: `Bearer ${token}` })

// drop empty filters so the URL stays readable
const toParams = (filters: ProxyBidFilters) =>
    Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined && value !== "" && value !== "all"))

export async function getProxyBids(token: string | null, filters: ProxyBidFilters & { page: number; limit: number }): Promise<ProxyBidPage> {
    const response = await apiConnector({ method: "GET", url: PROXY_BIDS_API, params: toParams(filters), header: authHeader(token) })
    return response.data.data
}

export async function getProxyBidSummary(token: string | null, auctionUuid?: string, lotUuid?: string): Promise<ProxyBidSummary> {
    const response = await apiConnector({
        method: "GET",
        url: PROXY_BIDS_SUMMARY_API,
        params: toParams({ auctionUuid, lotUuid }),
        header: authHeader(token),
    })
    return response.data.data
}

// upcoming and running auctions with their proxy on / off switch
export async function getProxySettings(token: string | null): Promise<ProxySettingsAuction[]> {
    const response = await apiConnector({ method: "GET", url: PROXY_SETTINGS_API, header: authHeader(token) })
    return response.data.data.auctions
}

export async function setProxyBidding(
    auctionUuid: string,
    enabled: boolean,
    token: string | null
): Promise<{ message: string; data: { uuid: string; proxyBiddingEnabled: boolean } }> {
    const response = await apiConnector({
        method: "PATCH",
        url: PROXY_BIDDING_API(auctionUuid),
        body: { enabled },
        header: authHeader(token),
    })
    return response.data
}

// one lot's proxy bids, strongest first (bid history, console)
export async function getLotProxies(lotUuid: string, token: string | null): Promise<LotProxies> {
    const response = await apiConnector({ method: "GET", url: LOT_PROXIES_API(lotUuid), header: authHeader(token) })
    return response.data.data
}

// super admin: auctions (scheduled, not live) with their unopened lots, for "Add proxy bid"
export async function getStaffProxyOptions(token: string | null): Promise<StaffProxyAuction[]> {
    const response = await apiConnector({ method: "GET", url: STAFF_PROXY_OPTIONS_API, header: authHeader(token) })
    return response.data.data.auctions
}

// super admin: bidders verified on a lot, with their paddle and any proxy they already hold
export async function getLotProxyBidders(
    lotUuid: string,
    token: string | null
): Promise<{ bidders: LotProxyBidder[]; ladder: LotProxyLadder }> {
    const response = await apiConnector({ method: "GET", url: LOT_PROXY_BIDDERS_API(lotUuid), header: authHeader(token) })
    const { bidders, ladder } = response.data.data
    return { bidders, ladder: ladder ?? { options: [], moreOptions: [] } }
}

// super admin: set or change a bidder's proxy (maximum) bid on a lot
export async function setProxyBidForBidder(
    lotUuid: string,
    bidderUuid: string,
    maxAmount: number,
    token: string | null
): Promise<{ message: string }> {
    const response = await apiConnector({
        method: "PUT",
        url: STAFF_SET_PROXY_API(lotUuid, bidderUuid),
        body: { maxAmount },
        header: authHeader(token),
    })
    return response.data
}

// CSV of the filtered proxy bids (newest 10,000), saved by the browser
export async function downloadProxyBids(
    token: string | null,
    filters: ProxyBidFilters,
    fileName = `proxy-bids-${new Date().toISOString().slice(0, 10)}.csv`
): Promise<void> {
    const response = await apiConnector<Blob>({
        method: "GET",
        url: PROXY_BIDS_EXPORT_API,
        params: toParams(filters),
        header: authHeader(token),
        responseType: "blob",
    })
    const url = URL.createObjectURL(response.data)
    const link = document.createElement("a")
    link.href = url
    link.download = fileName
    link.click()
    URL.revokeObjectURL(url)
}
