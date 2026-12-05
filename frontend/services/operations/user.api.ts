import { createAsyncThunk } from "@reduxjs/toolkit";
import { getErrorMessage } from "@/lib/apiError";
import { adminEndPoints, userEndPoints } from "../api";
import { apiConnector } from "../apiConnector";
import { ChangeUserRolePayload, ChangeUserRoleResponse, ChangeUserStatusPayload, ChangeUserStatusResponse, CreateUserPayload, CreateUserResponse, GetAllUsersParams, GetAllUsersResponse, GetUserByIdResponse, RequestKycDocumentsPayload, RequestKycDocumentsResponse, ReviewUserKycPayload, ReviewUserKycResponse, SetAuctionBiddingLimitPayload, SetAuctionBiddingLimitResponse, SetBiddingLimitPayload, SetBiddingLimitResponse, SetKycStatusPayload, SetKycStatusResponse, SetLotsVerifiedPayload, SetLotsVerifiedResponse, SetPhoneBidderPayload, SetPhoneBidderResponse, SetUserActivePayload, SetUserActiveResponse, UpdateUserDetailsPayload, UpdateUserDetailsResponse, UploadUserKycPayload, UploadUserKycResponse, User, UserStats } from "@/lib/types/user.types";
import { RootState } from "@/redux/store";

const { GET_ALL_USERS_API, GET_USER_STATS_API, GET_USER_BY_ID_API, UPLOAD_USER_KYC_API, REVIEW_USER_KYC_API, REQUEST_KYC_DOCUMENTS_API, SET_KYC_STATUS_API, SET_USER_ACTIVE_API, UPDATE_USER_DETAILS_API } = userEndPoints;

const { CREATE_USER_API, CHANGE_USER_ROLE_API, CHANGE_USER_STATUS_API, SET_USER_LOTS_VERIFIED_API, SET_USER_BIDDING_LIMIT_API, SET_USER_AUCTION_BIDDING_LIMIT_API, SET_USER_PHONE_BIDDER_API } = adminEndPoints;

// counts for the users page cards — read straight from the database, not the loaded page of users
export async function getUserStats(token: string | null): Promise<UserStats> {
    const response = await apiConnector<{ success: boolean; message: string; data: UserStats }>({
        method: "GET",
        url: GET_USER_STATS_API,
        header: { Authorization: `Bearer ${token}` },
    });
    return response.data.data;
}

// every user, page by page (the API serves 100 at most per page) — for the CSV export, so it
// doesn't touch the users slice the table reads. Pass a role to export only that role (e.g. BIDDER),
// and an auction uuid to export only those registered for that auction
export async function fetchAllUsers(
    token: string | null,
    role?: string,
    auction?: string,
    // CSV export: include each user's standing proxy bids
    withProxies = false
): Promise<User[]> {
    const users: User[] = [];
    for (let page = 1; ; page++) {
        const response = await apiConnector<GetAllUsersResponse>({
            method: "GET",
            url: GET_ALL_USERS_API,
            params: {
                page,
                limit: 100,
                ...(role && { role }),
                ...(auction && { auction }),
                ...(withProxies && { withProxies: "true" }),
            },
            header: { Authorization: `Bearer ${token}` },
        });
        if (!response.data.success) throw new Error(response.data.message || "Could not fetch users");

        const { users: batch, pagination } = response.data.data;
        users.push(...batch);
        if (batch.length === 0 || page >= pagination.totalPages) return users;
    }
}



export const getAllUsers = createAsyncThunk<
    GetAllUsersResponse,
    GetAllUsersParams,
    { rejectValue: string; state: RootState }
>(
    "user/getAllUsers",
    async (params, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;
            const { all, ...query } = params;

            // `all`: walk every page, 100 at a time (the API's most), and hand back one list of everyone
            const firstPage = all ? 1 : query.page;
            const users: User[] = [];
            for (let page = firstPage; ; page = (page ?? 1) + 1) {
                const response = await apiConnector<GetAllUsersResponse>({
                    method: "GET",
                    url: GET_ALL_USERS_API,
                    params: all ? { ...query, page, limit: 100 } : query,
                    header: { Authorization: `Bearer ${token}` },
                });

                if (!response.data.success) {
                    return rejectWithValue(response.data.message || "Could not fetch users");
                }
                if (!all) return response.data;

                const { users: batch, pagination } = response.data.data;
                users.push(...batch);
                if (batch.length === 0 || (page ?? 1) >= pagination.totalPages) {
                    return {
                        ...response.data,
                        data: { ...response.data.data, users, pagination: { ...pagination, page: 1, limit: users.length, totalPages: 1 } },
                    };
                }
            }
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not fetch users. Try again."));
        }
    }
);


