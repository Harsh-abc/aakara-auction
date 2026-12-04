"use client"

import * as React from "react"

import {
    ColumnDef,
    flexRender,
    type OnChangeFn,
    type PaginationState,
    RowData,
    useTable,
} from "@tanstack/react-table"

import { appTableFeatures, type AppTableFeatures } from "@/lib/table-features"

import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { Select, SelectContent, SelectTrigger, SelectValue, SelectItem } from "@/components/ui/select"

import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"

interface UsersTableProps<TData extends RowData> {
    columns: ColumnDef<AppTableFeatures, TData>[]
    data: TData[],
    /** filters the rows in `data`; leave out when the API does the searching */
    search?: string
    /** `data` is a single page from the API (see useUsersPage) instead of the whole list */
    serverPagination?: {
        pagination: PaginationState
        onPaginationChange: OnChangeFn<PaginationState>
        total: number
        loading: boolean
    }
}

// page indexes to show as buttons: first, last and those around the current one (null = a gap)
const pageButtons = (current: number, count: number) => {
    const shown = Array.from({ length: count }, (_, index) => index).filter(
        (index) => index === 0 || index === count - 1 || Math.abs(index - current) <= 2
    )
    return shown.flatMap((index, i) => (i > 0 && index - shown[i - 1] > 1 ? [null, index] : [index]))
}

export function UsersTable<TData extends RowData & { uuid: string }>({
    columns,
    data,
    search = "",
    serverPagination
}: UsersTableProps<TData>) {

    const [rowSelection, setRowSelection] = React.useState({})

    const [localPagination, setLocalPagination] = React.useState<PaginationState>({
        pageIndex: 0,
        pageSize: 7,
    })
    const pagination = serverPagination?.pagination ?? localPagination

    const table = useTable({
        features: appTableFeatures,
        data,
        columns,

        state: {
            rowSelection,
            globalFilter: search,
            pagination,
        },

        // selection follows the user, not the row's position on the page
        getRowId: (user) => user.uuid,
        enableRowSelection: true,

        onRowSelectionChange: setRowSelection,

        onPaginationChange: serverPagination?.onPaginationChange ?? setLocalPagination,
        ...(serverPagination && { manualPagination: true, rowCount: serverPagination.total }),

        globalFilterFn: "includesString",
    })

    return (
        <div className="overflow-hidden rounded-lg border">
            <div>


                <Table className="">



                    <TableHeader className="bg-[#4141410F]">
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id}>

                                {headerGroup.headers.map((header) => (
                                    <TableHead
                                        key={header.id}
                                        className="h-11 text-xs font-medium text-slate-700"
                                    >
                                        {header.isPlaceholder
                                            ? null
                                            : flexRender(
                                                header.column.columnDef
                                                    .header,
                                                header.getContext()
                                            )}
                                    </TableHead>
                                ))}

                            </TableRow>
                        ))}
                    </TableHeader>


                    <TableBody className={serverPagination?.loading ? "bg-white opacity-60" : "bg-white"}>

                        {table.getRowModel().rows?.length ? (

                            table.getRowModel().rows.map((row) => (

                                <TableRow
                                    key={row.id}
                                    data-state={
                                        row.getIsSelected() && "selected"
                                    }
                                    className="h-16"
                                >

                                    {row.getVisibleCells().map((cell) => (

                                        <TableCell
                                            key={cell.id}
                                            className="text-xs"
                                        >
                                            {flexRender(
                                                cell.column.columnDef.cell,
                                                cell.getContext()
                                            )}
                                        </TableCell>

                                    ))}

                                </TableRow>

                            ))

                        ) : (

                            <TableRow>
                                <TableCell
                                    colSpan={columns.length}
                                    className="h-24 text-center"
                                >
                                    {serverPagination?.loading ? "Loading users..." : "No users found."}
                                </TableCell>
                            </TableRow>

                        )}

                    </TableBody>

                </Table>
            </div>

            <div
                className="
        flex
        items-center
        justify-between
        border-x
        border-b
        border-slate-200
        bg-white
        px-3
        py-2
        rounded-b-md
    "
            >

                <div className="flex items-center gap-1">

                    <Button
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => table.previousPage()}
                        disabled={!table.getCanPreviousPage()}
                    >
                        <ChevronLeft className="ml-1 h-3 w-3" />
                        Back
                    </Button>

                    {pageButtons(pagination.pageIndex, table.getPageCount()).map((pageIndex, i) => pageIndex === null ? (
                        <span key={`gap-${i}`} className="px-1 text-xs text-muted-foreground">…</span>
                    ) : (
                        <Button
                            key={pageIndex}
                            variant={
                                table.state.pagination.pageIndex === pageIndex
                                    ? "default"
                                    : "outline"
                            }
                            size="icon"
                            className={
                                table.state.pagination.pageIndex === pageIndex
                                    ? "h-7 w-7 bg-[#7b365d] hover:bg-[#672b4d] text-white text-xs"
                                    : "h-7 w-7 text-xs"
                            }
                            onClick={() => table.setPageIndex(pageIndex)}
                        >
                            {pageIndex + 1}
                        </Button>
                    ))}

                    <Button
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => table.nextPage()}
                        disabled={!table.getCanNextPage()}
                    >
                        Next
                        <ChevronRight className="ml-1 h-3 w-3" />
                    </Button>

                </div>

                {/* Center - Result per page */}
                <div className="flex items-center justify-center gap-2">
                    <span className="text-[11px] font-bold text-black">
                        Result per page
                    </span>

                    <Select
                        value={`${table.state.pagination.pageSize}`}
                        onValueChange={(value) => {
                            table.setPageSize(Number(value))
                            table.setPageIndex(0)
                        }}
                    >
                        <SelectTrigger className="h-7 w-[65px] bg-white text-xs">
                            <SelectValue />
                        </SelectTrigger>

                        <SelectContent className="bg-white">
                            <SelectItem value="7">7</SelectItem>
                            <SelectItem value="10">10</SelectItem>
                            <SelectItem value="25">25</SelectItem>
                            <SelectItem value="50">50</SelectItem>
                        </SelectContent>
                    </Select>

                    {serverPagination && serverPagination.total > 0 && (
                        <span className="text-[11px] text-muted-foreground">
                            {serverPagination.total.toLocaleString("en-IN")} total
                        </span>
                    )}
                </div>


            </div>
        </div>
    )
}