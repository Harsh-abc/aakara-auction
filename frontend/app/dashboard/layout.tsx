"use client"
// app/dashboard/layout.tsx
import { AppSidebar } from "@/components/app-sidebar"
import { HeaderNotifications } from "@/components/core/Dashboard/HeaderNotifications"
import { GoLiveButton } from "@/components/core/Dashboard/live/GoLiveButton"
import { LiveUsersBadge } from "@/components/core/Dashboard/live/LiveUsersBadge"
import { HeaderUserMenu } from "@/components/core/Dashboard/HeaderUserMenu"
import {
    Breadcrumb, BreadcrumbItem, BreadcrumbLink,
    BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { buttonVariants } from "@/components/ui/button"
import { GlobeIcon } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Toaster } from "react-hot-toast"
import DashboardGuard from "../DashboardGuard"

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const pathName = usePathname()
    const urlLocations = pathName.split('/')


    return (
        <>
            <DashboardGuard>
                <SidebarProvider>
                    <AppSidebar />
                    <SidebarInset>
                        <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
                            <div className="flex items-center gap-2 px-4">
                                <SidebarTrigger className="-ml-1" />
                                <Separator orientation="vertical" className="mr-2 data-vertical:h-4 data-vertical:self-auto" />
                                <Breadcrumb>
                                    <BreadcrumbList>
                                        <BreadcrumbItem className="hidden md:block">
                                            <BreadcrumbLink className="capitalize" href="/dashboard">{urlLocations[1]}</BreadcrumbLink>
                                        </BreadcrumbItem>
                                        <BreadcrumbSeparator className="hidden md:block" />
                                        <BreadcrumbItem>
                                            <BreadcrumbPage className="capitalize">{urlLocations[2]}</BreadcrumbPage>
                                        </BreadcrumbItem>
                                    </BreadcrumbList>
                                </Breadcrumb>
                            </div>
                            <div className="flex items-center gap-3 px-4">
                                <LiveUsersBadge />
                                <GoLiveButton />
                                <Link href="/" className={buttonVariants({ variant: "outline", size: "sm" })}>
                                    <GlobeIcon className="size-4" />
                                    <span className="hidden sm:inline">View website</span>
                                </Link>
                                <HeaderNotifications />
                                <Separator orientation="vertical" className="data-vertical:h-6 data-vertical:self-auto" />
                                <HeaderUserMenu />
                            </div>
                        </header>
                        <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
                            {children}
                        </div>
                    </SidebarInset>
                </SidebarProvider>
            </DashboardGuard>
            {/* outside the guard, so its "no access" toasts still show while it blocks the page */}
            <Toaster />
        </>
    )
}