export const getUserById = createAsyncThunk<
    GetUserByIdResponse,
    string,
    { rejectValue: string; state: RootState }
>(
    "user/getUserById",
    async (uuid, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<GetUserByIdResponse>({
                method: "GET",
                url: GET_USER_BY_ID_API(uuid),
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not fetch user");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not fetch user. Try again."));
        }
    }
);


export const uploadUserKyc = createAsyncThunk<
    UploadUserKycResponse,
    UploadUserKycPayload,
    { rejectValue: string; state: RootState }
>(
    "user/uploadUserKyc",
    async ({ uuid, kycType, documents }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const formData = new FormData();
            formData.append("kycType", kycType);
            formData.append(
                "documents",
                JSON.stringify(
                    documents.map((doc) => ({
                        documentType: doc.documentType,
                        documentNumber: doc.documentNumber || undefined,
                    }))
                )
            );
            documents.forEach((doc, i) => {
                formData.append(`document_${i}`, doc.file);
            });

            const response = await apiConnector<UploadUserKycResponse>({
                method: "POST",
                url: UPLOAD_USER_KYC_API(uuid),
                body: formData,
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not upload KYC");
            }

            // the response carries the refreshed user (the slice swaps it in, so the page doesn't reload)
            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not upload KYC. Try again."));
        }
    }
);

// approve / reject documents the user submitted; the response carries the refreshed user
export const reviewUserKyc = createAsyncThunk<
    ReviewUserKycResponse,
    ReviewUserKycPayload,
    { rejectValue: string; state: RootState }
>(
    "user/reviewUserKyc",
    async ({ uuid, reviews }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<ReviewUserKycResponse>({
                method: "PATCH",
                url: REVIEW_USER_KYC_API(uuid),
                body: { reviews },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not save the review");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not save the review. Try again."));
        }
    }
);

// ask the user to upload specific KYC documents (emails them); the response carries the refreshed user
export const requestKycDocuments = createAsyncThunk<
    RequestKycDocumentsResponse,
    RequestKycDocumentsPayload,
    { rejectValue: string; state: RootState }
>(
    "user/requestKycDocuments",
    async ({ uuid, documentTypes, note }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<RequestKycDocumentsResponse>({
                method: "POST",
                url: REQUEST_KYC_DOCUMENTS_API(uuid),
                body: { documentTypes, note: note || undefined },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not send the request");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not send the request. Try again."));
        }
    }
);

// staff marking KYC verified / not verified by hand; the response carries the refreshed user
export const setKycStatus = createAsyncThunk<
    SetKycStatusResponse,
    SetKycStatusPayload,
    { rejectValue: string; state: RootState }
>(
    "user/setKycStatus",
    async ({ uuid, verified, reason }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<SetKycStatusResponse>({
                method: "PATCH",
                url: SET_KYC_STATUS_API(uuid),
                body: { verified, reason: reason || undefined },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change the KYC status");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change the KYC status. Try again."));
        }
    }
);

// staff editing name, date of birth and username; the response carries the refreshed user
export const updateUserDetails = createAsyncThunk<
    UpdateUserDetailsResponse,
    UpdateUserDetailsPayload,
    { rejectValue: string; state: RootState }
>(
    "user/updateUserDetails",
    async ({ uuid, ...details }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<UpdateUserDetailsResponse>({
                method: "PATCH",
                url: UPDATE_USER_DETAILS_API(uuid),
                body: details,
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not save the details");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not save the details. Try again."));
        }
    }
);

export const createUser = createAsyncThunk<
    CreateUserResponse,
    CreateUserPayload,
    { rejectValue: string; state: RootState }
