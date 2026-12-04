import { useEffect, useMemo, useState } from "react"
import type { PaginationState } from "@tanstack/react-table"

import { useAppDispatch, useAppSelector } from "@/hooks/redux"
import { useDebouncedValue } from "@/hooks/useDebouncedValue"
import { getAllUsers } from "@/services/operations/user.api"

// One page of users at a time from the API, which also does the searching — so every
// user in the database can be reached. Pass `serverPagination` to <UsersTable>.
export function useUsersPage({ status }: { status?: string } = {}) {
    const dispatch = useAppDispatch()
    const { users: loaded, pagination: result, loading, error } = useAppSelector((state) => state.user)

    const [search, setSearchInput] = useState("")
    const searchTerm = useDebouncedValue(search.trim())
    const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 7 })
    const { pageIndex, pageSize } = pagination

    useEffect(() => {
        dispatch(
            getAllUsers({
                page: pageIndex + 1,
                limit: pageSize,
                ...(searchTerm && { search: searchTerm }),
                ...(status && { status }),
            })
        )
    }, [dispatch, pageIndex, pageSize, searchTerm, status])

    // the users slice is shared: until our request lands it can hold another page's longer list
    const users = useMemo(() => loaded.slice(0, pageSize), [loaded, pageSize])

    // a new search starts again at the first page
    const setSearch = (value: string) => {
        setSearchInput(value)
        setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    }

    return {
        users,
        error,
        search,
        setSearch,
        serverPagination: { pagination, onPaginationChange: setPagination, total: result?.total ?? 0, loading },
    }
}
