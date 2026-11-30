"use client";

import ConsoleLauncher from "@/components/core/Dashboard/auctions/LiveAuctions/console/ConsoleLauncher";
import PhoneConsole from "@/components/core/Dashboard/auctions/LiveAuctions/console/PhoneConsole";

// Operations (and super admins) bid for phone bidders here — access: lib/constants/dashboardAccess.ts
export default function PhoneConsolePage() {
    return <ConsoleLauncher renderConsole={(auctionUuid) => <PhoneConsole key={auctionUuid} auctionUuid={auctionUuid} />} />;
}
