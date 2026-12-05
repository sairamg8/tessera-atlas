interface TablePaginationProps {
  pageSize: number;
  filteredCount: number;
  startIdx: number;
  pageLength: number;
  safePage: number;
  totalPages: number;
  onChangePageSize: (pageSize: number) => void;
  onRequestCustomPageSize: () => void;
  setPage: (update: number | ((page: number) => number)) => void;
}

export function TablePagination({ pageSize, filteredCount, startIdx, pageLength, safePage, totalPages, onChangePageSize, onRequestCustomPageSize, setPage }: TablePaginationProps) {
  return (
    <div className={`pagination-bar${totalPages <= 1 ? " is-single-page" : ""}`}>
      <div className="pagination-rows-meta">
        <span>Rows:</span>
        <select
          className="select-pill"
          value={[5, 10, 15, 25, 50, 100].includes(pageSize) ? String(pageSize) : "custom_current"}
          onChange={(e) => {
            if (e.target.value === "custom") onRequestCustomPageSize();
            else if (e.target.value !== "custom_current") {
              onChangePageSize(Number(e.target.value));
              setPage(1);
            }
          }}
        >
          <option value="5">5</option>
          <option value="10">10</option>
          <option value="15">15</option>
          <option value="25">25</option>
          <option value="50">50</option>
          <option value="100">100</option>
          {![5, 10, 15, 25, 50, 100].includes(pageSize) && (
            <option value="custom_current">{pageSize} (Custom)</option>
          )}
          <option value="custom">Custom…</option>
        </select>
        <span className="pagination-count-label">
          {filteredCount ? `Showing ${startIdx + 1}–${Math.min(filteredCount, startIdx + pageLength)} of ${filteredCount}` : "0 results"}
        </span>
      </div>

      <div className="pagination-nav-controls">
        <button type="button" className="pill-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
          ← Prev
        </button>
        <span className="pagination-page-label">
          Page {safePage} of {totalPages}
        </span>
        <button type="button" className="pill-btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
          Next →
        </button>
      </div>
    </div>
  );
}
