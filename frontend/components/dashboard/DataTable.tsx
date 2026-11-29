import { useMemo, useState, type ReactNode } from "react"
import {
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnVisibilityState,
  type PaginationState,
  type RowData,
  type SortingState,
} from "@tanstack/react-table"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Download, SearchX } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { csvFileName, downloadCsv, toCsv, type CsvValue } from "@/lib/csv"
import { cn } from "@/lib/utils"
import { useBankingStore } from "@/src/stores/bankingStore"

/** Column definition for management tables. Sorting and CSV export are opt-in per column. */
export type DataTableColumn<T extends RowData> = {
  id: string
  header: string
  cell: (row: T) => ReactNode
  /** Enables sorting on this column. Return lowercase text or a number. */
  sortValue?: (row: T) => string | number
  /** Value written to CSV; defaults to sortValue. Omit both to leave the column out of exports. */
  exportValue?: (row: T) => CsvValue
  align?: "left" | "right"
  /** Columns that can be hidden from the column menu. */
  hideable?: boolean
  defaultHidden?: boolean
  className?: string
}

const features = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { basic: sortFn_basic },
})

type DataTableProps<T extends RowData> = {
  data: T[]
  columns: DataTableColumn<T>[]
  getRowId: (row: T) => string
  /** Accessible table caption (visually hidden). */
  caption: string
  /** Filters and actions shown above the table. */
  toolbar?: ReactNode
  /** Subject for the exported file name; enables the Export CSV button. */
  exportName?: string
  /** Called after a successful export, e.g. to record it in the audit trail. */
  onExported?: (rowCount: number) => void
  /** Shown when there are no records at all. */
  empty: { title: string; description: string; action?: ReactNode }
  /** True when filters are narrowing the data, to show a "no results" state. */
  filtered?: boolean
  onResetFilters?: () => void
  initialSort?: { id: string; desc: boolean }
  /** Changing this value returns the table to the first page (e.g. on filter change). */
  resetKey?: string
}

/**
 * Responsive management table: sorting, pagination, column visibility and CSV
 * export of the full filtered + sorted result. Scrolls horizontally inside its
 * own container so the page never overflows.
 */
