'use client';

/**
 * RekapShift — Laporan Penggajian & Slip Gaji Per Shift (Corporate Ledger UI)
 * - 1 File Excel Lengkap (4 Sheet: Ringkasan Bagi Hasil, Rekap Gaji Per Shift,
 *   Semua Slip Gaji siap cetak A4 per shift, Log Pertemuan & Audit Kas)
 * - Tampilan bersih bergaya ledger akuntansi (tanpa badge warna-warni / pastel belang)
 */

import { Fragment, useState, useEffect, useCallback, useMemo } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  Loader2,
  RefreshCw,
  Clock,
  Download,
  Search,
  Copy,
  Check,
  Printer,
  Package,
  ShieldAlert,
  X,
  RotateCcw,
  FileText,
  Calendar,
} from 'lucide-react';
import { formatRupiah } from './shared';
import { useTableSelection } from '@/hooks/useTableSelection';
import { SelectAllCheckbox, SelectedRowsBar } from '@/components/admin/SelectedRowsBar';
import {
  createWiramartWorkbook,
  downloadWorkbookBlob,
  exportSelectedRowsToExcel,
  formatWibDateTime,
  toSafeExcelNum,
  todayWibSlug,
} from '@/lib/utils/exportSelectedExcel';
import {
  appendFullPayrollWorkbookSheets,
  formatMemberCompactLabel,
  getMemberStatusLabel,
  type PayrollWorkbookInput,
} from '@/lib/utils/payrollSlipExcelBuilder';
import {
  HARI_ORDER,
  computeGroupAttendanceFromSessions,
  formatCashCategory,
  formatGroupedDates,
  formatShortDate,
  formatTime,
  getTodayWib,
  isExcludedClientAccount,
  type DailyShiftSession,
  type PerShiftData,
  type RekapShiftProps,
  type ShiftTeamGroup,
} from './shiftSlipTypes';
import {
  buildAllShiftsWaText,
  buildGroupSlipWaText,
  openPrintAllSlips,
  openPrintSingleSlip,
} from './shiftSlipPrint';
import ShiftSlipModal from './ShiftSlipModal';

export type {
  AttendeeRow,
  ConsignmentDaySummary,
  EmpSummary,
  PerShiftData,
  PeriodKey,
  RekapShiftProps,
  ScheduleTeamMember,
  ShiftCashMovementDetail,
  ShiftRow,
} from './shiftSlipTypes';

const SCOPED_STYLES = `
  .rs-root {
    --rs-ink: hsl(222 47% 11%);
    --rs-muted: hsl(215 16% 45%);
    --rs-subtle: hsl(215 14% 58%);
    --rs-border: hsl(214 20% 89%);
    --rs-border-strong: hsl(214 18% 80%);
    --rs-surface: #ffffff;
    --rs-surface-alt: hsl(210 20% 98%);
    --rs-accent: hsl(150 60% 24%);
    --rs-accent-hover: hsl(150 62% 20%);
    --rs-accent-soft: hsl(150 45% 96%);
    --rs-amber: hsl(32 85% 36%);
    --rs-crimson: hsl(0 72% 44%);
    margin-bottom: var(--space-8);
    color: var(--rs-ink);
  }
  .rs-num {
    font-variant-numeric: tabular-nums;
  }

  /* Control Bar */
  .rs-controls {
    background: var(--rs-surface);
    border: 1px solid var(--rs-border);
    border-radius: 10px;
    margin-bottom: 12px;
  }
  .rs-controls-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
  }
  .rs-controls-row + .rs-controls-row {
    border-top: 1px solid var(--rs-border);
    background: var(--rs-surface-alt);
    border-radius: 0 0 10px 10px;
  }
  .rs-period-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .rs-tab-strip {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 7px;
    background: hsl(210 20% 95%);
    border: 1px solid var(--rs-border);
  }
  .rs-tab-btn {
    padding: 5px 10px;
    min-height: 32px;
    border-radius: 5px;
    border: none;
    background: transparent;
    color: var(--rs-muted);
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s cubic-bezier(0.16, 1, 0.3, 1), color 0.15s cubic-bezier(0.16, 1, 0.3, 1);
    white-space: nowrap;
  }
  .rs-tab-btn:hover { color: var(--rs-ink); }
  .rs-tab-btn.is-active {
    background: var(--rs-surface);
    color: var(--rs-ink);
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  }
  .rs-tab-btn:focus-visible,
  .rs-btn:focus-visible,
  .rs-icon-btn:focus-visible,
  .rs-month-btn:focus-visible,
  .rs-link-btn:focus-visible {
    outline: 2px solid var(--rs-accent);
    outline-offset: 2px;
  }
  .rs-month-btn {
    padding: 4px 10px;
    min-height: 32px;
    border-radius: 6px;
    border: 1px solid var(--rs-border);
    background: var(--rs-surface);
    color: var(--rs-muted);
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 0.15s cubic-bezier(0.16, 1, 0.3, 1), color 0.15s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .rs-month-btn:hover { border-color: var(--rs-border-strong); color: var(--rs-ink); }
  .rs-month-btn.is-active {
    border-color: var(--rs-accent);
    color: var(--rs-accent);
    background: var(--rs-accent-soft);
  }
  .rs-date-input {
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 6px;
    border: 1px solid var(--rs-border-strong);
    background: var(--rs-surface);
    color: var(--rs-ink);
    font-size: 0.82rem;
    font-weight: 600;
  }
  .rs-search-wrap {
    position: relative;
    flex: 1 1 220px;
    max-width: 320px;
  }
  .rs-search-icon {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--rs-subtle);
    pointer-events: none;
  }
  .rs-search-input {
    width: 100%;
    min-height: 36px;
    padding: 6px 10px 6px 32px;
    border-radius: 7px;
    border: 1px solid var(--rs-border-strong);
    background: var(--rs-surface);
    color: var(--rs-ink);
    font-size: 0.82rem;
  }
  .rs-search-input:focus {
    outline: none;
    border-color: var(--rs-accent);
  }

  /* Buttons */
  .rs-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    padding: 6px 12px;
    border-radius: 7px;
    font-size: 0.79rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 0.15s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.15s cubic-bezier(0.16, 1, 0.3, 1), color 0.15s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .rs-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .rs-btn--primary {
    background: var(--rs-accent);
    color: #ffffff;
    border: 1px solid var(--rs-accent);
  }
  .rs-btn--primary:hover:not(:disabled) {
    background: var(--rs-accent-hover);
    border-color: var(--rs-accent-hover);
  }
  .rs-btn--secondary {
    background: var(--rs-surface);
    color: var(--rs-ink);
    border: 1px solid var(--rs-border-strong);
  }
  .rs-btn--secondary:hover:not(:disabled) {
    background: hsl(210 20% 96%);
    border-color: hsl(215 16% 68%);
  }
  .rs-btn--ghost {
    background: transparent;
    color: var(--rs-muted);
    border: 1px solid var(--rs-border);
  }
  .rs-btn--ghost:hover:not(:disabled) {
    background: var(--rs-surface);
    color: var(--rs-ink);
    border-color: var(--rs-border-strong);
  }
  .rs-btn--sm {
    min-height: 30px;
    padding: 4px 9px;
    font-size: 0.75rem;
  }
  .rs-icon-btn {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    border: 1px solid var(--rs-border);
    background: var(--rs-surface);
    color: var(--rs-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 0.15s cubic-bezier(0.16, 1, 0.3, 1), color 0.15s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .rs-icon-btn:hover:not(:disabled) {
    background: var(--rs-surface-alt);
    color: var(--rs-ink);
    border-color: var(--rs-border-strong);
  }
  .rs-icon-btn.is-open {
    background: var(--rs-ink);
    color: #ffffff;
    border-color: var(--rs-ink);
  }
  .rs-link-btn {
    background: none;
    border: none;
    padding: 0;
    color: var(--rs-accent);
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
  }
  .rs-link-btn:hover { text-decoration: underline; }

  /* Horizontal Summary Strip */
  .rs-summary-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    background: var(--rs-surface);
    border: 1px solid var(--rs-border);
    border-radius: 10px;
    margin-bottom: 12px;
    overflow: hidden;
  }
  .rs-summary-cell {
    padding: 13px 16px;
    border-right: 1px solid var(--rs-border);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .rs-summary-cell:last-child { border-right: none; }
  .rs-summary-lbl {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--rs-muted);
    letter-spacing: 0.01em;
  }
  .rs-summary-val {
    font-size: 1.18rem;
    font-weight: 800;
    color: var(--rs-ink);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
  }
  .rs-summary-val--accent { color: var(--rs-accent); }
  .rs-summary-sub {
    font-size: 0.72rem;
    color: var(--rs-subtle);
    font-variant-numeric: tabular-nums;
  }

  /* Main Ledger Table */
  .rs-ledger-card {
    background: var(--rs-surface);
    border: 1px solid var(--rs-border);
    border-radius: 10px;
    overflow: hidden;
  }
  .rs-ledger-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .rs-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
  }
  .rs-table thead tr {
    background: var(--rs-surface-alt);
    border-bottom: 1px solid var(--rs-border-strong);
  }
  .rs-table th {
    padding: 10px 12px;
    font-size: 0.7rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--rs-muted);
    white-space: nowrap;
    text-align: left;
  }
  .rs-table td {
    padding: 11px 12px;
    border-bottom: 1px solid hsl(214 20% 93%);
    vertical-align: top;
  }
  .rs-row-main {
    cursor: pointer;
    transition: background-color 0.14s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .rs-row-main:hover { background: var(--rs-surface-alt); }
  .rs-row-main.is-selected { background: var(--rs-accent-soft); }
  .rs-row-main.is-expanded { background: var(--rs-surface-alt); }
  .rs-row-main.is-expanded td { border-bottom-color: transparent; }

  .rs-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 99px;
    flex-shrink: 0;
  }
  .rs-dot--pagi { background: hsl(35 90% 48%); }
  .rs-dot--siang { background: hsl(221 72% 52%); }

  .rs-member-inline {
    line-height: 1.5;
    color: hsl(222 30% 22%);
    font-size: 0.79rem;
  }
  .rs-tag-note {
    font-size: 0.7rem;
    font-weight: 600;
    margin-left: 3px;
  }
  .rs-tag-note--muted { color: var(--rs-subtle); }
  .rs-tag-note--amber { color: var(--rs-amber); }

  .rs-tfoot td {
    padding: 11px 12px;
    background: var(--rs-surface-alt);
    border-top: 2px solid var(--rs-border-strong);
    border-bottom: none;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  /* Expanded Nested Detail */
  .rs-detail-cell {
    padding: 0 14px 14px 44px !important;
    background: var(--rs-surface-alt);
    border-bottom: 1px solid var(--rs-border-strong) !important;
  }
  .rs-detail-panel {
    background: var(--rs-surface);
    border: 1px solid var(--rs-border);
    border-left: 2px solid var(--rs-accent);
    border-radius: 8px;
    overflow: hidden;
  }
  .rs-detail-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--rs-border);
    background: var(--rs-surface-alt);
  }
  .rs-detail-metrics {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 16px;
    font-size: 0.77rem;
    color: var(--rs-muted);
  }
  .rs-detail-metrics strong {
    color: var(--rs-ink);
    font-variant-numeric: tabular-nums;
  }
  .rs-subtable {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.78rem;
  }
  .rs-subtable th {
    padding: 8px 12px;
    background: #ffffff;
    border-bottom: 1px solid var(--rs-border);
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--rs-subtle);
  }
  .rs-subtable td {
    padding: 8px 12px;
    border-bottom: 1px solid hsl(214 20% 94%);
    vertical-align: middle;
  }
  .rs-subtable tr:last-child td { border-bottom: none; }

  .rs-audit-box {
    background: var(--rs-surface-alt);
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 0.76rem;
  }
  .rs-audit-line {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    color: var(--rs-muted);
    font-variant-numeric: tabular-nums;
  }
  .rs-audit-line strong { color: var(--rs-ink); }
  .rs-mv-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 5px 10px;
    background: var(--rs-surface);
    border: 1px solid var(--rs-border);
    border-radius: 6px;
  }

  /* Status text (restrained, no loud fills) */
  .rs-status-tag {
    font-size: 0.72rem;
    font-weight: 600;
  }
  .rs-status-tag--plain { color: var(--rs-muted); font-weight: 500; }
  .rs-status-tag--muted { color: var(--rs-subtle); }
  .rs-status-tag--amber { color: var(--rs-amber); }
  .rs-status-tag--crimson { color: var(--rs-crimson); }
  .rs-status-tag--ok { color: var(--rs-accent); }

  /* Slip Modal */
  .rs-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1150;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(15, 23, 42, 0.5);
    backdrop-filter: blur(3px);
  }
  .rs-slip-modal {
    background: #ffffff;
    border: 1px solid var(--rs-border);
    border-radius: 12px;
    width: 100%;
    max-width: 640px;
    max-height: 92dvh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 24px 48px -16px rgba(15, 23, 42, 0.25);
  }
  .rs-slip-head {
    padding: 16px 20px 14px;
    border-bottom: 2px solid var(--rs-ink);
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }
  .rs-slip-eyebrow {
    font-size: 0.67rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--rs-muted);
    text-transform: uppercase;
  }
  .rs-slip-title {
    margin: 3px 0 0;
    font-size: 1.08rem;
    font-weight: 800;
    color: var(--rs-ink);
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }
  .rs-slip-time {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--rs-muted);
  }
  .rs-slip-sub {
    font-size: 0.76rem;
    color: var(--rs-subtle);
    margin-top: 2px;
  }
  .rs-slip-body {
    padding: 16px 20px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .rs-slip-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    border: 1px solid var(--rs-border);
    border-radius: 8px;
    overflow: hidden;
  }
  .rs-slip-metric {
    padding: 10px 12px;
    border-right: 1px solid var(--rs-border);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .rs-slip-metric:last-child { border-right: none; }
  .rs-slip-metric--total {
    background: var(--rs-surface-alt);
    border-bottom: 2px solid var(--rs-accent);
  }
  .rs-slip-metric-lbl {
    font-size: 0.67rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--rs-muted);
  }
  .rs-slip-metric-val {
    font-size: 0.94rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--rs-ink);
  }
  .rs-slip-metric-val--total {
    font-size: 1.08rem;
    font-weight: 800;
    color: var(--rs-accent);
  }
  .rs-slip-sec-title {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--rs-muted);
    margin-bottom: 6px;
  }
  .rs-slip-table-wrap {
    border: 1px solid var(--rs-border);
    border-radius: 7px;
    overflow-x: auto;
  }
  .rs-slip-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.79rem;
  }
  .rs-slip-table th {
    padding: 7px 10px;
    background: var(--rs-surface-alt);
    border-bottom: 1px solid var(--rs-border);
    font-size: 0.69rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--rs-muted);
    text-align: left;
  }
  .rs-slip-table td {
    padding: 7px 10px;
    border-bottom: 1px solid hsl(214 20% 94%);
  }
  .rs-slip-table tbody tr:last-child td { border-bottom: none; }
  .rs-slip-tfoot td {
    background: var(--rs-surface-alt);
    border-top: 1.5px solid var(--rs-border-strong);
    font-weight: 700;
  }
  .rs-slip-foot {
    padding: 12px 20px;
    border-top: 1px solid var(--rs-border);
    background: var(--rs-surface-alt);
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Responsive */
  .rs-desktop { display: block; }
  .rs-mobile { display: none; }
  @media (max-width: 1024px) {
    .rs-summary-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rs-summary-cell:nth-child(2) { border-right: none; }
    .rs-summary-cell:nth-child(1),
    .rs-summary-cell:nth-child(2) { border-bottom: 1px solid var(--rs-border); }
  }
  @media (max-width: 768px) {
    .rs-desktop { display: none; }
    .rs-mobile { display: flex; flex-direction: column; gap: 10px; }
    .rs-search-wrap { max-width: 100%; flex-basis: 100%; }
    .rs-slip-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rs-slip-metric:nth-child(2) { border-right: none; }
    .rs-slip-metric:nth-child(1),
    .rs-slip-metric:nth-child(2) { border-bottom: 1px solid var(--rs-border); }
  }
`;

