"use client"

import DashboardFormText from "@/components/common/DashboardFormText"
import { PhoneAssignments } from "@/components/core/Dashboard/phoneAssignments/PhoneAssignments"

// super admin only (no rule in lib/constants/dashboardAccess.ts)
export default function PhoneAssignmentsPage() {
    return (
        <div className="flex flex-col gap-6 px-2 py-6 md:px-8 md:py-8">
            <div>
                <DashboardFormText text="Phone Assignments" className="text-[24px]" />
                <p className="text-[13px] text-[#62666F]">
                    Pick which Operations user calls which phone bidders, lot by lot. Each Operations user sees their phone bidders for
                    the lot on the Phone Console and picks who they&apos;re bidding for. An Operations user can have several phone bidders
                    on a lot; each phone bidder is with one Operations user per lot.
                </p>
            </div>
            <PhoneAssignments />
        </div>
    )
}