export function DataTable<T extends RowData>({
  data,
  columns,
  getRowId,
  caption,
  toolbar,
  exportName,
  onExported,
  empty,
  filtered = false,
  onResetFilters,
  initialSort,
  resetKey = "",
}: DataTableProps<T>) {
  const density = useBankingStore((state) => state.data?.settings.tableDensity ?? "comfortable")
  const defaultPageSize = useBankingStore((state) => state.data?.settings.pageSize ?? 10)

  const [sorting, setSorting] = useState<SortingState>(initialSort ? [initialSort] : [])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: defaultPageSize })
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>(() =>
    Object.fromEntries(columns.filter((c) => c.defaultHidden).map((c) => [c.id, false]))
  )
  // Return to page one whenever the filters change (React "reset on prop change" pattern).
  const [seenKey, setSeenKey] = useState(resetKey)
  if (seenKey !== resetKey) {
    setSeenKey(resetKey)
    setPagination((p) => ({ ...p, pageIndex: 0 }))
  }

  const columnById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns])
  const tableColumns = useMemo<ColumnDef<typeof features, T>[]>(
    () =>
      columns.map((column) => ({
        id: column.id,
        header: column.header,
        accessorFn: (row: T) => column.sortValue?.(row) ?? "",
        enableSorting: !!column.sortValue,
        enableHiding: !!column.hideable,
        sortFn: "basic",
        sortUndefined: "last",
      })),
    [columns]
  )

  const pageCount = Math.max(1, Math.ceil(data.length / pagination.pageSize))
  const safePagination = pagination.pageIndex < pageCount ? pagination : { ...pagination, pageIndex: pageCount - 1 }

  const table = useTable({
    features,
    columns: tableColumns,
    data,
    getRowId: (row: T) => getRowId(row),
    state: { sorting, pagination: safePagination, columnVisibility },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onColumnVisibilityChange: setColumnVisibility,
    autoResetPageIndex: false,
  })

  const rows = table.getRowModel().rows
  const visibleColumns = columns.filter((c) => columnVisibility[c.id] !== false)
  const exportable = columns.filter((c) => c.exportValue || c.sortValue)
  const firstRow = data.length === 0 ? 0 : safePagination.pageIndex * safePagination.pageSize + 1
  const lastRow = Math.min(data.length, (safePagination.pageIndex + 1) * safePagination.pageSize)
  const cellPadding = density === "compact" ? "py-1.5" : "py-3"

  function exportCsv() {
    const sorted = table.getSortedRowModel().rows.map((row) => row.original)
    const csv = toCsv(
      exportable.map((c) => c.header),
      sorted.map((row) => exportable.map((c) => (c.exportValue ? c.exportValue(row) : c.sortValue!(row))))
    )
    downloadCsv(csvFileName(exportName!), csv)
    onExported?.(sorted.length)
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between print:hidden">
        <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2">{toolbar}</div>
        <div className="flex shrink-0 items-center gap-2">
          {columns.some((c) => c.hideable) && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="secondary" size="lg" />}>
                <Columns3 aria-hidden="true" />
                Columns
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                  {columns
                    .filter((c) => c.hideable)
                    .map((c) => (
                      <DropdownMenuCheckboxItem
                        key={c.id}
                        checked={columnVisibility[c.id] !== false}
                        onCheckedChange={(checked) => setColumnVisibility((v) => ({ ...v, [c.id]: checked === true }))}
                      >
                        {c.header}
                      </DropdownMenuCheckboxItem>
                    ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {exportName && (
            <Button variant="secondary" size="lg" onClick={exportCsv} disabled={data.length === 0}>
              <Download aria-hidden="true" />
              Export CSV
            </Button>
          )}
        </div>
      </div>

      <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
        {data.length === 0 ? (
          <Empty className="py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{filtered ? "No matching records" : empty.title}</EmptyTitle>
              <EmptyDescription>{filtered ? "No records match the current search and filters." : empty.description}</EmptyDescription>
            </EmptyHeader>
            {(filtered ? onResetFilters : empty.action) && (
              <EmptyContent>
                {filtered ? (
                  <Button variant="secondary" onClick={onResetFilters}>
                    Clear filters
                  </Button>
                ) : (
                  empty.action
                )}
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <Table>
            <TableCaption className="sr-only">{caption}</TableCaption>
            <TableHeader className="bg-surface">
              <TableRow className="hover:bg-transparent">
                {visibleColumns.map((column) => {
                  const tableColumn = table.getColumn(column.id)
                  const sorted = tableColumn?.getIsSorted() ?? false
                  return (
                    <TableHead
                      key={column.id}
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                      className={cn("h-10 px-3 text-xs font-semibold text-subtle-foreground", column.align === "right" && "text-right", column.className)}
                    >
                      {column.sortValue && tableColumn ? (
                        <button
                          type="button"
                          onClick={tableColumn.getToggleSortingHandler()}
                          className={cn(
                            "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                            column.align === "right" && "flex-row-reverse"
                          )}
                        >
                          {column.header}
                          {sorted === "asc" ? (
                            <ArrowUp aria-hidden="true" className="size-3.5 text-primary" />
                          ) : sorted === "desc" ? (
                            <ArrowDown aria-hidden="true" className="size-3.5 text-primary" />
                          ) : (
                            <ArrowUpDown aria-hidden="true" className="size-3.5 opacity-50" />
                          )}
                          <span className="sr-only">
                            {sorted ? `, sorted ${sorted === "asc" ? "ascending" : "descending"}` : ", sortable"}
                          </span>
                        </button>
                      ) : (
                        column.header
                      )}
                    </TableHead>
                  )
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {visibleColumns.map((column) => (
                    <TableCell
                      key={column.id}
                      className={cn("px-3 align-middle", cellPadding, column.align === "right" && "text-right tabular-nums", columnById.get(column.id)?.className)}
                    >
                      {column.cell(row.original)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {data.length > 0 && (
        <div className="flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between print:hidden">
          <p aria-live="polite">
            Showing <span className="font-medium text-foreground tabular-nums">{firstRow}–{lastRow}</span> of{" "}
            <span className="font-medium text-foreground tabular-nums">{data.length}</span> records
          </p>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2">
              <span className="hidden sm:inline">Rows</span>
              <span className="sr-only sm:hidden">Rows per page</span>
              <NativeSelect
                size="sm"
                value={String(safePagination.pageSize)}
                onChange={(event) => setPagination({ pageIndex: 0, pageSize: Number(event.target.value) })}
              >
                {[10, 20, 50].map((size) => (
                  <NativeSelectOption key={size} value={size}>
                    {size}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <span className="tabular-nums">
              Page {safePagination.pageIndex + 1} of {pageCount}
            </span>
            <Button variant="secondary" size="icon" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} aria-label="Previous page">
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button variant="secondary" size="icon" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} aria-label="Next page">
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
