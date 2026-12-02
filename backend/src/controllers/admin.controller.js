
import { changeRoleSchema, changeUserStatusSchema, setAuctionBiddingLimitSchema, setBiddingLimitSchema, setLotsVerifiedSchema, setPhoneBidderSchema } from '../validations/role.validation.js'
import { changeUserRoleService, changeUserStatusService, createUserByAdminService, resetUserMfaService, sendTeamMemberAddedEmail, setUserAuctionBiddingLimitService, setUserBiddingLimitService, setUserPhoneBidderService, TEAM_ROLES } from '../services/admin.services.js'
import { setUserLotsVerifiedService } from '../services/lotBidder.services.js'
import { createUserWithRoleSchema } from '../validations/user.validation.js';
import { ZodError } from "zod";

export const changeUserRole = async (req, res) => {
    try {
        const { uuid } = req.params;
        const { roleName } = changeRoleSchema.parse(req.body);

        const updatedUser = await changeUserRoleService({
            actorId: req.user.userId,
            actorUuid: req.user.uuid,
            targetUUuid: uuid,
            newRoleName: roleName,
        });

        return res.status(200).json({
            success: true,
            message: 'User role updated successfully',
            data: updatedUser,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Internal server error",
        });
    }
}



export const changeUserStatus = async (req, res) => {
    try {
        const { uuid } = req.params;
        const { action } = changeUserStatusSchema.parse(req.body);

        const result = await changeUserStatusService({
            actorUuid: req.user.uuid,
            targetUuid: uuid,
            action,
        });

        return res.status(200).json({
            success: true,
            message: action === 'SUSPEND'
                ? 'User suspended. They have been logged out and can no longer log in.'
                : 'User reactivated. They can log in again.',
            data: result,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Internal server error",
        });
    }
};



// PATCH /api/admin/:uuid/lots-verified — verify / unverify a bidder on all their lots
export const setUserLotsVerified = async (req, res) => {
    try {
        const { verified } = setLotsVerifiedSchema.parse(req.body);

        const result = await setUserLotsVerifiedService({
            targetUuid: req.params.uuid,
            verified,
            actorId: req.user.userId,
        });

        return res.status(200).json({
            success: true,
            message: verified ? 'Bidder verified for all their lots' : 'Bidder is no longer verified for lots',
            data: result,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Internal server error",
        });
    }
};



// PATCH /api/admin/:uuid/auction-bidding-limit — { auctionUuid, amount } sets the limit for one auction,
// { auctionUuid, amount: null } removes it (the default limit applies there again)
export const setUserAuctionBiddingLimit = async (req, res) => {
    try {
        const { auctionUuid, amount } = setAuctionBiddingLimitSchema.parse(req.body);
        const result = await setUserAuctionBiddingLimitService({ targetUuid: req.params.uuid, auctionUuid, amount, actorId: req.user.userId });
        return res.status(200).json({
            success: true,
            message: amount === null ? 'Auction bidding limit removed' : 'Auction bidding limit set',
            data: result,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({ success: false, message: error.issues?.[0]?.message ?? 'Invalid input' });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : 'Internal server error',
        });
    }
};

// PATCH /api/admin/:uuid/bidding-limit — { amount, currency } sets it, { amount: null } removes it
export const setUserBiddingLimit = async (req, res) => {
    try {
        const { amount, currency } = setBiddingLimitSchema.parse(req.body);

        const result = await setUserBiddingLimitService({
            targetUuid: req.params.uuid,
            amount,
            currency,
            actorId: req.user.userId,
        });

        return res.status(200).json({
            success: true,
            message: amount === null ? 'Bidding limit removed' : 'Bidding limit set',
            data: result,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Internal server error",
        });
    }
};



// PATCH /api/admin/:uuid/phone-bidder — { phoneBidder: true | false }
export const setUserPhoneBidder = async (req, res) => {
    try {
        const { phoneBidder } = setPhoneBidderSchema.parse(req.body);

        const result = await setUserPhoneBidderService({
            targetUuid: req.params.uuid,
            phoneBidder,
            actorId: req.user.userId,
        });

        return res.status(200).json({
            success: true,
            message: phoneBidder ? 'Marked as a phone bidder' : 'No longer a phone bidder',
            data: result,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Internal server error",
        });
    }
};



// DELETE /api/admin/:uuid/mfa — lost / new phone: they set up Google Authenticator again
export const resetUserMfa = async (req, res) => {
    try {
        await resetUserMfaService({ targetUuid: req.params.uuid });
        return res.status(200).json({
            success: true,
            message: 'Authenticator reset. They will scan a new QR code the next time they open the dashboard.',
        });
    } catch (error) {
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode ? error.message : "Internal server error",
        });
    }
};



export const createUserByAdmin = async (req, res) => {
    try {
        const data = createUserWithRoleSchema.parse(req.body);
        const user = await createUserByAdminService(data, req.user.userId);
        const roleLabel = user.role.replace("_", " ").toLowerCase();

        // team members (dashboard roles) get their role and login details by email
        if (TEAM_ROLES.includes(user.role)) {
            const emailed = await sendTeamMemberAddedEmail({ ...data, roleName: user.role }, req.user.userId);
            return res.status(201).json({
                success: true,
                message: emailed
                    ? `${data.fullName} was added as ${roleLabel}. Their login details were emailed to ${data.email}.`
                    : `${data.fullName} was added as ${roleLabel}, but the welcome email could not be sent. Share the login details with them directly.`,
                data: { ...user, emailSent: emailed },
            });
        }

        return res.status(201).json({
            success: true,
            message: `${data.fullName} was added as ${roleLabel}`,
            data: user,
        });
    } catch (error) {
        if (error instanceof ZodError) {
            return res.status(400).json({
                success: false,
                message: error.issues?.[0]?.message || "Validation failed",
            });
        }
        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.message || "Internal server error",
        });
    }
};