>(
    "user/createUser",
    async (payload, { getState, dispatch, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<CreateUserResponse>({
                method: "POST",
                url: CREATE_USER_API,
                body: payload,
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not create user");
            }

            // refresh the users table with the new user, keeping the list's filters
            // (the team page asks only for team roles)
            dispatch(getAllUsers(getState().user.usersParams ?? { all: true }));

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not create user. Try again."));
        }
    }
);

export const changeUserRole = createAsyncThunk<
    ChangeUserRoleResponse,
    ChangeUserRolePayload,
    { rejectValue: string; state: RootState }
>(
    "user/changeUserRole",
    async ({ uuid, roleName }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<ChangeUserRoleResponse>({
                method: "PATCH",
                url: CHANGE_USER_ROLE_API(uuid),
                body: { roleName },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change role");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change role. Try again."));
        }
    }
);

// "Verified for lots": verifies / unverifies a bidder on every lot they're registered for
export const setLotsVerified = createAsyncThunk<
    SetLotsVerifiedResponse,
    SetLotsVerifiedPayload,
    { rejectValue: string; state: RootState }
>(
    "user/setLotsVerified",
    async ({ uuid, verified }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<SetLotsVerifiedResponse>({
                method: "PATCH",
                url: SET_USER_LOTS_VERIFIED_API(uuid),
                body: { verified },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change lot verification");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change lot verification. Try again."));
        }
    }
);

// "Phone bidder": marks / unmarks a bidder whose bids are taken over the phone (super admin)
export const setPhoneBidder = createAsyncThunk<
    SetPhoneBidderResponse,
    SetPhoneBidderPayload,
    { rejectValue: string; state: RootState }
>(
    "user/setPhoneBidder",
    async ({ uuid, phoneBidder }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<SetPhoneBidderResponse>({
                method: "PATCH",
                url: SET_USER_PHONE_BIDDER_API(uuid),
                body: { phoneBidder },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change the phone bidder flag");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change the phone bidder flag. Try again."));
        }
    }
);

// the most any one bid of theirs may be (super admin); amount null removes it
export const setBiddingLimit = createAsyncThunk<
    SetBiddingLimitResponse,
    SetBiddingLimitPayload,
    { rejectValue: string; state: RootState }
>(
    "user/setBiddingLimit",
    async ({ uuid, amount, currency }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<SetBiddingLimitResponse>({
                method: "PATCH",
                url: SET_USER_BIDDING_LIMIT_API(uuid),
                body: { amount, currency },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change the bidding limit");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change the bidding limit. Try again."));
        }
    }
);

// a bidder's limit for one auction (super admin); amount null removes it (their default limit applies there again)
export const setAuctionBiddingLimit = createAsyncThunk<
    SetAuctionBiddingLimitResponse,
    SetAuctionBiddingLimitPayload,
    { rejectValue: string; state: RootState }
>(
    "user/setAuctionBiddingLimit",
    async ({ uuid, auctionUuid, amount }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;
            const response = await apiConnector<SetAuctionBiddingLimitResponse>({
                method: "PATCH",
                url: SET_USER_AUCTION_BIDDING_LIMIT_API(uuid),
                body: { auctionUuid, amount },
                header: { Authorization: `Bearer ${token}` },
            });
            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not change the auction's bidding limit");
            }
            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not change the auction's bidding limit. Try again."));
        }
    }
);

// active / inactive (inactive users can log in but can't register for auctions or bid)
export const setUserActive = createAsyncThunk<
    SetUserActiveResponse,
    SetUserActivePayload,
    { rejectValue: string; state: RootState }
>(
    "user/setUserActive",
    async ({ uuid, active }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<SetUserActiveResponse>({
                method: "PATCH",
                url: SET_USER_ACTIVE_API(uuid),
                body: { active },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not update the account");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not update the account. Try again."));
        }
    }
);

// suspend (logs them out everywhere, blocks login) or reactivate — super admin only
export const changeUserStatus = createAsyncThunk<
    ChangeUserStatusResponse,
    ChangeUserStatusPayload,
    { rejectValue: string; state: RootState }
>(
    "user/changeUserStatus",
    async ({ uuid, action }, { getState, rejectWithValue }) => {
        try {
            const token = getState().auth.accessToken;

            const response = await apiConnector<ChangeUserStatusResponse>({
                method: "PATCH",
                url: CHANGE_USER_STATUS_API(uuid),
                body: { action },
                header: { Authorization: `Bearer ${token}` },
            });

            if (!response.data.success) {
                return rejectWithValue(response.data.message || "Could not update the account");
            }

            return response.data;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, "Could not update the account. Try again."));
        }
    }
);
