// roles allowed into /dashboard — BIDDER and USER are intentionally excluded
export const DASHBOARD_ROLES = ["SUPER_ADMIN", "ADMIN", "AUCTIONEER", "OPERATIONS"]

export const canAccessDashboard = (role: string | null | undefined) =>
    !!role && DASHBOARD_ROLES.includes(role)

// roles that run the floor: start / stop lots, enter floor bids, hammer
// (mirrors the lot /live, /hammer and /floor-bids routes in the backend)
export const LOT_CONTROL_ROLES = ["SUPER_ADMIN", "ADMIN", "AUCTIONEER"]

export const canControlLots = (role: string | null | undefined) =>
    !!role && LOT_CONTROL_ROLES.includes(role)

// roles that send auctioneer callouts to everyone watching — the auctioneer's own login does not see the panel
const CALLOUT_ROLES = ["SUPER_ADMIN", "ADMIN"]

export const canSendCallouts = (role: string | null | undefined) =>
    !!role && CALLOUT_ROLES.includes(role)

// the auctioneer (bidding console) and operations (phone console) work by paddle number only and never
// see who is behind a paddle; super admins and admins see every bidder's name, whatever the bid's source
const NAME_HIDDEN_ROLES = ["AUCTIONEER", "OPERATIONS"]

export const canSeeBidderNames = (role: string | null | undefined) =>
    !!role && !NAME_HIDDEN_ROLES.includes(role)

// roles that use the Phone Bidding Console: put a phone bidder on their line per lot and bid for them
// (mirrors PHONE_CONSOLE_ROLES in backend/src/routes/bidding.routes.js)
export const PHONE_CONSOLE_ROLES = ["SUPER_ADMIN", "OPERATIONS"]

export const canUsePhoneConsole = (role: string | null | undefined) =>
    !!role && PHONE_CONSOLE_ROLES.includes(role)

// must match changeRoleSchema in backend/src/validations/role.validation.js
export const ALL_ROLES = ["SUPER_ADMIN", "ADMIN", "OPERATIONS", "AUCTIONEER", "BIDDER", "USER"] as const

export type RoleName = (typeof ALL_ROLES)[number]

// must match MAX_SUPER_ADMINS in backend/src/services/admin.services.js
export const MAX_SUPER_ADMINS = 7

// the only account that sees every user (bidders and website users too) on Settings → Team;
// everyone else sees team members only
export const ALL_USERS_VIEWER_EMAIL = "harshvardhan@abcdesigns.in"

export const canSeeAllUsersOnTeam = (email: string | null | undefined) =>
    !!email && email.trim().toLowerCase() === ALL_USERS_VIEWER_EMAIL

export const ROLE_LABELS: Record<RoleName, string> = {
    SUPER_ADMIN: "Super Admin",
    ADMIN: "Admin",
    OPERATIONS: "Operations",
    AUCTIONEER: "Auctioneer",
    BIDDER: "Bidder",
    USER: "User",
}
