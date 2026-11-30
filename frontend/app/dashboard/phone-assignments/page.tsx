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
                    Pick which Operations user calls which phone bidder, lot by lot. Each Operations user sees their phone bidder for the
                    lot on the Phone Console and bids for them. One phone bidder per Operations user per lot — the next lot can be the
                    same bidder or a different one.
                </p>
            </div>
            <PhoneAssignments />
        </div>
    )
}
