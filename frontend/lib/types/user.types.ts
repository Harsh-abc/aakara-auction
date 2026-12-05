import type { RoleName } from "@/lib/constants/roles";
import type { AddedBidderRegistration } from "@/lib/types/addedBidder.types";

export interface UserProfile {
    firstName: string | null;
    lastName: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    bio: string | null;
    dateOfBirth: string | null;
    gender: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    country: string | null;
    pincode: string | null;
    createdAt: string;
    updatedAt: string;
}

export type KycDocumentStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface UserKycDocument {
    id: string;
    documentType: DocumentType;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    fileSize: string;
    status: KycDocumentStatus;
    rejectionReason: string | null;
    verifiedAt: string | null;
    createdAt: string;
}

export interface UserKyc {
    kycType: KycType;
    status: string;
    submittedAt: string | null;
    verifiedAt: string | null;
    rejectedAt: string | null;
    rejectionReason: string | null;
    // the rest only come on GET /users/:uuid
    // documents staff asked the user for; each drops off once uploaded
    requestedDocuments?: DocumentType[];
    requestNote?: string | null;
    requestedAt?: string | null;
    // newest document of each type; every "OTHERS" document
    documents?: UserKycDocument[];
    // only on GET /users (list): each non-rejected document type on file
    uploadedDocumentTypes?: DocumentType[];
}

export interface User {
    uuid: string;
    username: string;
    email: string;
    phone: string | null;
    status: string;
    emailVerified: boolean;
    emailVerifiedAt: string | null;
    phoneVerified: boolean;
    phoneVerifiedAt: string | null;
    lastLoginAt: string | null;
    lastLoginIp: string | null;
    passwordChangedAt: string | null;
    failedLoginAttempts: number;
    lockedUntil: string | null;
    createdAt: string;
    updatedAt: string;
    role: { name: string };
    // only on GET /users/:uuid — who last set the role (e.g. made them a bidder) and when
    roleChangedAt?: string | null;
    roleChangedBy?: RoleChangedBy | null;
    // only on GET /users/:uuid — "Verified for lots" is on while lotsVerifiedAt is set
    lotsVerifiedAt?: string | null;
    lotsVerifiedBy?: RoleChangedBy | null;
    // "Phone bidder" is on while phoneBidderAt is set (purple paddles on the Bidders page); who set it only on GET /users/:uuid
    phoneBidderAt?: string | null;
    phoneBidderBy?: RoleChangedBy | null;
    // only on GET /users/:uuid — their budget in each auction (null = no limit): lots they win there are taken off it
    biddingLimit?: string | null;
    biddingLimitCurrency?: string | null;
    biddingLimitSetAt?: string | null;
    biddingLimitSetBy?: RoleChangedBy | null;
    /** sales still running or coming up that they're registered in: what's been won there and what's left of the limit */
    biddingLimitUsage?: BiddingLimitUsage[];
    profile: UserProfile | null;
    kyc: UserKyc | null;
    // only when the list is filtered by auction — the user's registration for it
    auctionParticipation?: UserAuctionParticipation | null;
    // only on the Bidders list without an auction filter — every auction they're registered for, with the paddle
    registrations?: AddedBidderRegistration[];
    // only with withProxies=true (CSV export) — proxy bids not withdrawn, newest auction first
    proxyBids?: { auctionTitle: string; itemNumber: string; maxAmount: string; currency: string | null }[];
    _count: { bids: number; auctionsWon: number; auctionParticipations: number; autoBids?: number };
}

export interface RoleChangedBy {
    uuid: string;
    username: string;
    profile: Pick<UserProfile, "firstName" | "lastName" | "displayName"> | null;
}

export interface Pagination {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}

export interface GetAllUsersParams {
    page?: number;
    limit?: number;
    search?: string;
    status?: string;
    emailVerified?: "true" | "false";
    kycStatus?: string;
    role?: string;
    /** auction uuid — only users registered for that auction */
    auction?: string;
    /** fetch every page (the API serves 100 at most per page) and return them all as one list — not sent to the API */
    all?: boolean;
}

export interface UserAuctionParticipation {
    paddleNumber: string;
    status: string;
    source: string;
    registeredAt: string;
    approvedAt: string | null;
}

export interface GetAllUsersResponse {
    success: boolean;
    message: string;
    data: {
        users: User[];
        pagination: Pagination;
    };
}


/** GET /users/stats — counts for the cards on the users page */
export interface UserStats {
    total: number;
    joinedThisMonth: number;
    bidders: number;
    /** bidders whose KYC is verified, so they can register and bid */
    biddersCanBid: number;
    newUsers: number;
    newUserDays: number;
    suspended: number;
}

export interface GetUserByIdResponse {
    success: boolean;
    message: string;
    data: User;
}

export type KycType = "INDIVIDUAL" | "BUSINESS";

export type DocumentType =
    | "PASSPORT"
    | "DRIVERS_LICENSE"
    | "NATIONAL_ID"
    | "AADHAAR"
    | "PAN_CARD"
    | "UTILITY_BILL"
    | "BANK_STATEMENT"
    | "BUSINESS_REGISTRATION" 
    | "OTHERS";

export interface KycDocumentInput {
    documentType: DocumentType;
    documentNumber?: string;
    file: File;
}

