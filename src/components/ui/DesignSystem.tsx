// src/components/ui/DesignSystem.tsx
import { useEffect, useMemo, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  AlertCircle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileEdit,
  Info,
  Loader2,
  PauseCircle,
  Search,
  X,
} from "lucide-react";

const BASE_BTN =
  "inline-flex items-center justify-center gap-2 rounded-[var(--lg-radius-sm)] text-[13px] leading-none font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] focus-visible:ring-offset-1 disabled:opacity-50 disabled:pointer-events-none min-h-[36px] sm:min-h-[34px]";

interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}

export function PrimaryButton({
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ActionButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${BASE_BTN} bg-[var(--lg-accent-primary)] px-4 py-2 text-white hover:bg-[var(--lg-accent-primary-hover)] ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function SecondaryButton({
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ActionButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${BASE_BTN} border border-[var(--lg-border-default)] bg-[var(--lg-surface-card)] px-3.5 py-2 text-[var(--lg-text-primary)] hover:bg-[var(--lg-hover-surface)] hover:border-[var(--lg-border-strong)] ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function TertiaryButton({
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ActionButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${BASE_BTN} px-3 py-2 text-[var(--lg-text-muted)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)] ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function DestructiveButton({
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ActionButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${BASE_BTN} border border-[var(--lg-error-border)] bg-[var(--lg-error-bg)] px-3.5 py-2 text-[var(--lg-error-text)] hover:bg-red-100 ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" /> : icon}
      <span>{children}</span>
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  tone?: "neutral" | "success" | "danger";
  children: ReactNode;
}

export function IconButton({
  label,
  tone = "neutral",
  children,
  className = "",
  type = "button",
  ...rest
}: IconButtonProps) {
  const toneCls =
    tone === "success"
      ? "border-[var(--lg-success-border)] bg-[var(--lg-success-bg)] text-[var(--lg-success-text)] hover:bg-emerald-100"
      : tone === "danger"
      ? "border-[var(--lg-error-border)] bg-[var(--lg-error-bg)] text-[var(--lg-error-text)] hover:bg-red-100"
      : "border-[var(--lg-border-default)] bg-[var(--lg-surface-card)] text-[var(--lg-text-muted)] hover:bg-[var(--lg-hover-surface)] hover:text-[var(--lg-text-primary)]";
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-[var(--lg-radius-sm)] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] disabled:opacity-45 disabled:pointer-events-none ${toneCls} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface BreadcrumbSegment {
  label: string;
  onClick?: () => void;
}

export function Breadcrumbs({ items }: { items: BreadcrumbSegment[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs font-medium text-[var(--lg-text-muted)] min-w-0">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <div key={item.label + idx} className="flex items-center gap-1.5 min-w-0">
            {idx > 0 && <span aria-hidden="true" className="text-[var(--lg-border-strong)]">/</span>}
            {item.onClick && !isLast ? (
              <button
                type="button"
                onClick={item.onClick}
                className="truncate hover:text-[var(--lg-text-primary)] focus-visible:outline-none focus-visible:underline"
              >
                {item.label}
              </button>
            ) : (
              <span className={`truncate ${isLast ? "font-semibold text-[var(--lg-text-primary)]" : ""}`}>
                {item.label}
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export function PageHeader({
  title,
  description,
  meta,
  primaryAction,
  secondaryActions,
}: {
  title: string;
  description?: string;
  meta?: ReactNode;
  primaryAction?: ReactNode;
  secondaryActions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-[var(--lg-border-subtle)] pb-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="lg-page-title">{title}</h1>
          {meta}
        </div>
        {description && <p className="lg-secondary max-w-3xl">{description}</p>}
      </div>
      {(secondaryActions || primaryAction) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {secondaryActions}
          {primaryAction}
        </div>
      )}
    </div>
  );
}

export function SectionHeader({
  title,
  description,
  actions,
  level = "section",
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  level?: "section" | "card";
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        {level === "card" ? (
          <h3 className="lg-card-title">{title}</h3>
        ) : (
          <h2 className="lg-section-title">{title}</h2>
        )}
        {description && <p className="lg-secondary mt-0.5">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  sublabel,
  onClick,
  active = false,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  const baseCls = `lg-card p-4 text-left transition-colors ${
    active ? "!border-[var(--lg-accent-primary)] !bg-[var(--lg-accent-primary-soft)]" : ""
  }`;
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseCls} w-full hover:!border-[var(--lg-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)]`}
      >
        <div className="text-xs font-medium text-[var(--lg-text-muted)] truncate">{label}</div>
        <div className="mt-1.5 lg-kpi">{value}</div>
        {sublabel && <div className="mt-1 lg-meta truncate">{sublabel}</div>}
      </button>
    );
  }
  return (
    <div className={baseCls}>
      <div className="text-xs font-medium text-[var(--lg-text-muted)] truncate">{label}</div>
      <div className="mt-1.5 lg-kpi">{value}</div>
      {sublabel && <div className="mt-1 lg-meta truncate">{sublabel}</div>}
    </div>
  );
}

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

export function StatusIndicator({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: StatusTone;
}) {
  const norm = label.toLowerCase();
  const isSpinning = norm === "processing" || norm === "running";
  const isPaused = norm === "paused";
  const isArchived = norm === "archived";
  const isDraft = norm === "draft";

  const icon = isSpinning ? (
    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
  ) : isPaused ? (
    <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : isArchived ? (
    <Archive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : isDraft ? (
    <FileEdit className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : tone === "success" ? (
    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : tone === "warning" ? (
    <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : tone === "error" ? (
    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : tone === "info" ? (
    <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
  ) : null;

  const toneCls = {
    success: "text-[var(--lg-success-text)]",
    warning: "text-[var(--lg-warning-text)]",
    error: "text-[var(--lg-error-text)]",
    info: "text-[var(--lg-info-text)]",
    neutral: "text-[var(--lg-text-muted)]",
  }[tone];

  return (
    <span className={`inline-flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap ${toneCls}`}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

export function toneForStatus(status: string): StatusTone {
  const s = status.toLowerCase();
  if (["approved", "succeeded", "completed", "active", "observed", "verified", "ok", "live"].includes(s)) {
    return "success";
  }
  if (["pending", "pending_review", "awaiting_approval", "paused", "draft"].includes(s)) {
    return "warning";
  }
  if (["rejected", "failed", "cancelled", "error"].includes(s)) {
    return "error";
  }
  if (["processing", "running", "user_entered", "published_experimental"].includes(s)) {
    return "info";
  }
  if (["archived"].includes(s)) {
    return "neutral";
  }
  return "neutral";
}

export function FeedbackBanners({
  msg,
  err,
  onClearMsg,
  onClearErr,
}: {
  msg: string | null;
  err: string | null;
  onClearMsg?: () => void;
  onClearErr?: () => void;
}) {
  if (!msg && !err) return null;
  return (
    <div className="space-y-2">
      {msg && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[var(--lg-radius-sm)] border border-[var(--lg-success-border)] bg-[var(--lg-success-bg)] px-3.5 py-2.5 text-[13px] font-medium leading-[1.45] text-[var(--lg-success-text)]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{msg}</span>
          </span>
          {onClearMsg && (
            <button
              type="button"
              onClick={onClearMsg}
              aria-label="Dismiss status message"
              className="text-[var(--lg-success-text)] hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] rounded"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {err && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-[var(--lg-radius-sm)] border border-[var(--lg-error-border)] bg-[var(--lg-error-bg)] px-3.5 py-2.5 text-[13px] font-medium leading-[1.45] text-[var(--lg-error-text)]"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{err}</span>
          </span>
          {onClearErr && (
            <button
              type="button"
              onClick={onClearErr}
              aria-label="Dismiss error message"
              className="text-[var(--lg-error-text)] hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lg-focus-ring)] rounded"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="lg-card p-8 text-center space-y-3">
      {icon && <div className="mx-auto flex justify-center text-[var(--lg-text-muted)]">{icon}</div>}
      <div className="space-y-1.5">
        <h3 className="lg-card-title">{title}</h3>
        <p className="mx-auto max-w-md lg-secondary">{description}</p>
      </div>
      {action && <div className="pt-1 flex justify-center">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading workspace data...", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className="lg-card p-4 space-y-3" aria-busy="true" aria-label={label}>
      <div className="flex items-center gap-2 text-[13px] text-[var(--lg-text-muted)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--lg-accent-primary)]" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div className="space-y-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-8 w-full rounded-[var(--lg-radius-xs)] bg-[var(--lg-surface-panel)] animate-pulse" />
        ))}
      </div>
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = "Filter...",
  ariaLabel = "Search table",
  className = "",
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lg-text-muted)]" aria-hidden="true" />
      <input
        type="search"
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="lg-input w-full pl-8 pr-3 py-1.5"
      />
    </div>
  );
}

export function FilterBar({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[var(--lg-radius-md)] border border-[var(--lg-border-subtle)] bg-[var(--lg-surface-card)] px-3.5 py-2.5">
      {children}
    </div>
  );
}

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  width?: string;
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  loading = false,
  emptyTitle = "No records found",
  emptyDescription = "No entries match your current selection.",
  emptyAction,
  pageSize = 8,
  defaultSortKey,
  defaultSortDir = "desc",
  onRowClick,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  pageSize?: number;
  defaultSortKey?: string;
  defaultSortDir?: "asc" | "desc";
  onRowClick?: (row: T) => void;
}) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(defaultSortDir);
  const [page, setPage] = useState(1);

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const getter = col.sortValue;
    return [...rows].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (typeof av === "number" && typeof bv === "number") {
        return sortDir === "asc" ? av - bv : bv - av;
      }
      return sortDir === "asc"
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
  }, [rows, columns, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [rows.length]);

  if (loading) {
    return <LoadingState rows={4} />;
  }

  if (rows.length === 0) {
    return (
      <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
    );
  }

  function handleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  return (
    <div className="lg-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[13px] leading-[1.45]">
          <thead>
            <tr className="border-b border-[var(--lg-border-subtle)] bg-[var(--lg-surface-panel)] text-xs font-semibold leading-[1.35] text-[var(--lg-text-secondary)]">
              {columns.map((col) => {
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${
                      col.align === "right" ? "text-right" : "text-left"
                    }`}
                  >
                    {col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        className={`inline-flex items-center gap-1 hover:text-[var(--lg-text-primary)] focus-visible:outline-none focus-visible:underline ${
                          col.align === "right" ? "flex-row-reverse" : ""
                        }`}
                      >
                        <span>{col.header}</span>
                        {isSorted ? (
                          sortDir === "asc" ? (
                            <ArrowUp className="h-3 w-3 text-[var(--lg-accent-primary)]" aria-hidden="true" />
                          ) : (
                            <ArrowDown className="h-3 w-3 text-[var(--lg-accent-primary)]" aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 text-[var(--lg-text-muted)]" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--lg-border-subtle)]">
            {pagedRows.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`transition-colors ${
                  onRowClick
                    ? "cursor-pointer hover:bg-[var(--lg-row-selected)]"
                    : "hover:bg-[var(--lg-row-hover)]"
                }`}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-3.5 py-2.5 align-top ${
                      col.align === "right" ? "text-right lg-num" : "text-left"
                    }`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sortedRows.length > pageSize && (
        <div className="flex items-center justify-between border-t border-[var(--lg-border-subtle)] bg-[var(--lg-surface-panel-subtle)] px-3.5 py-2 text-xs text-[var(--lg-text-muted)]">
          <span className="lg-num font-medium">
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, sortedRows.length)} of{" "}
            {sortedRows.length}
          </span>
          <div className="flex items-center gap-1">
            <IconButton
              label="Previous page"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <span className="px-2 lg-num font-medium text-[var(--lg-text-secondary)]">
              {safePage} / {totalPages}
            </span>
            <IconButton
              label="Next page"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--lg-surface-backdrop)] p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`lg-modal w-full ${maxWidth} overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--lg-border-subtle)] px-5 py-4">
          <div>
            <h3 className="lg-card-title">{title}</h3>
            {description && <p className="lg-secondary mt-0.5">{description}</p>}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
        <div className="p-5 max-h-[75vh] overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--lg-border-subtle)] bg-[var(--lg-surface-panel-subtle)] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function DetailDrawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[var(--lg-surface-backdrop)]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="lg-drawer flex h-full w-full max-w-lg flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--lg-border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h3 className="lg-card-title break-words">{title}</h3>
            {subtitle && <p className="lg-secondary mt-0.5 break-words">{subtitle}</p>}
          </div>
          <IconButton label="Close details" onClick={onClose}>
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--lg-border-subtle)] bg-[var(--lg-surface-panel-subtle)] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = false,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="max-w-md"
      footer={
        <>
          <TertiaryButton onClick={onClose} disabled={loading}>
            Cancel
          </TertiaryButton>
          {destructive ? (
            <DestructiveButton onClick={onConfirm} loading={loading}>
              {confirmLabel}
            </DestructiveButton>
          ) : (
            <PrimaryButton onClick={onConfirm} loading={loading}>
              {confirmLabel}
            </PrimaryButton>
          )}
        </>
      }
    >
      <p className="lg-body">{message}</p>
    </Modal>
  );
}
