
const BASE_URL = process.env.NEXT_PUBLIC_AUTH_BASE_URL;



export const authEndPoints = {
    LOGIN_API: `${BASE_URL}/api/auth/login`,
    REGISTER_API: `${BASE_URL}/api/auth/register`,
    RESEND_OTP_API: `${BASE_URL}/api/auth/resend-otp`,
    VERIFY_OTP_API: `${BASE_URL}/api/auth/verify-otp`,
    VERIFY_PHONE_OTP_API: `${BASE_URL}/api/auth/verify-phone-otp`,
    RESEND_PHONE_OTP_API: `${BASE_URL}/api/auth/resend-phone-otp`,
    LOGOUT_API: `${BASE_URL}/api/auth/logout`,
    // forgot password → emailed 6-digit code → new password
    FORGOT_PASSWORD_API: `${BASE_URL}/api/auth/forgot-password`,
    VERIFY_RESET_OTP_API: `${BASE_URL}/api/auth/verify-reset-otp`,
    RESET_PASSWORD_API: `${BASE_URL}/api/auth/reset-password`,
    REFRESH_API: `${BASE_URL}/api/auth/refresh`,
    // Google Authenticator before the dashboard opens (dashboard roles)
    MFA_STATUS_API: `${BASE_URL}/api/auth/mfa/status`,
    MFA_SETUP_API: `${BASE_URL}/api/auth/mfa/setup`,
    MFA_VERIFY_API: `${BASE_URL}/api/auth/mfa/verify`,

}