export interface UploadUserKycPayload {
    uuid: string;
    kycType: KycType;
    documents: KycDocumentInput[];
    onProgress?: (percent: number) => void;
}

export interface UploadUserKycResponse {
    success: boolean;
    message: string;
    data: {
        kycType: KycType;
        status: string;
        // every required document approved; the KYC still waits for staff to verify it
        documentsComplete: boolean;
        documentsUploaded: number;
        user: User;
    };
}

export interface KycDocumentReview {
    documentId: string;
    action: "APPROVE" | "REJECT";
    reason?: string;
}

export interface ReviewUserKycPayload {
    uuid: string;
    reviews: KycDocumentReview[];
}

export interface ReviewUserKycResponse {
    success: boolean;
    message: string;
    data: {
        kycStatus: string;
        documentsComplete: boolean;
        user: User;
    };
}

export interface RequestKycDocumentsPayload {
    uuid: string;
    documentTypes: DocumentType[];
    note?: string;
}

export interface RequestKycDocumentsResponse {
    success: boolean;
    message: string;
    data: {
        emailSent: boolean;
        user: User;
    };
}

export interface SetKycStatusPayload {
    uuid: string;
    verified: boolean;
    // required when marking not verified; the user sees it
    reason?: string;
}

export interface SetKycStatusResponse {
    success: boolean;
    message: string;
    data: {
        kycStatus: string;
        user: User;
    };
}

export interface UpdateUserDetailsPayload {
    uuid: string;
    firstName?: string | null;
    lastName?: string | null;
    // yyyy-MM-dd
    dateOfBirth?: string | null;
    username?: string;
}

export interface UpdateUserDetailsResponse {
    success: boolean;
    message: string;
    data: {
        user: User;
    };
}

export interface CreateUserPayload {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    /** Settings → Team only (super admin). Omitted = BIDDER */
    roleName?: RoleName;
}

export interface ChangeUserRolePayload {
    uuid: string;
    roleName: string;
}

export interface ChangeUserRoleResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        email: string;
        roleId: string;
        roleName: string;
        roleChangedAt: string | null;
        roleChangedBy: RoleChangedBy | null;
        // giving bidder access turns "Verified for lots" on, removing it turns it off
        lotsVerifiedAt: string | null;
        lotsVerifiedBy: RoleChangedBy | null;
    };
}

export interface SetLotsVerifiedPayload {
    uuid: string;
    verified: boolean;
}

export interface SetLotsVerifiedResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        verified: boolean;
        // lot rows verified / unverified by this change
        changed: number;
        lotsVerifiedAt: string | null;
        lotsVerifiedBy: RoleChangedBy | null;
    };
}

export interface SetPhoneBidderPayload {
    uuid: string;
    phoneBidder: boolean;
}

export interface SetPhoneBidderResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        phoneBidderAt: string | null;
        phoneBidderBy: RoleChangedBy | null;
    };
}

// amount null removes the limit
export interface SetBiddingLimitPayload {
    uuid: string;
    amount: number | null;
    currency: string;
}

export interface SetBiddingLimitResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        biddingLimit: string | null;
        biddingLimitCurrency: string | null;
        biddingLimitSetAt: string | null;
        biddingLimitSetBy: RoleChangedBy | null;
        // proxy bids already left above the new limit: lowered to it / withdrawn (lot in another currency)
        proxiesCapped: number;
        proxiesWithdrawn: number;
        // the auction-wise view for the new limit (empty once it's removed)
        biddingLimitUsage: BiddingLimitUsage[];
    };
}

export interface ChangeUserStatusPayload {
    uuid: string;
    action: "SUSPEND" | "REACTIVATE";
}

export interface ChangeUserStatusResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        status: "SUSPENDED" | "ACTIVE";
    };
}

// new signups start ACTIVE; an INACTIVE account can log in but can't register for auctions or bid
export interface SetUserActivePayload {
    uuid: string;
    active: boolean;
}

export interface SetUserActiveResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        status: "ACTIVE" | "INACTIVE";
    };
}

export interface CreateUserResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        username: string;
        email: string;
        phone: string;
        role: string;
        status: string;
        kycStatus: string;
        createdAt: string;
    };
}

export interface BiddingLimitUsage {
    auction: { uuid: string; title: string; status: string; startTime: string; currency: string };
    /** the limit that applies in this auction: its own ("AUCTION") or the user's default ("DEFAULT"); null = none */
    limit: {
        amount: string;
        currency: string;
        source: "AUCTION" | "DEFAULT";
        setAt: string | null;
        setBy: string | null;
    } | null;
    lotsWon: number;
    /** hammer prices won in the auction */
    spent: string;
    /** what's left of the limit there (null = no limit) */
    remaining: string | null;
}

export interface SetAuctionBiddingLimitPayload {
    uuid: string;
    auctionUuid: string;
    /** null removes the auction's own limit (the default applies again) */
    amount: number | null;
}

export interface SetAuctionBiddingLimitResponse {
    success: boolean;
    message: string;
    data: {
        uuid: string;
        auctionUuid: string;
        proxiesCapped: number;
        proxiesWithdrawn: number;
        biddingLimitUsage: BiddingLimitUsage[];
    };
}
