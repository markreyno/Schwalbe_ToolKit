import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';

export type ExplorerColumn<T> = {
  id: string;
  label: string;
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
  className?: string;
};

type SortDir = 'asc' | 'desc';

type DataExplorerProps<T> = {
  rows: T[];
  columns: ExplorerColumn<T>[];
  rowDetail?: (row: T) => ReactNode;
  rowId: (row: T) => string;
  searchPlaceholder?: string;
  searchText: (row: T) => string;
  selectedId: string | null;
  onSelect: (row: T) => void;
  detailTitle: (row: T) => string;
  detailTabs?: { id: string; label: string; render: (row: T) => ReactNode }[];
  emptyMessage?: string;
  pageSize?: number;
  toolbar?: ReactNode;
  filterChips?: { id: string; label: string }[];
  activeFilters?: string[];
  onToggleFilter?: (id: string) => void;
  onClearFilters?: () => void;
  /** When false, omit the built-in detail pane (parent renders its own). */
  showDetail?: boolean;
  emptyDetailHint?: string;
};

export function DataExplorer<T>({
  rows,
  columns,
  rowId,
  rowDetail,
  searchPlaceholder = 'Filter by attribute or text',
  searchText,
  selectedId,
  onSelect,
  detailTitle,
  detailTabs = [],
  emptyMessage = 'No matching rows.',
  pageSize = 10,
  toolbar,
  filterChips = [],
  activeFilters = [],
  onToggleFilter,
  onClearFilters,
  showDetail = true,
  emptyDetailHint = 'Select a row to inspect details and actions.',
}: DataExplorerProps<T>) {
  const [query, setQuery] = useState('');
  const [sortId, setSortId] = useState<string | null>(columns[0]?.id ?? null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [page, setPage] = useState(0);
  const [detailTab, setDetailTab] = useState(detailTabs[0]?.id ?? '');

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let next = rows;
    if (needle) next = next.filter(row => searchText(row).toLowerCase().includes(needle));
    const column = columns.find(item => item.id === sortId);
    if (column?.sortValue) {
      const dir = sortDir === 'asc' ? 1 : -1;
      next = [...next].sort((a, b) => {
        const left = column.sortValue!(a);
        const right = column.sortValue!(b);
        if (typeof left === 'number' && typeof right === 'number') return (left - right) * dir;
        return String(left).localeCompare(String(right), undefined, { sensitivity: 'base' }) * dir;
      });
    }
    return next;
  }, [rows, query, searchText, columns, sortId, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);
  // Only show detail for rows still visible after search/filter chips.
  const selected = filtered.find(row => rowId(row) === selectedId) ?? null;
  const activeDetail = detailTabs.find(tab => tab.id === detailTab) ?? detailTabs[0];

  function toggleSort(id: string) {
    if (sortId === id) setSortDir(current => (current === 'asc' ? 'desc' : 'asc'));
    else {
      setSortId(id);
      setSortDir('asc');
    }
  }

  return (
    <div className="inv-explorer">
      {(searchPlaceholder || toolbar) && <div className="inv-explorer__toolbar">
        <label className="inv-explorer__search">
          <Search size={16} aria-hidden />
          <input
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </label>
        {toolbar}
      </div>}

      {(filterChips.length > 0 || activeFilters.length > 0 || query) && (
        <div className="inv-explorer__chips">
          {filterChips.map(chip => {
            const active = activeFilters.includes(chip.id);
            return (
              <button
                key={chip.id}
                type="button"
                className={`inv-explorer__chip ${active ? 'is-active' : ''}`}
                onClick={() => {
                  onToggleFilter?.(chip.id);
                  setPage(0);
                }}
              >
                {chip.label}
                {active ? <X size={12} aria-hidden /> : null}
              </button>
            );
          })}
          {query ? (
            <button
              type="button"
              className="inv-explorer__chip is-active"
              onClick={() => {
                setQuery('');
                setPage(0);
              }}
            >
              “{query}”
              <X size={12} aria-hidden />
            </button>
          ) : null}
          {(activeFilters.length > 0 || query) && (
            <button
              type="button"
              className="inv-explorer__clear"
              onClick={() => {
                onClearFilters?.();
                setQuery('');
                setPage(0);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      <div className="inv-explorer__meta">
        <span>
          {filtered.length} result{filtered.length === 1 ? '' : 's'}
        </span>
        <div className="inv-explorer__pager">
          <button type="button" aria-label="Previous page" disabled={safePage <= 0} onClick={() => setPage(value => Math.max(0, value - 1))}>
            <ChevronLeft size={16} />
          </button>
          <span>
            {safePage + 1} / {pageCount}
          </span>
          <button
            type="button"
            aria-label="Next page"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage(value => Math.min(pageCount - 1, value + 1))}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="inv-explorer__table-wrap">
        <table className="inv-explorer__table">
          <thead>
            <tr>
              {columns.map(column => {
                const active = sortId === column.id;
                return (
                  <th key={column.id} className={column.className}>
                    {column.sortValue ? (
                      <button type="button" className={`inv-explorer__sort ${active ? 'is-active' : ''}`} onClick={() => toggleSort(column.id)}>
                        {column.label}
                        <span aria-hidden>{active ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}</span>
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.map(row => {
              const id = rowId(row);
              const selectedRow = id === selectedId;
              const detail = rowDetail?.(row);
              return (
                <Fragment key={id}>
                <tr
                  className={selectedRow ? 'is-selected' : undefined}
                  tabIndex={0}
                  aria-selected={selectedRow}
                  onClick={() => onSelect(row)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelect(row);
                    }
                  }}
                >
                  {columns.map(column => (
                    <td key={column.id} className={column.className}>
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
                {detail && <tr className="inv-explorer__subrow"><td colSpan={columns.length}>{detail}</td></tr>}
                </Fragment>
              );
            })}
            {pageRows.length === 0 && (
              <tr>
                <td colSpan={columns.length}>{emptyMessage}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showDetail ? (
        selected && activeDetail ? (
          <section className="inv-explorer__detail" aria-label={detailTitle(selected)}>
            <header className="inv-explorer__detail-head">
              <h3>{detailTitle(selected)}</h3>
            </header>
            {detailTabs.length > 1 ? (
              <div className="inv-explorer__detail-tabs" role="tablist" aria-label="Row details">
                {detailTabs.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeDetail.id === tab.id}
                    className={activeDetail.id === tab.id ? 'is-active' : undefined}
                    onClick={() => setDetailTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="inv-explorer__detail-body">{activeDetail.render(selected)}</div>
          </section>
        ) : (
          <p className="inv-explorer__hint">{emptyDetailHint}</p>
        )
      ) : null}
    </div>
  );
}