export const auctionEndPoints = {
    CREATE_AUCTION_API: `${BASE_URL}/api/auction/create-auction`,
    GET_AUCTION_API: `${BASE_URL}/api/auction/getAuction`,
    GET_LOTS_BY_AUCTION: (auctionUuid: string) =>
        `${BASE_URL}/api/auction/getLots/${auctionUuid}/lots`,
    // Artworks — every lot of every auction (dashboard catalogue)
    ARTWORKS_API: `${BASE_URL}/api/auction/artworks`,
    ARTWORKS_SUMMARY_API: `${BASE_URL}/api/auction/artworks/summary`,
    ARTWORK_API: (lotUuid: string) => `${BASE_URL}/api/auction/artworks/${lotUuid}`,
    DELETE_AUCTION_API: (auctionUuid: string) =>
        `${BASE_URL}/api/auction/delete-auction/${auctionUuid}`,
    UPDATE_AUCTION_API: (auctionUuid: string) => `${BASE_URL}/api/auction/update-auction/${auctionUuid}`,
    CHANGE_AUCTION_STATUS_API: (auctionUuid: string) =>
        `${BASE_URL}/api/auction/change-status/${auctionUuid}`,
    GET_LIVE_AUCTIONS_API: `${BASE_URL}/api/auction/live`,
    GET_AUCTION_TIMELINE_API: `${BASE_URL}/api/auction/timeline`,
    GET_AUCTION_STATS_API: `${BASE_URL}/api/auction/stats`,
    GET_DASHBOARD_OVERVIEW_API: `${BASE_URL}/api/auction/dashboard/overview`,
    GET_DASHBOARD_CALENDAR_API: `${BASE_URL}/api/auction/dashboard/calendar`,
    GET_BID_HISTORY_AUCTIONS_API: `${BASE_URL}/api/auction/dashboard/bid-history`,
    GET_AUCTION_BID_HISTORY_API: (auctionUuid: string) => `${BASE_URL}/api/auction/dashboard/bid-history/${auctionUuid}`,
    GET_LOT_BID_HISTORY_API: (lotUuid: string) => `${BASE_URL}/api/auction/dashboard/bid-history/lots/${lotUuid}`,
    SET_LOT_LIVE_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}/live`,
    HAMMER_LOT_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}/hammer`,
    DELETE_LOT_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}`,
    GET_LOT_SUMMARY_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}/summary`,
    GET_LOT_BIDDERS_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}/bidders`,
    VERIFY_LOT_BIDDERS_API: (lotUuid: string) => `${BASE_URL}/api/auction/lots/${lotUuid}/bidders/verify`,

    // Auction registrations — POST/DELETE on the same URL add/remove existing users
    AUCTION_PARTICIPANTS_API: (auctionUuid: string) => `${BASE_URL}/api/auction/${auctionUuid}/participants`,
    PARTICIPANT_CANDIDATES_API: (auctionUuid: string) =>
        `${BASE_URL}/api/auction/${auctionUuid}/participants/candidates`,
    ADD_NEW_PARTICIPANT_API: (auctionUuid: string) => `${BASE_URL}/api/auction/${auctionUuid}/participants/new`,
    VERIFY_PARTICIPANTS_API: (auctionUuid: string) =>
        `${BASE_URL}/api/auction/${auctionUuid}/participants/verify`,
    PARTICIPANT_PHONE_LOTS_API: (auctionUuid: string, userUuid: string) =>
        `${BASE_URL}/api/auction/${auctionUuid}/participants/${userUuid}/phone-lots`,
};

// storefront — no login needed, except to register
export const publicAuctionEndPoints = {
    GET_PUBLIC_AUCTIONS_API: `${BASE_URL}/api/auction/public`,
    GET_FEATURED_AUCTION_API: `${BASE_URL}/api/auction/public/featured`,
    GET_PUBLIC_AUCTION_API: (auctionUuid: string) => `${BASE_URL}/api/auction/public/${auctionUuid}`,
    GET_PUBLIC_LOTS_API: (auctionUuid: string) => `${BASE_URL}/api/auction/public/${auctionUuid}/lots`,
    GET_PUBLIC_LOT_API: (auctionUuid: string, lotUuid: string) =>
        `${BASE_URL}/api/auction/public/${auctionUuid}/lots/${lotUuid}`,
    // staff only: the same lot page for a sale that isn't public (drafts, invite-only)
    GET_LOT_PREVIEW_API: (auctionUuid: string, lotUuid: string) =>
        `${BASE_URL}/api/auction/dashboard/preview/${auctionUuid}/lots/${lotUuid}`,
    REGISTER_FOR_AUCTION_API: (auctionUuid: string) => `${BASE_URL}/api/auction/${auctionUuid}/register`,
};

// live bidding — bidders (verified on the lot) and the dashboard's activity panel
export const biddingEndPoints = {
    MY_LOT_STANDING_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/me`,
    PLACE_BID_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/bids`,
    SET_PROXY_BID_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/proxy`,
    AUCTION_ACTIVITY_API: (auctionUuid: string) => `${BASE_URL}/api/bidding/auctions/${auctionUuid}/activity`,
    // auctioneer console
    AUCTION_CONSOLE_API: (auctionUuid: string) => `${BASE_URL}/api/bidding/auctions/${auctionUuid}/console`,
    FLOOR_BID_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/floor-bids`,
    // hammer step 1: place the lot's proxy bids
    EXECUTE_PROXIES_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/execute-proxies`,
    LOT_CALLOUT_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/callouts`,
    // phone bidding console (operations / super admin)
    // phone assignments (super admin): operations user → phone bidder, lot by lot
    PHONE_ASSIGNMENTS_API: `${BASE_URL}/api/bidding/phone-assignments`,
    LOT_PHONE_ASSIGNMENTS_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/phone-assignments`,
    PHONE_CONSOLE_API: (auctionUuid: string) => `${BASE_URL}/api/bidding/auctions/${auctionUuid}/phone-console`,
    PHONE_CONSOLE_LOT_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/phone-console`,
    PHONE_BID_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/phone-bids`,
    // proxy bids page (super admin / admin)
    PROXY_BIDS_API: `${BASE_URL}/api/bidding/proxy-bids`,
    PROXY_BIDS_SUMMARY_API: `${BASE_URL}/api/bidding/proxy-bids/summary`,
    PROXY_BIDS_EXPORT_API: `${BASE_URL}/api/bidding/proxy-bids/export`,
    // per-auction proxy on / off switch (super admin / admin / operations)
    PROXY_SETTINGS_API: `${BASE_URL}/api/bidding/proxy-bids/settings`,
    PROXY_BIDDING_API: (auctionUuid: string) => `${BASE_URL}/api/bidding/auctions/${auctionUuid}/proxy-bidding`,
    // one lot's proxy bids (bid history, console)
    LOT_PROXIES_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/proxies`,
    // super admin: add / change a bidder's proxy before the auction goes live
    STAFF_PROXY_OPTIONS_API: `${BASE_URL}/api/bidding/proxy-bids/staff-options`,
    LOT_PROXY_BIDDERS_API: (lotUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/proxy-bidders`,
    STAFF_SET_PROXY_API: (lotUuid: string, bidderUuid: string) => `${BASE_URL}/api/bidding/lots/${lotUuid}/proxy-bids/${bidderUuid}`,
};