export default function RekapShift({
  dateFrom: propDateFrom,
  dateTo: propDateTo,
  externalViewMode,
}: RekapShiftProps) {
  const todayWib = useMemo(() => getTodayWib(), []);
  const currentMonthWib = useMemo(() => todayWib.slice(0, 7), [todayWib]);
  const selection = useTableSelection();

  const [filterMode, setFilterMode] = useState<
    'monthly' | 'daily' | 'range' | 'october' | 'november' | 'oct_nov' | 'all'
  >(propDateFrom && propDateTo ? 'range' : 'monthly');

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthWib);
  const [selectedDate, setSelectedDate] = useState<string>(propDateFrom || todayWib);
  const [rangeStart, setRangeStart] = useState<string>(propDateFrom || `${currentMonthWib}-01`);
  const [rangeEnd, setRangeEnd] = useState<string>(propDateTo || todayWib);

  const [internalViewMode, setInternalViewMode] = useState<'groups' | 'daily_combined'>('groups');
  const viewMode = externalViewMode ?? internalViewMode;
  const [filterSesi, setFilterSesi] = useState<'Semua' | 'Pagi' | 'Siang'>('Semua');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [slipPreviewGroup, setSlipPreviewGroup] = useState<ShiftTeamGroup | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);
  const [loadedState, setLoadedState] = useState<{
    key: string;
    data: PerShiftData | null;
    error: string;
  } | null>(null);
  const [exportLoading, setExportLoading] = useState(false);
  const [copiedSlipKey, setCopiedSlipKey] = useState<string | null>(null);
  const [expandedCashSessions, setExpandedCashSessions] = useState<Record<string, boolean>>({});
  const [overrideTarget, setOverrideTarget] = useState<{
    shiftId: string;
    tanggal: string;
    sesi: string;
    mode: 'CANCEL_DEDUCTION' | 'RESTORE_DEDUCTION';
    amount: number;
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideSubmitting, setOverrideSubmitting] = useState(false);
  const [overrideError, setOverrideError] = useState('');

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (filterMode === 'monthly') params.set('month', selectedMonth);
    else if (filterMode === 'daily') params.set('date', selectedDate);
    else if (filterMode === 'range') {
      params.set('dateFrom', rangeStart);
      params.set('dateTo', rangeEnd);
    } else {
      params.set('period', filterMode);
    }
    return params.toString();
  }, [filterMode, selectedMonth, selectedDate, rangeStart, rangeEnd]);

  const requestKey = `${queryString}:${refreshTick}`;
  const loading = !loadedState || loadedState.key !== requestKey;
  const data = loadedState?.data ?? null;
  const error = loadedState?.key === requestKey ? loadedState.error : '';

  const fetchData = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const key = requestKey;
    fetch(`/api/admin/laporan/per-shift?${queryString}`)
      .then(async (res) => {
        const json = (await res.json()) as {
          success?: boolean;
          data?: PerShiftData;
          error?: string;
        };
        if (!active) return;
        if (!res.ok || !json.success || !json.data) {
          setLoadedState({
            key,
            data: null,
            error: json.error ?? 'Gagal mengambil data laporan per shift',
          });
          return;
        }
        setLoadedState({ key, data: json.data, error: '' });
      })
      .catch((e: unknown) => {
        if (!active) return;
        setLoadedState({
          key,
          data: null,
          error: e instanceof Error ? e.message : 'Terjadi kesalahan jaringan.',
        });
      });
    return () => {
      active = false;
    };
  }, [queryString, requestKey]);

  function shiftDay(days: number) {
    const d = new Date(`${selectedDate}T00:00:00+07:00`);
    d.setDate(d.getDate() + days);
    setSelectedDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d));
  }

  function toggleGroup(groupKey: string) {
    setExpandedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  }

  function toggleCashSession(sessionKey: string) {
    setExpandedCashSessions((prev) => ({ ...prev, [sessionKey]: !prev[sessionKey] }));
  }

  async function handleSubmitOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideTarget) return;
    if (overrideReason.trim().length < 5) {
      setOverrideError('Alasan wajib diisi minimal 5 karakter.');
      return;
    }
    setOverrideSubmitting(true);
    setOverrideError('');
    try {
      const res = await fetch(`/api/admin/shifts/${overrideTarget.shiftId}/shortage-override`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: overrideTarget.mode,
          reason: overrideReason.trim(),
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) {
        setOverrideError(typeof json.error === 'string' ? json.error : 'Gagal menyimpan keputusan.');
        return;
      }
      setOverrideTarget(null);
      setOverrideReason('');
      fetchData();
    } catch {
      setOverrideError('Kesalahan jaringan saat memproses override.');
    } finally {
      setOverrideSubmitting(false);
    }
  }

  // ── Bangun Kelompok Shift (Sinkron 100% antara Tabel, Slip Modal, & Excel) ──
  const allGroups = useMemo<ShiftTeamGroup[]>(() => {
    if (!data) return [];

    const sessionMap = new Map<string, DailyShiftSession>();
    for (const s of data.shifts) {
      if (s.personnelCount === 0 && isExcludedClientAccount(s.kasirName, s.kasirNim)) continue;
      const sKey = `${s.tanggal}-${s.sesi}`;
      const gaji = s.gajiBersih !== undefined ? s.gajiBersih : s.personnelCount > 0 ? s.poolGaji : 0;
      const existing = sessionMap.get(sKey);
      if (!existing) {
        sessionMap.set(sKey, {
          sessionKey: sKey,
          shiftId: s.shiftId,
          tanggal: s.tanggal,
          hari: s.hari,
          sesi: s.sesi,
          slotLabel: s.slotLabel,
          clockIn: s.clockIn,
          clockOut: s.clockOut,
          kasirName: s.kasirName,
          txCount: s.txCount,
          unitsSold: s.unitsSold ?? 0,
          omzet: s.omzet,
          labaKotor: s.labaKotor,
          modalAwal: s.modalAwal,
          cashSales: s.cashSales ?? 0,
          cashOut: s.cashOut ?? 0,
          cashIn: s.cashIn ?? 0,
          actualCash: s.actualCash,
          expectedCash: s.expectedCash,
          discrepancy: s.discrepancy,
          shortageStatus: s.shortageStatus ?? 'NONE',
          shortageGraceUntil: s.shortageGraceUntil ?? null,
          shortageOverrideReason: s.shortageOverrideReason ?? null,
          shortageDeduction: s.shortageDeduction ?? 0,
          upahBersih: gaji,
          auditFlags: s.auditFlags ?? null,
          notes: s.notes ?? null,
          cashMovements: [...(s.cashMovements ?? [])],
          consignmentSummary: s.consignmentSummary ?? null,
          personnel: [...s.personnel],
        });
      } else {
        existing.txCount += s.txCount;
        existing.unitsSold += s.unitsSold ?? 0;
        existing.omzet += s.omzet;
        existing.labaKotor += s.labaKotor;
        existing.cashSales += s.cashSales ?? 0;
        existing.cashOut += s.cashOut ?? 0;
        existing.cashIn += s.cashIn ?? 0;
        existing.upahBersih += gaji;
        if (s.shortageDeduction) existing.shortageDeduction += s.shortageDeduction;
        if (s.shortageStatus && s.shortageStatus !== 'NONE') {
          existing.shortageStatus = s.shortageStatus;
          existing.shortageGraceUntil = s.shortageGraceUntil ?? null;
          existing.shortageOverrideReason = s.shortageOverrideReason ?? null;
        }
        if (s.cashMovements?.length) existing.cashMovements.push(...s.cashMovements);
        if (s.consignmentSummary && !existing.consignmentSummary) {
          existing.consignmentSummary = s.consignmentSummary;
        }
        if (s.discrepancy !== undefined && s.discrepancy !== null) {
          existing.discrepancy = (existing.discrepancy ?? 0) + s.discrepancy;
        }
        if (s.clockOut) existing.clockOut = s.clockOut;
        for (const p of s.personnel) {
          if (!existing.personnel.some((x) => x.employeeId === p.employeeId)) {
            existing.personnel.push(p);
          }
        }
      }
    }

    const groupMap = new Map<string, { hari: string; sesi: 'Pagi' | 'Siang'; sessions: DailyShiftSession[] }>();
    for (const sess of sessionMap.values()) {
      const gKey = `${sess.hari}-${sess.sesi}`;
      const g = groupMap.get(gKey) ?? { hari: sess.hari, sesi: sess.sesi, sessions: [] };
      g.sessions.push(sess);
      groupMap.set(gKey, g);
    }

    const scheduleTeams = data.scheduleTeams ?? {};
    const builtGroups: ShiftTeamGroup[] = [];

    for (const [gKey, g] of groupMap.entries()) {
      if (g.hari === 'Sabtu' || g.hari === 'Minggu') continue;
      g.sessions.sort((a, b) => a.tanggal.localeCompare(b.tanggal));

      const membersAttendance = computeGroupAttendanceFromSessions(g.sessions);
      const anggotaShift =
        membersAttendance.length > 0
          ? membersAttendance.map((m) => ({
              employeeId: m.employeeId,
              fullName: m.fullName,
              nim: m.nim,
              jabatan: m.jabatan,
            }))
          : (scheduleTeams[gKey] ?? []).map((m) => ({
              employeeId: m.employeeId,
              fullName: m.fullName,
              nim: m.nim,
              jabatan: m.jabatan,
            }));

      if (anggotaShift.length === 0) continue;

      builtGroups.push({
        groupKey: gKey,
        hari: g.hari,
        dayOrder: HARI_ORDER[g.hari] ?? 9,
        sesi: g.sesi,
        waktuLabel: g.sesi === 'Pagi' ? '07:30–11:30' : '11:30–15:00',
        shiftTglSummary: formatGroupedDates(g.sessions.map((x) => x.tanggal)),
        anggotaShift,
        membersAttendance,
        totalPersonel: membersAttendance.length > 0 ? membersAttendance.length : anggotaShift.length,
        totalShiftCount: g.sessions.length,
        upahBersih: g.sessions.reduce((s, x) => s + x.upahBersih, 0),
        totalTx: g.sessions.reduce((s, x) => s + x.txCount, 0),
        totalUnitsSold: g.sessions.reduce((s, x) => s + x.unitsSold, 0),
        totalOmzet: g.sessions.reduce((s, x) => s + x.omzet, 0),
        totalLabaKotor: g.sessions.reduce((s, x) => s + x.labaKotor, 0),
        totalShortageDeduction: g.sessions.reduce((s, x) => s + x.shortageDeduction, 0),
        sessions: g.sessions,
      });
    }

    builtGroups.sort((a, b) => {
      if (a.dayOrder !== b.dayOrder) return a.dayOrder - b.dayOrder;
      return a.sesi === 'Pagi' ? -1 : 1;
    });
    return builtGroups;
  }, [data]);

  const filteredGroups = useMemo(() => {
    let list = allGroups;
    if (filterSesi !== 'Semua') list = list.filter((g) => g.sesi === filterSesi);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (g) =>
          g.hari.toLowerCase().includes(q) ||
          g.sesi.toLowerCase().includes(q) ||
          g.shiftTglSummary.toLowerCase().includes(q) ||
          g.membersAttendance.some((m) => m.fullName.toLowerCase().includes(q) || m.nim.toLowerCase().includes(q)) ||
          g.sessions.some((s) => s.tanggal.includes(q) || s.kasirName.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [allGroups, filterSesi, searchQuery]);

  const sesiCounts = useMemo(
    () => ({
      semua: allGroups.length,
      pagi: allGroups.filter((g) => g.sesi === 'Pagi').length,
      siang: allGroups.filter((g) => g.sesi === 'Siang').length,
    }),
    [allGroups],
  );

  const tableTotals = useMemo(
    () =>
      filteredGroups.reduce(
        (acc, g) => {
          acc.totalPersonel += g.totalPersonel;
          acc.totalShiftCount += g.totalShiftCount;
          acc.upahBersih += g.upahBersih;
          acc.totalTx += g.totalTx;
          acc.totalUnits += g.totalUnitsSold;
          acc.totalOmzet += g.totalOmzet;
          acc.totalLabaKotor += g.totalLabaKotor;
          return acc;
        },
        {
          totalPersonel: 0,
          totalShiftCount: 0,
          upahBersih: 0,
          totalTx: 0,
          totalUnits: 0,
          totalOmzet: 0,
          totalLabaKotor: 0,
        },
      ),
    [filteredGroups],
  );

  const groupByKey = useMemo(() => {
    const map = new Map<string, ShiftTeamGroup>();
    for (const g of allGroups) map.set(g.groupKey, g);
    return map;
  }, [allGroups]);

  const pagiSiangSummary = useMemo(() => {
    const empty = () => ({
      shiftCount: 0,
      txCount: 0,
      unitsSold: 0,
      omzet: 0,
      labaKotor: 0,
      upahBersih: 0,
      totalHadir: 0,
      totalTelat: 0,
    });
    const pagi = empty();
    const siang = empty();
    for (const g of allGroups) {
      const target = g.sesi === 'Pagi' ? pagi : siang;
      target.shiftCount += g.totalShiftCount;
      target.txCount += g.totalTx;
      target.unitsSold += g.totalUnitsSold;
      target.omzet += g.totalOmzet;
      target.labaKotor += g.totalLabaKotor;
      target.upahBersih += g.upahBersih;
      for (const sess of g.sessions) {
        target.totalHadir += sess.personnel.length;
        target.totalTelat += sess.personnel.filter((p) => p.lateMinutes > 0).length;
      }
    }
    return {
      pagi,
      siang,
      gabungan: {
        shiftCount: pagi.shiftCount + siang.shiftCount,
        txCount: pagi.txCount + siang.txCount,
        unitsSold: pagi.unitsSold + siang.unitsSold,
        omzet: pagi.omzet + siang.omzet,
        labaKotor: pagi.labaKotor + siang.labaKotor,
        upahBersih: pagi.upahBersih + siang.upahBersih,
        totalHadir: pagi.totalHadir + siang.totalHadir,
        totalTelat: pagi.totalTelat + siang.totalTelat,
      },
    };
  }, [allGroups]);

  const dailyCombinedRows = useMemo(() => {
    const byDate = new Map<
      string,
      { tanggal: string; hari: string; pagi: DailyShiftSession | null; siang: DailyShiftSession | null }
    >();
    for (const g of allGroups) {
      for (const sess of g.sessions) {
        const cur = byDate.get(sess.tanggal) ?? {
          tanggal: sess.tanggal,
          hari: sess.hari,
          pagi: null,
          siang: null,
        };
        if (sess.sesi === 'Pagi') cur.pagi = sess;
        else cur.siang = sess;
        byDate.set(sess.tanggal, cur);
      }
    }
    const q = searchQuery.trim().toLowerCase();
    return Array.from(byDate.values())
      .map((row) => ({
        ...row,
        totalOmzet: (row.pagi?.omzet ?? 0) + (row.siang?.omzet ?? 0),
        totalLabaKotor: (row.pagi?.labaKotor ?? 0) + (row.siang?.labaKotor ?? 0),
        totalTx: (row.pagi?.txCount ?? 0) + (row.siang?.txCount ?? 0),
        totalUnits: (row.pagi?.unitsSold ?? 0) + (row.siang?.unitsSold ?? 0),
        totalHadir: (row.pagi?.personnel.length ?? 0) + (row.siang?.personnel.length ?? 0),
        totalUpah: (row.pagi?.upahBersih ?? 0) + (row.siang?.upahBersih ?? 0),
      }))
      .filter((row) => {
        if (!q) return true;
        return (
          row.tanggal.includes(q) ||
          row.hari.toLowerCase().includes(q) ||
          (row.pagi?.personnel.some((p) => p.fullName.toLowerCase().includes(q)) ?? false) ||
          (row.siang?.personnel.some((p) => p.fullName.toLowerCase().includes(q)) ?? false)
        );
      })
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  }, [allGroups, searchQuery]);

  const dailyCombinedTotals = useMemo(
    () =>
      dailyCombinedRows.reduce(
        (acc, r) => {
          acc.pagiOmzet += r.pagi?.omzet ?? 0;
          acc.pagiUpah += r.pagi?.upahBersih ?? 0;
          acc.pagiHadir += r.pagi?.personnel.length ?? 0;
          acc.siangOmzet += r.siang?.omzet ?? 0;
          acc.siangUpah += r.siang?.upahBersih ?? 0;
          acc.siangHadir += r.siang?.personnel.length ?? 0;
          acc.totalOmzet += r.totalOmzet;
          acc.totalUpah += r.totalUpah;
          acc.totalHadir += r.totalHadir;
          acc.totalTx += r.totalTx;
          return acc;
        },
        {
          pagiOmzet: 0,
          pagiUpah: 0,
          pagiHadir: 0,
          siangOmzet: 0,
          siangUpah: 0,
          siangHadir: 0,
          totalOmzet: 0,
          totalUpah: 0,
          totalHadir: 0,
          totalTx: 0,
        },
      ),
    [dailyCombinedRows],
  );

  const visibleGroupKeys = useMemo(() => filteredGroups.map((g) => g.groupKey), [filteredGroups]);
  const selectedGroups = useMemo(
    () => selection.getSelectedRows(filteredGroups, (g) => g.groupKey),
    [selection, filteredGroups],
  );
  const selectedTotals = useMemo(
    () =>
      selectedGroups.reduce(
        (acc, g) => {
          acc.totalPersonel += g.totalPersonel;
          acc.totalShiftCount += g.totalShiftCount;
          acc.upahBersih += g.upahBersih;
          acc.totalTx += g.totalTx;
          acc.totalOmzet += g.totalOmzet;
          return acc;
        },
        { totalPersonel: 0, totalShiftCount: 0, upahBersih: 0, totalTx: 0, totalOmzet: 0 },
      ),
    [selectedGroups],
  );

  async function handleCopySlip(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSlipKey(key);
      window.setTimeout(() => setCopiedSlipKey((prev) => (prev === key ? null : prev)), 2400);
    } catch {
      window.alert('Gagal menyalin teks ke clipboard browser.');
    }
  }

  async function handleExportSelected(): Promise<void> {
    if (selectedGroups.length === 0) return;
    await exportSelectedRowsToExcel({
      filename: `rekap-shift-terpilih-${todayWibSlug()}.xlsx`,
      sheetName: 'Kelompok Shift Terpilih',
      title: `REKAP SHIFT TERPILIH (${selectedGroups.length} Kelompok Shift)`,
      subtitle: `Periode: ${data?.range.label ?? '-'} (${data?.range.startDate ?? ''} s/d ${data?.range.endDate ?? ''})`,
      rows: selectedGroups,
      columns: [
        { header: 'Hari', key: 'hari', width: 12, format: 'text', aggregate: 'count', value: (g) => g.hari },
        { header: 'Sesi', key: 'sesi', width: 10, format: 'text', aggregate: 'none', value: (g) => g.sesi },
        { header: 'Waktu (WIB)', key: 'waktuLabel', width: 14, format: 'text', aggregate: 'none', value: (g) => g.waktuLabel },
        { header: 'Tanggal Shift', key: 'shiftTglSummary', width: 28, format: 'text', aggregate: 'none', value: (g) => g.shiftTglSummary },
        {
          header: 'Personel Hadir & Status',
          key: 'anggota',
          width: 44,
          format: 'text',
          aggregate: 'none',
          value: (g) => g.membersAttendance.map((m) => formatMemberCompactLabel(m)).join(', '),
        },
        { header: 'Personel Hadir', key: 'totalPersonel', width: 14, format: 'integer', aggregate: 'sum', value: (g) => g.totalPersonel },
        { header: 'Frekuensi Shift', key: 'totalShiftCount', width: 14, format: 'integer', aggregate: 'sum', value: (g) => g.totalShiftCount },
        { header: 'Transaksi', key: 'totalTx', width: 12, format: 'integer', aggregate: 'sum', value: (g) => g.totalTx },
        { header: 'Omzet', key: 'totalOmzet', width: 18, format: 'currency', aggregate: 'sum', value: (g) => g.totalOmzet },
        { header: 'Laba Kotor', key: 'totalLabaKotor', width: 18, format: 'currency', aggregate: 'sum', value: (g) => g.totalLabaKotor },
        { header: 'Upah Shift (50%)', key: 'upahBersih', width: 20, format: 'currency', aggregate: 'sum', value: (g) => g.upahBersih },
      ],
    });
  }

  // ── Export 1 File Excel Lengkap (4 Sheet: Ringkasan, Rekap Shift, SEMUA SLIP GAJI A4, Log Audit Kas) ──
  async function handleExportExcel() {
    if (!data || filteredGroups.length === 0) return;
    setExportLoading(true);
    try {
      const wb = await createWiramartWorkbook('Manager - Penggajian & Slip Gaji Shift');
      const gt = data.grandTotal;
      const gtLabaKotor = Math.round(toSafeExcelNum(gt.labaKotor));
      const gtBiayaOp = Math.round(toSafeExcelNum(gt.biayaOperasional));
      const gtPoolGaji = Math.round(toSafeExcelNum(gt.poolGaji));
      const gtShortage = Math.round(toSafeExcelNum(gt.totalShortageDeduction ?? 0));
      const gtDistributed = Math.round(toSafeExcelNum(gt.totalDistributed ?? gtPoolGaji));

      const allowedShiftIds = new Set<string>();
      for (const g of filteredGroups) {
        for (const sess of g.sessions) allowedShiftIds.add(sess.shiftId);
      }

      const trimmedQuery = searchQuery.trim();
      const isSubsetFiltered =
        filterSesi !== 'Semua' ||
        trimmedQuery.length > 0 ||
        filteredGroups.length < allGroups.length;

      const filterTags: string[] = [];
      if (filterSesi !== 'Semua') filterTags.push(`Sesi ${filterSesi}`);
      if (trimmedQuery) filterTags.push(`Cari "${trimmedQuery}"`);

      const subTxCount = Math.round(
        filteredGroups.reduce((acc, g) => acc + toSafeExcelNum(g.totalTx), 0),
      );
      const subOmzet = Math.round(
        filteredGroups.reduce((acc, g) => acc + toSafeExcelNum(g.totalOmzet), 0),
      );
      const subLabaKotor = Math.round(
        filteredGroups.reduce((acc, g) => acc + toSafeExcelNum(g.totalLabaKotor), 0),
      );
      const subShortage = Math.round(
        filteredGroups.reduce((acc, g) => acc + toSafeExcelNum(g.totalShortageDeduction), 0),
      );
      const subDistributed = Math.round(
        filteredGroups.reduce((acc, g) => acc + toSafeExcelNum(g.upahBersih), 0),
      );
      const subPoolGaji = subDistributed + subShortage;
      const subLabaOperasionalBersih = Math.max(0, subLabaKotor);
      const subLabaBersihToko = Math.max(0, subLabaKotor - subPoolGaji) + subShortage;

      const payload: PayrollWorkbookInput = {
        range: {
          startDate: data.range.startDate,
          endDate: data.range.endDate,
          label: isSubsetFiltered
            ? `${data.range.label} [Subset Terfilter: ${filterTags.join(' · ') || 'Sebagian'} — ${filteredGroups.length}/${allGroups.length} Kelompok Shift]`
            : data.range.label,
        },
        grandTotal: isSubsetFiltered
          ? {
              txCount: subTxCount,
              omzet: subOmzet,
              labaKotor: subLabaKotor,
              biayaOperasional: 0,
              biayaAtkToko: 0,
              labaOperasionalBersih: subLabaOperasionalBersih,
              poolGaji: subPoolGaji,
              labaBersihToko: subLabaBersihToko,
              totalShortageDeduction: subShortage,
              totalDistributed: subDistributed,
              sisaPool: 0,
            }
          : {
              txCount: Math.round(toSafeExcelNum(gt.txCount)),
              omzet: Math.round(toSafeExcelNum(gt.omzet)),
              labaKotor: gtLabaKotor,
              biayaOperasional: gtBiayaOp,
              biayaAtkToko: Math.round(toSafeExcelNum(gt.biayaAtkToko ?? 0)),
              labaOperasionalBersih: Math.round(
                toSafeExcelNum(gt.labaOperasionalBersih ?? Math.max(0, gtLabaKotor - gtBiayaOp)),
              ),
              poolGaji: gtPoolGaji,
              labaBersihToko: Math.round(toSafeExcelNum(gt.labaBersihToko ?? gtPoolGaji)),
              totalShortageDeduction: gtShortage,
              totalDistributed: gtDistributed,
              sisaPool: Math.round(
                toSafeExcelNum(gt.sisaPool ?? Math.max(0, gtPoolGaji - gtShortage - gtDistributed)),
              ),
            },
        groups: filteredGroups.map((g) => ({
          groupKey: g.groupKey,
          hari: g.hari,
          sesi: g.sesi,
          waktuLabel: g.waktuLabel,
          totalShiftCount: g.totalShiftCount,
          totalTx: g.totalTx,
          totalUnitsSold: g.totalUnitsSold,
          totalOmzet: g.totalOmzet,
          totalLabaKotor: g.totalLabaKotor,
          totalShortageDeduction: g.totalShortageDeduction,
          upahBersih: g.upahBersih,
          members: g.membersAttendance,
          sessions: g.sessions.map((s) => ({
            shiftId: s.shiftId,
            tanggal: s.tanggal,
            hari: s.hari,
            sesi: s.sesi,
            clockIn: s.clockIn,
            clockOut: s.clockOut,
            kasirName: s.kasirName,
            txCount: s.txCount,
            unitsSold: s.unitsSold,
            omzet: s.omzet,
            labaKotor: s.labaKotor,
            modalAwal: s.modalAwal ?? 100_000,
            cashSales: s.cashSales,
            cashIn: s.cashIn,
            cashOut: s.cashOut,
            actualCash: s.actualCash ?? null,
            shortageDeduction: s.shortageDeduction,
            upahBersih: s.upahBersih,
            personnel: s.personnel,
          })),
        })),
        shifts: data.shifts
          .filter((s) => allowedShiftIds.has(s.shiftId))
          .map((s) => ({
            shiftId: s.shiftId,
            tanggal: s.tanggal,
            hari: s.hari,
            sesi: s.sesi,
            clockIn: s.clockIn,
            clockOut: s.clockOut,
            kasirName: s.kasirName,
            txCount: s.txCount,
            unitsSold: s.unitsSold ?? 0,
            omzet: s.omzet,
            labaKotor: s.labaKotor,
            modalAwal: s.modalAwal ?? 100_000,
            cashSales: s.cashSales ?? 0,
            cashIn: s.cashIn ?? 0,
            cashOut: s.cashOut ?? 0,
            actualCash: s.actualCash ?? null,
            shortageDeduction: s.shortageDeduction ?? 0,
            upahBersih: s.gajiBersih !== undefined ? s.gajiBersih : s.personnelCount > 0 ? s.poolGaji : 0,
            personnel: s.personnel,
          })),
      };

      appendFullPayrollWorkbookSheets(wb, payload, formatWibDateTime());
      await downloadWorkbookBlob(
        wb,
        `Payroll_dan_Slip_Gaji_Wiramart_${data.range.startDate}_sd_${data.range.endDate}.xlsx`,
      );
    } catch (e) {
      console.error(e);
      window.alert('Gagal membuat file Excel Penggajian & Slip Gaji.');
    } finally {
      setExportLoading(false);
    }
  }

  const availableMonths = useMemo(() => {
    const list =
      data?.availableMonths && data.availableMonths.length > 0
        ? data.availableMonths
        : ['2026-11', '2026-10'];
    return [...new Set(list)].slice(0, 4);
  }, [data]);

  const periodLabel = data?.range.label ?? 'Memuat...';

  function renderCashAuditStatus(sess: DailyShiftSession) {
    if (sess.shortageStatus === 'AUTO_LOCKED' && sess.shortageDeduction > 0) {
      return <span className="rs-status-tag rs-status-tag--crimson">Potong -{formatRupiah(sess.shortageDeduction)}</span>;
    }
    if (sess.shortageStatus === 'AUDIT_WARNING') {
      return <span className="rs-status-tag rs-status-tag--amber">Perlu Cek ({formatRupiah(sess.discrepancy ?? 0)})</span>;
    }
    if (sess.shortageStatus === 'PENDING_GRACE') {
      return <span className="rs-status-tag rs-status-tag--amber">Jeda 5 Menit</span>;
    }
    if (sess.shortageStatus === 'OVERRIDDEN') {
      return <span className="rs-status-tag rs-status-tag--plain">Wajar (Override)</span>;
    }
    if (sess.discrepancy !== null && sess.discrepancy !== undefined) {
      if (sess.discrepancy > 2000) {
        return <span className="rs-status-tag rs-status-tag--plain">+{formatRupiah(sess.discrepancy)}</span>;
      }
      if (sess.discrepancy < -2000) {
        return <span className="rs-status-tag rs-status-tag--amber">Perlu Cek ({formatRupiah(sess.discrepancy)})</span>;
      }
      return <span className="rs-status-tag rs-status-tag--ok">Sesuai</span>;
    }
    return <span className="rs-status-tag rs-status-tag--muted">—</span>;
  }

  return (
    <section aria-label="Penggajian dan Slip Gaji Per Shift Wiramart" className="rs-root">
      <style>{SCOPED_STYLES}</style>

      {/* ── 1. CONTROL BAR RINGKAS (PERIODE, FILTER, AKSI EXPORT 1-FILE) ── */}
      <div className="rs-controls">
        <div className="rs-controls-row">
          <div className="rs-period-group">
            <div className="rs-tab-strip" role="group" aria-label="Filter periode shift">
              {(
                [
                  { id: 'monthly', label: 'Bulanan' },
                  { id: 'daily', label: 'Harian' },
                  { id: 'october', label: 'Oktober' },
                  { id: 'november', label: 'November' },
                  { id: 'all', label: 'Semua' },
                  { id: 'range', label: 'Rentang' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setFilterMode(m.id)}
                  className={`rs-tab-btn${filterMode === m.id ? ' is-active' : ''}`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {filterMode === 'monthly' && (
              <>
                <input
                  type="month"
                  value={selectedMonth}
                  max={currentMonthWib}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="rs-date-input"
                  aria-label="Pilih Bulan"
                />
                {availableMonths.map((m) => {
                  const [y, mm] = m.split('-');
                  const monthName = new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(
                    new Date(parseInt(y ?? '2026', 10), parseInt(mm ?? '1', 10) - 1, 1),
                  );
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSelectedMonth(m)}
                      className={`rs-month-btn${selectedMonth === m ? ' is-active' : ''}`}
                    >
                      {monthName} {y}
                    </button>
                  );
                })}
              </>
            )}

            {filterMode === 'daily' && (
              <>
                <button
                  type="button"
                  onClick={() => shiftDay(-1)}
                  className="rs-icon-btn"
                  aria-label="Hari Sebelumnya"
                >
                  <ChevronLeft size={15} />
                </button>
                <input
                  type="date"
                  value={selectedDate}
                  max={todayWib}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="rs-date-input"
                  aria-label="Pilih Tanggal"
                />
                <button
                  type="button"
                  onClick={() => shiftDay(1)}
                  disabled={selectedDate >= todayWib}
                  className="rs-icon-btn"
                  aria-label="Hari Berikutnya"
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}

            {filterMode === 'range' && (
              <>
                <input
                  type="date"
                  value={rangeStart}
                  max={rangeEnd || todayWib}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="rs-date-input"
                  aria-label="Tanggal Mulai"
                />
                <span style={{ fontSize: '0.76rem', color: 'var(--rs-subtle)' }}>s/d</span>
                <input
                  type="date"
                  value={rangeEnd}
                  min={rangeStart}
                  max={todayWib}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="rs-date-input"
                  aria-label="Tanggal Akhir"
                />
              </>
            )}

            {(filterMode === 'october' || filterMode === 'november' || filterMode === 'oct_nov' || filterMode === 'all') && (
              <span style={{ fontSize: '0.78rem', color: 'var(--rs-muted)', fontWeight: 600 }}>
                {data?.range ? `${data.range.startDate} s/d ${data.range.endDate}` : 'Memuat...'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className="rs-icon-btn"
            aria-label="Muat ulang data"
            title="Segarkan data"
          >
            <RefreshCw size={14} className={loading ? 'spin-icon' : ''} />
          </button>
        </div>

        <div className="rs-controls-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 320px' }}>
            {!externalViewMode && (
              <div role="tablist" aria-label="Mode tampilan" className="rs-tab-strip">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'groups'}
                  onClick={() => setInternalViewMode('groups')}
                  className={`rs-tab-btn${viewMode === 'groups' ? ' is-active' : ''}`}
                >
                  <FileText size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                  Slip Shift
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'daily_combined'}
                  onClick={() => setInternalViewMode('daily_combined')}
                  className={`rs-tab-btn${viewMode === 'daily_combined' ? ' is-active' : ''}`}
                >
                  <Calendar size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                  Harian
                </button>
              </div>
            )}

            {viewMode === 'groups' && (
              <div className="rs-tab-strip" role="group" aria-label="Filter sesi">
                {(
                  [
                    { key: 'Semua', label: `Semua (${sesiCounts.semua})` },
                    { key: 'Pagi', label: `Pagi (${sesiCounts.pagi})` },
                    { key: 'Siang', label: `Siang (${sesiCounts.siang})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setFilterSesi(item.key)}
                    className={`rs-tab-btn${filterSesi === item.key ? ' is-active' : ''}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div className="rs-search-wrap">
              <Search size={14} className="rs-search-icon" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari hari, tanggal, atau nama..."
                className="rs-search-input"
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() =>
                handleCopySlip(
                  '__ALL__',
                  buildAllShiftsWaText(
                    filteredGroups,
                    periodLabel,
                    data?.grandTotal.totalDistributed ?? data?.grandTotal.poolGaji ?? 0,
                  ),
                )
              }
              disabled={filteredGroups.length === 0}
              className="rs-btn rs-btn--secondary"
            >
              {copiedSlipKey === '__ALL__' ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedSlipKey === '__ALL__' ? 'Tersalin' : 'Salin WA'}</span>
            </button>
            <button
              type="button"
              onClick={() => openPrintAllSlips(filteredGroups, periodLabel)}
              disabled={filteredGroups.length === 0}
              className="rs-btn rs-btn--secondary"
            >
              <Printer size={14} />
              <span>Cetak Semua PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exportLoading || filteredGroups.length === 0}
              className="rs-btn rs-btn--primary"
              title="Unduh 1 file Excel berisi Ringkasan, Rekap Gaji, Semua Slip Gaji A4, dan Log Audit Kas"
            >
              {exportLoading ? <Loader2 size={14} className="spin-icon" /> : <Download size={14} />}
              <span>Excel Gaji &amp; Semua Slip (.xlsx)</span>
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. SUMMARY STRIP TENANG (4 METRIK HORIZONTAL) ── */}
      {!loading && !error && allGroups.length > 0 && (
        <div className="rs-summary-strip">
          <div className="rs-summary-cell">
            <span className="rs-summary-lbl">Total Omzet ({periodLabel})</span>
            <span className="rs-summary-val">{formatRupiah(pagiSiangSummary.gabungan.omzet)}</span>
            <span className="rs-summary-sub">
              Pagi {formatRupiah(pagiSiangSummary.pagi.omzet)} · Siang {formatRupiah(pagiSiangSummary.siang.omzet)}
            </span>
          </div>
          <div className="rs-summary-cell">
            <span className="rs-summary-lbl">Laba Kotor Shift</span>
            <span className="rs-summary-val">{formatRupiah(pagiSiangSummary.gabungan.labaKotor)}</span>
            <span className="rs-summary-sub">
              {pagiSiangSummary.gabungan.txCount.toLocaleString('id-ID')} tx ·{' '}
              {pagiSiangSummary.gabungan.unitsSold.toLocaleString('id-ID')} pcs
            </span>
          </div>
          <div className="rs-summary-cell">
            <span className="rs-summary-lbl">Total Upah Shift (50%)</span>
            <span className="rs-summary-val rs-summary-val--accent">
              {formatRupiah(pagiSiangSummary.gabungan.upahBersih)}
            </span>
            <span className="rs-summary-sub">
              Pagi {formatRupiah(pagiSiangSummary.pagi.upahBersih)} · Siang {formatRupiah(pagiSiangSummary.siang.upahBersih)}
            </span>
          </div>
          <div className="rs-summary-cell">
            <span className="rs-summary-lbl">Pertemuan &amp; Kehadiran</span>
            <span className="rs-summary-val">{pagiSiangSummary.gabungan.shiftCount}x Shift</span>
            <span className="rs-summary-sub">
              {pagiSiangSummary.gabungan.totalHadir} hadir
              {pagiSiangSummary.gabungan.totalTelat > 0 && (
                <span style={{ color: 'var(--rs-amber)', fontWeight: 600 }}>
                  {' '}· {pagiSiangSummary.gabungan.totalTelat} telat
                </span>
              )}
            </span>
          </div>
        </div>
      )}

      {/* ── 3. LOADING & ERROR ── */}
      {loading && (
        <div
          className="rs-ledger-card"
          style={{ padding: '44px 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}
        >
          <Loader2 size={24} className="spin-icon" style={{ color: 'var(--rs-accent)' }} />
          <span style={{ fontSize: '0.82rem', color: 'var(--rs-muted)', fontWeight: 600 }}>
            Memuat data penggajian per shift...
          </span>
        </div>
      )}

      {error && !loading && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 8,
            border: '1px solid hsl(0 65% 84%)',
            background: 'hsl(0 80% 98%)',
            color: 'var(--rs-crimson)',
            fontSize: '0.82rem',
          }}
        >
          <AlertCircle size={16} />
          <span style={{ flex: 1 }}>{error}</span>
          <button type="button" onClick={fetchData} className="rs-btn rs-btn--secondary rs-btn--sm">
            Coba Lagi
          </button>
        </div>
      )}

      {/* ── 4. TABEL DATA UTAMA ── */}
      {!loading && !error && (
        <>
          {filteredGroups.length === 0 ? (
            <div className="rs-ledger-card" style={{ textAlign: 'center', padding: '44px 20px', color: 'var(--rs-muted)' }}>
              <Clock size={30} style={{ margin: '0 auto 8px', opacity: 0.35 }} />
              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--rs-ink)' }}>
                Tidak ada data shift pada periode ini.
              </div>
              <div style={{ fontSize: '0.78rem', marginTop: 4 }}>
                Pilih bulan atau rentang tanggal lain yang memiliki aktivitas operasional.
              </div>
            </div>
          ) : viewMode === 'daily_combined' ? (
            /* ══ MODE HARIAN PAGI + SIANG (NETRAL, TANPA KOLOM PASTEL BELANG) ══ */
            <>
              <div className="rs-ledger-card rs-desktop">
                <div className="rs-ledger-scroll">
                  <table className="rs-table">
                    <thead>
                      <tr>
                        <th style={{ width: 150 }}>Tanggal</th>
                        <th>Shift Pagi (07:30–11:30)</th>
                        <th>Shift Siang (11:30–15:00)</th>
                        <th style={{ textAlign: 'right', width: 175 }}>Total Harian</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailyCombinedRows.map((row) => {
                        const pagiGroup = groupByKey.get(`${row.hari}-Pagi`);
                        const siangGroup = groupByKey.get(`${row.hari}-Siang`);
                        return (
                          <tr key={row.tanggal}>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <div style={{ fontWeight: 700, color: 'var(--rs-ink)' }}>{row.hari}</div>
                              <div style={{ fontSize: '0.76rem', color: 'var(--rs-muted)' }}>
                                {formatShortDate(row.tanggal)}
                              </div>
                              <div className="rs-num" style={{ fontSize: '0.72rem', color: 'var(--rs-subtle)', marginTop: 2 }}>
                                {row.totalTx} tx · {row.totalUnits} pcs
                              </div>
                            </td>

                            {[
                              { sess: row.pagi, grp: pagiGroup, label: 'Pagi' },
                              { sess: row.siang, grp: siangGroup, label: 'Siang' },
                            ].map(({ sess, grp, label }) => (
                              <td key={label}>
                                {sess ? (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                                      <span className="rs-num" style={{ fontWeight: 700, color: 'var(--rs-ink)' }}>
                                        {formatRupiah(sess.omzet)}
                                      </span>
                                      <span className="rs-num" style={{ fontSize: '0.77rem', fontWeight: 700, color: 'var(--rs-accent)' }}>
                                        Upah {formatRupiah(sess.upahBersih)}
                                      </span>
                                    </div>
                                    <div className="rs-num" style={{ fontSize: '0.73rem', color: 'var(--rs-subtle)' }}>
                                      {sess.txCount} tx · {sess.unitsSold} pcs · {formatTime(sess.clockIn)}–
                                      {sess.clockOut ? formatTime(sess.clockOut) : 'Aktif'}
                                    </div>
                                    <div className="rs-member-inline">
                                      <span style={{ color: 'var(--rs-muted)', fontWeight: 600 }}>
                                        {sess.personnel.length} hadir:
                                      </span>{' '}
                                      {sess.personnel.map((p, idx) => {
                                        const st = getMemberStatusLabel(p);
                                        return (
                                          <Fragment key={p.employeeId}>
                                            {idx > 0 && ', '}
                                            <span>{p.fullName}</span>
                                            {p.lateMinutes > 0 && (
                                              <span className="rs-tag-note rs-tag-note--amber">+{p.lateMinutes}m</span>
                                            )}
                                            {st !== 'Aktif' && (
                                              <span
                                                className={`rs-tag-note ${st === 'Nonaktif' ? 'rs-tag-note--muted' : 'rs-tag-note--amber'}`}
                                              >
                                                ({st})
                                              </span>
                                            )}
                                          </Fragment>
                                        );
                                      })}
                                    </div>
                                    {grp && (
                                      <div>
                                        <button
                                          type="button"
                                          onClick={() => setSlipPreviewGroup(grp)}
                                          className="rs-link-btn"
                                        >
                                          Lihat Slip {label}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span style={{ color: 'var(--rs-subtle)', fontSize: '0.76rem' }}>—</span>
                                )}
                              </td>
                            ))}

                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div className="rs-num" style={{ fontWeight: 800, color: 'var(--rs-ink)' }}>
                                {formatRupiah(row.totalOmzet)}
                              </div>
                              <div className="rs-num" style={{ fontSize: '0.77rem', fontWeight: 700, color: 'var(--rs-accent)', marginTop: 2 }}>
                                {formatRupiah(row.totalUpah)}
                              </div>
                              <div className="rs-num" style={{ fontSize: '0.72rem', color: 'var(--rs-subtle)', marginTop: 2 }}>
                                {row.totalHadir} hadir
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="rs-tfoot">
                      <tr>
                        <td>
                          TOTAL ({dailyCombinedRows.length} Hari · {dailyCombinedTotals.totalTx} tx)
                        </td>
                        <td>
                          <div>Omzet {formatRupiah(dailyCombinedTotals.pagiOmzet)}</div>
                          <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--rs-muted)' }}>
                            Upah {formatRupiah(dailyCombinedTotals.pagiUpah)} · {dailyCombinedTotals.pagiHadir} hadir
                          </div>
                        </td>
                        <td>
                          <div>Omzet {formatRupiah(dailyCombinedTotals.siangOmzet)}</div>
                          <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--rs-muted)' }}>
                            Upah {formatRupiah(dailyCombinedTotals.siangUpah)} · {dailyCombinedTotals.siangHadir} hadir
                          </div>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ color: 'var(--rs-ink)' }}>{formatRupiah(dailyCombinedTotals.totalOmzet)}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--rs-accent)' }}>
                            Upah {formatRupiah(dailyCombinedTotals.totalUpah)}
                          </div>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Mobile Harian */}
              <div className="rs-mobile">
                {dailyCombinedRows.map((row) => (
                  <div key={row.tanggal} className="rs-ledger-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <div>
                        <div style={{ fontWeight: 700 }}>{row.hari}, {formatShortDate(row.tanggal)}</div>
                        <div className="rs-num" style={{ fontSize: '0.72rem', color: 'var(--rs-subtle)' }}>
                          {row.totalTx} tx · {row.totalHadir} hadir
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="rs-num" style={{ fontWeight: 800 }}>{formatRupiah(row.totalOmzet)}</div>
                        <div className="rs-num" style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--rs-accent)' }}>
                          Upah {formatRupiah(row.totalUpah)}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, borderTop: '1px solid var(--rs-border)', paddingTop: 8 }}>
                      {[
                        { label: 'Shift Pagi', sess: row.pagi },
                        { label: 'Shift Siang', sess: row.siang },
                      ].map(({ label, sess }) => (
                        <div key={label}>
                          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--rs-muted)', textTransform: 'uppercase' }}>
                            {label}
                          </div>
                          {sess ? (
                            <>
                              <div className="rs-num" style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 2 }}>
                                {formatRupiah(sess.omzet)}
                              </div>
                              <div className="rs-num" style={{ fontSize: '0.72rem', color: 'var(--rs-accent)', fontWeight: 600 }}>
                                Upah {formatRupiah(sess.upahBersih)}
                              </div>
                              <div style={{ fontSize: '0.71rem', color: 'var(--rs-muted)', marginTop: 2 }}>
                                {sess.personnel.length} hadir: {sess.personnel.map((p) => p.fullName).join(', ')}
                              </div>
                            </>
                          ) : (
                            <div style={{ fontSize: '0.75rem', color: 'var(--rs-subtle)', marginTop: 2 }}>—</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /* ══ MODE UTAMA: TABEL LEDGER KELOMPOK SHIFT & SLIP GAJI ══ */
            <>
              <div className="rs-ledger-card rs-desktop">
                <div className="rs-ledger-scroll">
                  <table className="rs-table">
                    <thead>
                      <tr>
                        <th scope="col" style={{ width: 38, textAlign: 'center' }}>
                          <SelectAllCheckbox
                            checked={selection.allVisibleSelected(visibleGroupKeys)}
                            indeterminate={selection.someVisibleSelected(visibleGroupKeys)}
                            onChange={() => selection.toggleAll(visibleGroupKeys)}
                            ariaLabel="Pilih semua kelompok shift"
                          />
                        </th>
                        <th style={{ width: 205 }}>Kelompok Shift</th>
                        <th>Tim Hadir (Periode Aktif)</th>
                        <th style={{ textAlign: 'right', width: 78 }}>Hadir</th>
                        <th style={{ textAlign: 'right', width: 72 }}>Shift</th>
                        <th style={{ textAlign: 'right', width: 130 }}>Omzet</th>
                        <th style={{ textAlign: 'right', width: 135 }}>Upah Shift</th>
                        <th style={{ textAlign: 'right', width: 112 }}>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredGroups.map((g) => {
                        const isPagi = g.sesi === 'Pagi';
                        const isExpanded = !!expandedGroups[g.groupKey];
                        const isSelected = selection.isSelected(g.groupKey);
                        const members = g.membersAttendance;

                        return (
                          <Fragment key={g.groupKey}>
                            <tr
                              onClick={() => toggleGroup(g.groupKey)}
                              className={`rs-row-main${isSelected ? ' is-selected' : ''}${isExpanded ? ' is-expanded' : ''}`}
                            >
                              <td
                                style={{ textAlign: 'center', width: 38 }}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => selection.toggleRow(g.groupKey)}
                                  aria-label={`Pilih shift ${g.hari} ${g.sesi}`}
                                  style={{ width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--rs-accent)' }}
                                />
                              </td>

                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                                  <span className={`rs-dot ${isPagi ? 'rs-dot--pagi' : 'rs-dot--siang'}`} aria-hidden="true" />
                                  <span style={{ fontWeight: 700, color: 'var(--rs-ink)' }}>
                                    {g.hari} · {g.sesi}
                                  </span>
                                </div>
                                <div style={{ fontSize: '0.73rem', color: 'var(--rs-subtle)', marginTop: 2, paddingLeft: 14 }}>
                                  {g.waktuLabel} · {g.shiftTglSummary}
                                </div>
                              </td>

                              <td>
                                <div className="rs-member-inline">
                                  {members.map((m, idx) => {
                                    const st = getMemberStatusLabel(m);
                                    return (
                                      <Fragment key={m.employeeId}>
                                        {idx > 0 && <span style={{ color: 'var(--rs-subtle)' }}> · </span>}
                                        <span>{m.fullName}</span>
                                        <span className="rs-num" style={{ color: 'var(--rs-subtle)', marginLeft: 3, fontSize: '0.73rem' }}>
                                          ({m.hadir}x)
                                        </span>
                                        {st !== 'Aktif' && (
                                          <span
                                            className={`rs-tag-note ${st === 'Nonaktif' ? 'rs-tag-note--muted' : 'rs-tag-note--amber'}`}
                                          >
                                            [{st}]
                                          </span>
                                        )}
                                      </Fragment>
                                    );
                                  })}
                                </div>
                              </td>

                              <td className="rs-num" style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--rs-muted)', fontWeight: 600 }}>
                                {g.totalPersonel} org
                              </td>

                              <td className="rs-num" style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>
                                {g.totalShiftCount}x
                              </td>

                              <td className="rs-num" style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--rs-ink)' }}>
                                {formatRupiah(g.totalOmzet)}
                              </td>

                              <td
                                className="rs-num"
                                style={{
                                  textAlign: 'right',
                                  whiteSpace: 'nowrap',
                                  fontWeight: 800,
                                  color: g.upahBersih > 0 ? 'var(--rs-accent)' : 'var(--rs-subtle)',
                                }}
                              >
                                {formatRupiah(g.upahBersih)}
                              </td>

                              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <button
                                    type="button"
                                    onClick={() => setSlipPreviewGroup(g)}
                                    className="rs-btn rs-btn--secondary rs-btn--sm"
                                  >
                                    Slip
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleGroup(g.groupKey)}
                                    aria-label="Rincian pertemuan shift"
                                    aria-expanded={isExpanded}
                                    className={`rs-icon-btn${isExpanded ? ' is-open' : ''}`}
                                    style={{ width: 28, height: 28 }}
                                  >
                                    {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr>
                                <td colSpan={8} className="rs-detail-cell">
                                  <div className="rs-detail-panel">
                                    <div className="rs-detail-bar">
                                      <div className="rs-detail-metrics">
                                        <span>
                                          Transaksi <strong>{g.totalTx} tx · {g.totalUnitsSold} pcs</strong>
                                        </span>
                                        <span>
                                          Laba Kotor <strong>{formatRupiah(g.totalLabaKotor)}</strong>
                                        </span>
                                        <span>
                                          Rata-rata / Shift{' '}
                                          <strong>
                                            {formatRupiah(
                                              g.totalShiftCount > 0 ? Math.round(g.upahBersih / g.totalShiftCount) : 0,
                                            )}
                                          </strong>
                                        </span>
                                        {g.totalShortageDeduction > 0 && (
                                          <span style={{ color: 'var(--rs-crimson)' }}>
                                            Potong Tekor <strong>-{formatRupiah(g.totalShortageDeduction)}</strong>
                                          </span>
                                        )}
                                      </div>

                                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleCopySlip(g.groupKey, buildGroupSlipWaText(g, periodLabel))
                                          }
                                          className="rs-btn rs-btn--ghost rs-btn--sm"
                                        >
                                          {copiedSlipKey === g.groupKey ? <Check size={12} /> : <Copy size={12} />}
                                          <span>{copiedSlipKey === g.groupKey ? 'Tersalin' : 'Salin WA'}</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => openPrintSingleSlip(g, periodLabel)}
                                          className="rs-btn rs-btn--ghost rs-btn--sm"
                                        >
                                          <Printer size={12} />
                                          <span>Cetak PDF</span>
                                        </button>
                                      </div>
                                    </div>

                                    <div className="rs-ledger-scroll">
                                      <table className="rs-subtable">
                                        <thead>
                                          <tr>
                                            <th style={{ width: 32, textAlign: 'center' }}>#</th>
                                            <th>Tanggal</th>
                                            <th>Jam (WIB)</th>
                                            <th>Personel Hadir</th>
                                            <th style={{ textAlign: 'center' }}>Trx / Unit</th>
                                            <th style={{ textAlign: 'right' }}>Omzet</th>
                                            <th style={{ textAlign: 'right' }}>Laba</th>
                                            <th style={{ textAlign: 'center' }}>Audit Kas</th>
                                            <th style={{ textAlign: 'right' }}>Upah Shift</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {g.sessions.map((sess, sIdx) => {
                                            const cashOpen = !!expandedCashSessions[sess.sessionKey];
                                            const hasGraceTag = sess.cashMovements.some((m) => m.isGraceCorrection);
                                            const hasAuditDetails =
                                              sess.cashMovements.length > 0 ||
                                              (sess.actualCash !== null && sess.actualCash !== undefined) ||
                                              sess.consignmentSummary !== null ||
                                              sess.shortageStatus !== 'NONE';
                                            return (
                                              <Fragment key={sess.sessionKey}>
                                                <tr>
                                                  <td className="rs-num" style={{ textAlign: 'center', color: 'var(--rs-subtle)' }}>
                                                    {sIdx + 1}
                                                  </td>
                                                  <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                                                    {formatShortDate(sess.tanggal)}
                                                  </td>
                                                  <td className="rs-num" style={{ color: 'var(--rs-muted)', whiteSpace: 'nowrap' }}>
                                                    {formatTime(sess.clockIn)}–{sess.clockOut ? formatTime(sess.clockOut) : 'Aktif'}
                                                  </td>
                                                  <td className="rs-member-inline">
                                                    {sess.personnel.map((p, idx) => {
                                                      const st = getMemberStatusLabel(p);
                                                      return (
                                                        <Fragment key={p.employeeId}>
                                                          {idx > 0 && ', '}
                                                          <span>{p.fullName}</span>
                                                          {p.lateMinutes > 0 && (
                                                            <span className="rs-tag-note rs-tag-note--amber">
                                                              +{p.lateMinutes}m
                                                            </span>
                                                          )}
                                                          {st !== 'Aktif' && (
                                                            <span
                                                              className={`rs-tag-note ${st === 'Nonaktif' ? 'rs-tag-note--muted' : 'rs-tag-note--amber'}`}
                                                            >
                                                              ({st})
                                                            </span>
                                                          )}
                                                        </Fragment>
                                                      );
                                                    })}
                                                  </td>
                                                  <td className="rs-num" style={{ textAlign: 'center', color: 'var(--rs-muted)', whiteSpace: 'nowrap' }}>
                                                    {sess.txCount} tx / {sess.unitsSold} pcs
                                                  </td>
                                                  <td className="rs-num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                    {formatRupiah(sess.omzet)}
                                                  </td>
                                                  <td className="rs-num" style={{ textAlign: 'right', whiteSpace: 'nowrap', color: 'var(--rs-muted)' }}>
                                                    {formatRupiah(sess.labaKotor)}
                                                  </td>
                                                  <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                                      {renderCashAuditStatus(sess)}
                                                      {hasAuditDetails && (
                                                        <button
                                                          type="button"
                                                          onClick={() => toggleCashSession(sess.sessionKey)}
                                                          className="rs-link-btn"
                                                        >
                                                          {cashOpen
                                                            ? 'Tutup'
                                                            : hasGraceTag
                                                              ? 'Rincian [5m]'
                                                              : `Rincian${sess.cashMovements.length > 0 ? ` (${sess.cashMovements.length})` : ''}`}
                                                        </button>
                                                      )}
                                                    </div>
                                                  </td>
                                                  <td
                                                    className="rs-num"
                                                    style={{ textAlign: 'right', fontWeight: 700, color: 'var(--rs-accent)', whiteSpace: 'nowrap' }}
                                                  >
                                                    {formatRupiah(sess.upahBersih)}
                                                  </td>
                                                </tr>

                                                {cashOpen && (
                                                  <tr>
                                                    <td colSpan={9} style={{ padding: 0 }}>
                                                      <div className="rs-audit-box">
                                                        <div className="rs-audit-line">
                                                          <span>Modal <strong>{formatRupiah(sess.modalAwal ?? 0)}</strong></span>
                                                          <span>Cash POS <strong>{formatRupiah(sess.cashSales)}</strong></span>
                                                          <span>Kas Masuk <strong>+{formatRupiah(sess.cashIn)}</strong></span>
                                                          <span>Kas Keluar <strong style={{ color: 'var(--rs-crimson)' }}>-{formatRupiah(sess.cashOut)}</strong></span>
                                                          <span>Ekspektasi <strong>{formatRupiah(sess.expectedCash ?? 0)}</strong></span>
                                                          <span>
                                                            Fisik Laci{' '}
                                                            <strong>
                                                              {sess.actualCash !== null && sess.actualCash !== undefined
                                                                ? formatRupiah(sess.actualCash)
                                                                : 'Belum tutup'}
                                                            </strong>
                                                          </span>
                                                        </div>

                                                        {sess.consignmentSummary && (
                                                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--rs-muted)' }}>
                                                            <Package size={13} />
                                                            <span>
                                                              Titipan Harian: <strong>{sess.consignmentSummary.settledCount} lunas</strong> (
                                                              {formatRupiah(sess.consignmentSummary.totalPayout)})
                                                              {sess.consignmentSummary.openCount > 0 ? ` · ${sess.consignmentSummary.openCount} belum dihitung` : ''}
                                                              {sess.consignmentSummary.totalDiscrepancyQty > 0
                                                                ? ` · Selisih ${sess.consignmentSummary.totalDiscrepancyQty} pcs`
                                                                : ''}
                                                            </span>
                                                          </div>
                                                        )}

                                                        {sess.cashMovements.length > 0 && (
                                                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                            {sess.cashMovements.map((mv) => (
                                                              <div key={mv.id} className="rs-mv-item">
                                                                <span>
                                                                  <strong>{formatCashCategory(mv.category)}</strong>
                                                                  {mv.isGraceCorrection && (
                                                                    <span style={{ color: 'var(--rs-amber)', fontWeight: 700, marginLeft: 5 }}>
                                                                      [Jeda 5m]
                                                                    </span>
                                                                  )}{' '}
                                                                  — {mv.notes}
                                                                  {mv.employeeName && (
                                                                    <span style={{ color: 'var(--rs-subtle)' }}> ({mv.employeeName})</span>
                                                                  )}
                                                                </span>
                                                                <span
                                                                  className="rs-num"
                                                                  style={{
                                                                    fontWeight: 700,
                                                                    color: mv.movementType === 'CASH_OUT' ? 'var(--rs-crimson)' : 'var(--rs-accent)',
                                                                    whiteSpace: 'nowrap',
                                                                  }}
                                                                >
                                                                  {mv.movementType === 'CASH_OUT' ? '-' : '+'}
                                                                  {formatRupiah(mv.amount)}
                                                                </span>
                                                              </div>
                                                            ))}
                                                          </div>
                                                        )}

                                                        {sess.shortageOverrideReason && (
                                                          <div style={{ color: 'var(--rs-muted)' }}>
                                                            <strong>Catatan Override:</strong> {sess.shortageOverrideReason}
                                                          </div>
                                                        )}

                                                        {(sess.shortageStatus === 'AUTO_LOCKED' ||
                                                          sess.shortageStatus === 'AUDIT_WARNING' ||
                                                          sess.shortageStatus === 'PENDING_GRACE' ||
                                                          sess.shortageStatus === 'OVERRIDDEN' ||
                                                          (sess.discrepancy !== null &&
                                                            sess.discrepancy !== undefined &&
                                                            sess.discrepancy < -2000)) && (
                                                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                                                            {sess.shortageStatus !== 'OVERRIDDEN' && (
                                                              <button
                                                                type="button"
                                                                onClick={() => {
                                                                  setOverrideError('');
                                                                  setOverrideReason('');
                                                                  setOverrideTarget({
                                                                    shiftId: sess.shiftId,
                                                                    tanggal: sess.tanggal,
                                                                    sesi: sess.sesi,
                                                                    mode: 'CANCEL_DEDUCTION',
                                                                    amount: sess.shortageDeduction || Math.abs(sess.discrepancy ?? 0),
                                                                  });
                                                                }}
                                                                className="rs-btn rs-btn--secondary rs-btn--sm"
                                                              >
                                                                <ShieldAlert size={12} />
                                                                <span>
                                                                  {sess.shortageStatus === 'AUTO_LOCKED'
                                                                    ? 'Batalkan Potongan'
                                                                    : 'Tandai Wajar (Bebas Potong)'}
                                                                </span>
                                                              </button>
                                                            )}
                                                            {sess.shortageStatus !== 'AUTO_LOCKED' && (
                                                              <button
                                                                type="button"
                                                                onClick={() => {
                                                                  setOverrideError('');
                                                                  setOverrideReason('');
                                                                  setOverrideTarget({
                                                                    shiftId: sess.shiftId,
                                                                    tanggal: sess.tanggal,
                                                                    sesi: sess.sesi,
                                                                    mode: 'RESTORE_DEDUCTION',
                                                                    amount: Math.abs(sess.discrepancy ?? 0),
                                                                  });
                                                                }}
                                                                className="rs-btn rs-btn--secondary rs-btn--sm"
                                                                style={{ color: 'var(--rs-crimson)', borderColor: 'hsl(0 50% 80%)' }}
                                                              >
                                                                <RotateCcw size={12} />
                                                                <span>Terapkan Potong Tekor</span>
                                                              </button>
                                                            )}
                                                          </div>
                                                        )}
                                                      </div>
                                                    </td>
                                                  </tr>
                                                )}
                                              </Fragment>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot className="rs-tfoot">
                      <tr>
                        <td colSpan={3}>
                          TOTAL ({filteredGroups.length} Kelompok Shift · {tableTotals.totalTx} tx · {tableTotals.totalUnits} pcs)
                        </td>
                        <td style={{ textAlign: 'right' }}>{tableTotals.totalPersonel} org</td>
                        <td style={{ textAlign: 'right' }}>{tableTotals.totalShiftCount}x</td>
                        <td style={{ textAlign: 'right' }}>{formatRupiah(tableTotals.totalOmzet)}</td>
                        <td style={{ textAlign: 'right', color: 'var(--rs-accent)' }}>
                          {formatRupiah(tableTotals.upahBersih)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* ── MOBILE CARDS BERSIH (<= 768px) ── */}
              <div className="rs-mobile">
                {filteredGroups.map((g) => {
                  const isPagi = g.sesi === 'Pagi';
                  const isExpanded = !!expandedGroups[g.groupKey];
                  const isSelected = selection.isSelected(g.groupKey);
                  return (
                    <div
                      key={g.groupKey}
                      className="rs-ledger-card"
                      style={{
                        borderColor: isSelected ? 'var(--rs-accent)' : 'var(--rs-border)',
                        background: isSelected ? 'var(--rs-accent-soft)' : 'var(--rs-surface)',
                      }}
                    >
                      <div style={{ padding: 12 }} onClick={() => toggleGroup(g.groupKey)}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => selection.toggleRow(g.groupKey)}
                              aria-label={`Pilih shift ${g.hari} ${g.sesi}`}
                              style={{ width: 17, height: 17, marginTop: 2, accentColor: 'var(--rs-accent)' }}
                            />
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                                <span className={`rs-dot ${isPagi ? 'rs-dot--pagi' : 'rs-dot--siang'}`} />
                                <span>{g.hari} · {g.sesi}</span>
                              </div>
                              <div style={{ fontSize: '0.73rem', color: 'var(--rs-subtle)', marginTop: 2 }}>
                                {g.waktuLabel} · {g.shiftTglSummary}
                              </div>
                            </div>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div className="rs-num" style={{ fontWeight: 800, color: 'var(--rs-accent)' }}>
                              {formatRupiah(g.upahBersih)}
                            </div>
                            <div className="rs-num" style={{ fontSize: '0.72rem', color: 'var(--rs-subtle)' }}>
                              {g.totalShiftCount}x · {g.totalPersonel} org
                            </div>
                          </div>
                        </div>

                        <div className="rs-member-inline" style={{ marginTop: 8 }}>
                          {g.membersAttendance.map((m, idx) => {
                            const st = getMemberStatusLabel(m);
                            return (
                              <Fragment key={m.employeeId}>
                                {idx > 0 && ' · '}
                                <span>{m.fullName} ({m.hadir}x)</span>
                                {st !== 'Aktif' && (
                                  <span className={`rs-tag-note ${st === 'Nonaktif' ? 'rs-tag-note--muted' : 'rs-tag-note--amber'}`}>
                                    [{st}]
                                  </span>
                                )}
                              </Fragment>
                            );
                          })}
                        </div>

                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{ display: 'flex', gap: 6, marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--rs-border)' }}
                        >
                          <button
                            type="button"
                            onClick={() => setSlipPreviewGroup(g)}
                            className="rs-btn rs-btn--secondary rs-btn--sm"
                            style={{ flex: 1 }}
                          >
                            Lihat Slip
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopySlip(g.groupKey, buildGroupSlipWaText(g, periodLabel))}
                            className="rs-btn rs-btn--ghost rs-btn--sm"
                          >
                            {copiedSlipKey === g.groupKey ? <Check size={12} /> : <Copy size={12} />}
                            <span>WA</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openPrintSingleSlip(g, periodLabel)}
                            className="rs-btn rs-btn--ghost rs-btn--sm"
                          >
                            <Printer size={12} />
                            <span>PDF</span>
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div style={{ padding: '10px 12px', background: 'var(--rs-surface-alt)', borderTop: '1px solid var(--rs-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {g.sessions.map((sess, idx) => (
                            <div
                              key={sess.sessionKey}
                              style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.77rem', padding: '6px 0', borderBottom: idx < g.sessions.length - 1 ? '1px solid var(--rs-border)' : 'none' }}
                            >
                              <div>
                                <div style={{ fontWeight: 600 }}>{formatShortDate(sess.tanggal)}</div>
                                <div className="rs-num" style={{ fontSize: '0.71rem', color: 'var(--rs-subtle)' }}>
                                  Omzet {formatRupiah(sess.omzet)} · {sess.txCount} tx
                                </div>
                              </div>
                              <div className="rs-num" style={{ fontWeight: 700, color: 'var(--rs-accent)' }}>
                                {formatRupiah(sess.upahBersih)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* Bar Aksi Massal Baris Terpilih */}
      {viewMode === 'groups' && (
        <SelectedRowsBar
          selectedCount={selectedGroups.length}
          itemLabel="kelompok shift"
          metrics={[
            { label: 'Personel Hadir', value: `${selectedTotals.totalPersonel} org` },
            { label: 'Frekuensi', value: `${selectedTotals.totalShiftCount}x` },
            { label: 'Omzet', value: formatRupiah(selectedTotals.totalOmzet) },
            { label: 'Upah Shift', value: formatRupiah(selectedTotals.upahBersih), tone: 'success' },
          ]}
          onExportExcel={handleExportSelected}
          onClear={selection.clearSelection}
        />
      )}

      {/* Modal Override Potongan Tekor */}
      {overrideTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="rs-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOverrideTarget(null);
          }}
        >
          <div
            className="rs-slip-modal"
            style={{
              maxWidth: 440,
              padding: 20,
              maxHeight: '90dvh',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: '0.98rem', fontWeight: 800, margin: 0 }}>
                  {overrideTarget.mode === 'CANCEL_DEDUCTION'
                    ? 'Tandai Selisih Wajar (Bebas Potong)'
                    : 'Terapkan Potongan Tekor Shift'}
                </h3>
                <p style={{ fontSize: '0.76rem', color: 'var(--rs-muted)', margin: '3px 0 0' }}>
                  Shift {overrideTarget.sesi} · {formatShortDate(overrideTarget.tanggal)} · Selisih{' '}
                  {formatRupiah(overrideTarget.amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                aria-label="Tutup"
                className="rs-icon-btn"
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <X size={15} />
              </button>
            </div>

            {overrideError && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'hsl(0 80% 97%)',
                  border: '1px solid hsl(0 65% 84%)',
                  color: 'var(--rs-crimson)',
                  fontSize: '0.77rem',
                  fontWeight: 600,
                  marginBottom: 10,
                }}
              >
                {overrideError}
              </div>
            )}

            <form onSubmit={handleSubmitOverride} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--rs-muted)', marginBottom: 5 }}>
                  Alasan Tertulis (Tercatat Permanen di Log Audit)
                </label>
                <textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Contoh: Uang titipan sudah dicocokkan dengan nota fisik."
                  className="form-input"
                  style={{ width: '100%', minHeight: 78, fontSize: '0.82rem' }}
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setOverrideTarget(null)} className="rs-btn rs-btn--secondary" disabled={overrideSubmitting}>
                  Batal
                </button>
                <button type="submit" className="rs-btn rs-btn--primary" disabled={overrideSubmitting}>
                  {overrideSubmitting ? <Loader2 size={14} className="spin-icon" /> : 'Simpan Keputusan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Voucher Slip Gaji Per Shift */}
      {slipPreviewGroup && (
        <ShiftSlipModal
          group={slipPreviewGroup}
          periodLabel={periodLabel}
          copied={copiedSlipKey === `modal-${slipPreviewGroup.groupKey}`}
          exportLoading={exportLoading}
          onClose={() => setSlipPreviewGroup(null)}
          onCopyWa={() =>
            handleCopySlip(
              `modal-${slipPreviewGroup.groupKey}`,
              buildGroupSlipWaText(slipPreviewGroup, periodLabel),
            )
          }
          onPrintPdf={() => openPrintSingleSlip(slipPreviewGroup, periodLabel)}
          onExportAllExcel={handleExportExcel}
        />
      )}
    </section>
  );
}