// live video (LiveKit) — viewers watch (login optional); the dashboard studio goes live and moderates
export const liveStreamEndPoints = {
    VIEWER_TOKEN_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/token`,
    WATCH_ACCESS_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/access`,
    HOST_TOKEN_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/host-token`,
    ON_AIR_API: `${BASE_URL}/api/live/on-air`,
    LIVE_USERS_API: `${BASE_URL}/api/live/live-users`,
    LIVE_USERS_DETAIL_API: `${BASE_URL}/api/live/live-users/detail`,
    LIVE_USERS_EXPORT_API: `${BASE_URL}/api/live/live-users/export`,
    ANNOUNCE_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/announce`,
    REMOVE_VIEWER_API: (auctionUuid: string, identity: string) =>
        `${BASE_URL}/api/live/${auctionUuid}/viewers/${encodeURIComponent(identity)}/remove`,
    BANS_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/bans`,
    WATCHERS_API: (auctionUuid: string) => `${BASE_URL}/api/live/${auctionUuid}/watchers`,
    UNBAN_API: (auctionUuid: string, identity: string) =>
        `${BASE_URL}/api/live/${auctionUuid}/bans/${encodeURIComponent(identity)}`,
};

// Socket.IO is served by the same backend
export const SOCKET_URL = BASE_URL;

// server clock (epoch ms) — see lib/serverClock.ts
export const TIME_API = `${BASE_URL}/api/time`;


export const categoryEndPoints = {
    GET_ALL_CATEGORIES_API: `${BASE_URL}/api/category/get-all-category`,

    GET_CATEGORY_SUBCATEGORIES_API: (uuid: string) =>
        `${BASE_URL}/api/category/get-category/${uuid}/subcategories`,
};

export const currencyEndPoints = {
    GET_CURRENCIES_API: `${BASE_URL}/api/currency`,
};

// public — the signup form uses these before the user has an account
export const locationEndPoints = {
    GET_COUNTRIES_API: `${BASE_URL}/api/location/countries`,
    GET_CITIES_API: (isoCode: string) => `${BASE_URL}/api/location/countries/${isoCode}/cities`,
};


export const userEndPoints = {
    GET_ALL_USERS_API: `${BASE_URL}/api/users/get-all-users`,
    GET_USER_STATS_API: `${BASE_URL}/api/users/stats`,
    GET_USER_BY_ID_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}`,
    UPLOAD_USER_KYC_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/kyc`,
    REVIEW_USER_KYC_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/kyc/review`,
    REQUEST_KYC_DOCUMENTS_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/kyc/request`,
    SET_KYC_STATUS_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/kyc/status`,
    SET_USER_ACTIVE_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/active`,
    UPDATE_USER_DETAILS_API: (uuid: string) => `${BASE_URL}/api/users/${uuid}/details`,

};

export const profileEndpoints = {
    GET_MY_PROFILE_API: `${BASE_URL}/api/users/me/profile`,
    UPDATE_MY_PROFILE_API: `${BASE_URL}/api/users/me/update-profile`,
    CHANGE_MY_PASSWORD_API: `${BASE_URL}/api/users/me/change-password`,
    GET_MY_REGISTRATIONS_API: `${BASE_URL}/api/users/me/registrations`,
    // GET to read, POST (multipart) to submit documents
    MY_KYC_API: `${BASE_URL}/api/users/me/kyc`,
    // GET the saved lots; POST / DELETE one lot by uuid
    MY_GALLERY_API: `${BASE_URL}/api/users/me/gallery`,
    MY_GALLERY_LOT_API: (lotUuid: string) => `${BASE_URL}/api/users/me/gallery/${lotUuid}`,
    // lots the user won
    MY_WINNINGS_API: `${BASE_URL}/api/users/me/winnings`,
}


// images placed inside rich-text fields (multipart, field "image")
export const uploadEndPoints = {
    EDITOR_IMAGE_API: `${BASE_URL}/api/image/editor-image`,
}

// Settings → Website — the home page hero's default images
export const websiteEndPoints = {
    // storefront (no login): active banners in display order
    HOME_BANNERS_API: `${BASE_URL}/api/website/home-banners`,
    // dashboard (super admin): every banner; POST to the plain URL uploads one (multipart, field "image")
    ALL_HOME_BANNERS_API: `${BASE_URL}/api/website/home-banners/all`,
    REORDER_HOME_BANNERS_API: `${BASE_URL}/api/website/home-banners/reorder`,
    HOME_BANNER_API: (uuid: string) => `${BASE_URL}/api/website/home-banners/${uuid}`,
    // PUT (multipart, field "image") adds / replaces one device's image; DELETE removes tablet / mobile
    HOME_BANNER_IMAGE_API: (uuid: string, device: string) => `${BASE_URL}/api/website/home-banners/${uuid}/images/${device}`,
}

export const adminEndPoints = {
    CREATE_USER_API: `${BASE_URL}/api/admin/create-user`,
    // Added Bidders page: bidder accounts a super admin created, with their auctions / paddles
    ADDED_BIDDERS_API: `${BASE_URL}/api/admin/added-bidders`,
    CHANGE_USER_ROLE_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/role`,
    CHANGE_USER_STATUS_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/status`,
    // PATCH { verified }: "Verified for lots" on the user page
    SET_USER_LOTS_VERIFIED_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/lots-verified`,
    SET_USER_PHONE_BIDDER_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/phone-bidder`,
    SET_USER_BIDDING_LIMIT_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/bidding-limit`,
    SET_USER_AUCTION_BIDDING_LIMIT_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/auction-bidding-limit`,
    // DELETE: lost / new phone — they set up Google Authenticator again
    RESET_USER_MFA_API: (uuid: string) => `${BASE_URL}/api/admin/${uuid}/mfa`,
    // Settings → Activity Logs (super admin only)
    ACTIVITY_LOGS_API: `${BASE_URL}/api/admin/activity-logs`,
    ACTIVITY_LOG_SUMMARY_API: `${BASE_URL}/api/admin/activity-logs/summary`,
    ACTIVITY_LOGS_EXPORT_API: `${BASE_URL}/api/admin/activity-logs/export`,
    // Settings → Blocked IPs (super admin only): GET lists, DELETE unblocks all
    IP_BLOCKS_API: `${BASE_URL}/api/admin/ip-blocks`,
    IP_BLOCK_API: (ip: string) => `${BASE_URL}/api/admin/ip-blocks/${encodeURIComponent(ip)}`,
    // Settings → OTP Limits (super admin only): GET lists, DELETE resets all
    OTP_LIMITS_API: `${BASE_URL}/api/admin/otp-limits`,
    OTP_LIMIT_API: (kind: string, subject: string) =>
        `${BASE_URL}/api/admin/otp-limits/${kind}/${encodeURIComponent(subject)}`,
    // Settings → Notifications (super admin only): GET lists, PATCH { key, enabled } flips one switch
    NOTIFICATION_SETTINGS_API: `${BASE_URL}/api/admin/notification-settings`,
    // Settings → Live Access (super admin only): GET auctions, PATCH { restricted } per auction,
    // and the bidders picked to see it while live (GET / POST { userUuids } / DELETE one)
    LIVE_ACCESS_API: `${BASE_URL}/api/admin/live-access`,
    LIVE_ACCESS_AUCTION_API: (auctionUuid: string) => `${BASE_URL}/api/admin/live-access/${auctionUuid}`,
    LIVE_ACCESS_VIEWERS_API: (auctionUuid: string) => `${BASE_URL}/api/admin/live-access/${auctionUuid}/viewers`,
    LIVE_ACCESS_VIEWER_API: (auctionUuid: string, userUuid: string) =>
        `${BASE_URL}/api/admin/live-access/${auctionUuid}/viewers/${userUuid}`,
    LIVE_ACCESS_CANDIDATES_API: (auctionUuid: string) => `${BASE_URL}/api/admin/live-access/${auctionUuid}/candidates`,
    // Settings → Auction Emails (super admin only): GET auctions, GET an auction's registered bidders,
    // POST { subject, heading, message, userUuids, test } emails them
    AUCTION_EMAILS_API: `${BASE_URL}/api/admin/auction-emails`,
    AUCTION_EMAIL_RECIPIENTS_API: (auctionUuid: string) => `${BASE_URL}/api/admin/auction-emails/${auctionUuid}/recipients`,
    AUCTION_EMAIL_PREVIEW_API: (auctionUuid: string) => `${BASE_URL}/api/admin/auction-emails/${auctionUuid}/preview`,
    AUCTION_EMAIL_SEND_API: (auctionUuid: string) => `${BASE_URL}/api/admin/auction-emails/${auctionUuid}/send`,
}