'use client';

import {
  useState,
  useEffect,
  useMemo,
  useRef,
  useId,
  useCallback,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  X,
  ArrowRight,
  Compass,
  BookOpen,
  BarChart3,
  Wrench,
  Package,
  Users,
  Truck,
  Receipt,
  Loader2,
  CornerDownLeft,
  ShieldAlert,
} from 'lucide-react';
import type {
  GudangQuickAction,
  PortalSearchScope,
  SearchEntryCategory,
  SearchTarget,
} from '@/lib/search/portalKnowledgeBase';
import {
  getQuickShortcuts,
  searchPortalLocal,
  type PortalSearchResultItem,
} from '@/lib/search/portalSearchEngine';

type LiveEntityType = 'PRODUK' | 'KARYAWAN' | 'SUPPLIER' | 'NOTA';

type LiveQuickSearchItem = {
  id: string;
  entityType: LiveEntityType;
  title: string;
  subtitle: string;
  badge?: string;
  target: SearchTarget;
};

type SelectableOption =
  | {
      kind: 'local';
      key: string;
      item: PortalSearchResultItem;
    }
  | {
      kind: 'live';
      key: string;
      item: LiveQuickSearchItem;
    };

export interface PortalQuickSearchProps {
  scope: PortalSearchScope;
  triggerLabel?: string;
  onGudangAction?: (action: GudangQuickAction) => void;
}

const SCOPE_META: Record<
  PortalSearchScope,
  {
    label: string;
    placeholder: string;
    examples: readonly string[];
  }
> = {
  MANAGER: {
    label: 'Portal Manager',
    placeholder: 'Cari menu, panduan, produk, karyawan, atau bulan laporan...',
    examples: ['export gaji desember', 'salah input qris', 'barang exp', 'absen it', 'biaya atk'],
  },
  ADMIN_SHIFT: {
    label: 'Portal Admin Shift',
    placeholder: 'Cari menu operasional, panduan shift, produk, atau pemasok...',
    examples: ['absen it', 'salah input qris', 'barang exp', 'biaya atk', 'tuker shift'],
  },
  GUDANG: {
    label: 'Portal Gudang',
    placeholder: 'Cari tab gudang, panduan restok/FEFO, produk, atau pemasok...',
    examples: ['barang exp', 'tanpa expired', 'bonus gratis', 'rusak retur', 'tambah produk'],
  },
};

function renderLocalCategoryIcon(category: SearchEntryCategory) {
  switch (category) {
    case 'LAPORAN':
      return <BarChart3 size={15} aria-hidden="true" />;
    case 'PANDUAN':
      return <BookOpen size={15} aria-hidden="true" />;
    case 'OPERASIONAL':
      return <Wrench size={15} aria-hidden="true" />;
    case 'MENU':
    default:
      return <Compass size={15} aria-hidden="true" />;
  }
}

function formatLocalCategoryLabel(category: SearchEntryCategory): string {
  switch (category) {
    case 'LAPORAN':
      return 'Laporan';
    case 'PANDUAN':
      return 'Panduan';
    case 'OPERASIONAL':
      return 'Operasional';
    case 'MENU':
    default:
      return 'Menu';
  }
}

function renderLiveEntityIcon(entityType: LiveEntityType) {
  switch (entityType) {
    case 'PRODUK':
      return <Package size={15} aria-hidden="true" />;
    case 'KARYAWAN':
      return <Users size={15} aria-hidden="true" />;
    case 'SUPPLIER':
      return <Truck size={15} aria-hidden="true" />;
    case 'NOTA':
      return <Receipt size={15} aria-hidden="true" />;
  }
}

function formatLiveEntityLabel(entityType: LiveEntityType): string {
  switch (entityType) {
    case 'PRODUK':
      return 'Produk';
    case 'KARYAWAN':
      return 'Karyawan';
    case 'SUPPLIER':
      return 'Pemasok';
    case 'NOTA':
      return 'Nota';
  }
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

export default function PortalQuickSearch({
  scope,
  triggerLabel = 'Cari cepat...',
  onGudangAction,
}: PortalQuickSearchProps) {
  const router = useRouter();
  const titleId = useId();
  const inputId = useId();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectionState, setSelectionState] = useState<{ key: string; index: number }>({
    key: '',
    index: 0,
  });
  const [liveState, setLiveState] = useState<{
    requestKey: string;
    items: LiveQuickSearchItem[];
  }>({
    requestKey: '',
    items: [],
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recordedMissesRef = useRef<Set<string>>(new Set());

  const scopeMeta = SCOPE_META[scope];
  const trimmedQuery = query.trim();

  const localResult = useMemo(
    () => searchPortalLocal(scope, trimmedQuery, { limit: 7 }),
    [scope, trimmedQuery],
  );

  const quickShortcuts = useMemo(() => getQuickShortcuts(scope), [scope]);

  const effectiveLiveQuery = useMemo(() => {
    if (trimmedQuery.length < 2 || localResult.restrictedNotice) return '';
    if (localResult.liveQuery.length >= 2) return localResult.liveQuery;
    if (localResult.items.length === 0 && localResult.normalizedQuery.length >= 2) {
      return localResult.normalizedQuery;
    }
    return '';
  }, [trimmedQuery, localResult]);

  const currentLiveKey = isOpen && effectiveLiveQuery ? `${scope}::${effectiveLiveQuery}` : '';
  const visibleLiveItems = useMemo(
    () => (currentLiveKey && liveState.requestKey === currentLiveKey ? liveState.items : []),
    [currentLiveKey, liveState],
  );
  const isFetchingLive = Boolean(currentLiveKey && liveState.requestKey !== currentLiveKey);

  const displayLocalItems = trimmedQuery ? localResult.items : quickShortcuts;

  const selectableOptions = useMemo<SelectableOption[]>(() => {
    const combined: SelectableOption[] = [];
    for (const item of displayLocalItems) {
      combined.push({ kind: 'local', key: `local:${item.id}`, item });
    }
    if (trimmedQuery) {
      for (const item of visibleLiveItems) {
        combined.push({ kind: 'live', key: `live:${item.id}`, item });
      }
    }
    return combined;
  }, [displayLocalItems, visibleLiveItems, trimmedQuery]);

  const selectionContextKey = `${scope}:${trimmedQuery}:${selectableOptions.length}`;
  const activeIndex =
    selectionState.key === selectionContextKey && selectableOptions.length > 0
      ? Math.min(selectionState.index, selectableOptions.length - 1)
      : 0;

  const closeModal = useCallback(() => {
    setIsOpen(false);
    setQuery('');
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }, []);

  const openModal = useCallback(() => {
    setIsOpen(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, []);

  const executeTarget = useCallback(
    (target: SearchTarget) => {
      setIsOpen(false);
      setQuery('');
      if (target.type === 'gudang_action') {
        if (onGudangAction) {
          onGudangAction(target.action);
        } else {
          const params = new URLSearchParams();
          if (target.action.tab) params.set('tab', target.action.tab);
          if (target.action.searchQuery) params.set('q', target.action.searchQuery);
          if (target.action.openNewProduct) params.set('action', 'newProduct');
          const qs = params.toString();
          router.push(qs ? `/gudang?${qs}` : '/gudang');
        }
        return;
      }
      router.push(target.href);
    },
    [onGudangAction, router],
  );

  // Global keyboard shortcuts: Ctrl+K / Cmd+K dan '/' (di luar input)
  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) {
          closeModal();
        } else {
          openModal();
        }
        return;
      }

      if (
        !isOpen &&
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isEditableElement(document.activeElement)
      ) {
        e.preventDefault();
        openModal();
      }
    }

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen, openModal, closeModal]);

  // Body scroll lock saat dialog terbuka
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Debounced live entity lookup (250ms) + AbortController + telemetry miss
  useEffect(() => {
    if (!isOpen || !currentLiveKey || !effectiveLiveQuery) return;
    if (liveState.requestKey === currentLiveKey) return;

    const controller = new AbortController();
    const portalHeader = scope === 'GUDANG' ? 'gudang' : 'admin';
    const localCount = localResult.items.length;
    const rawForTelemetry = trimmedQuery.slice(0, 100);
    const normalizedKey = `${scope}:${localResult.normalizedQuery}`;

    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        scope,
        q: effectiveLiveQuery,
      });

      fetch(`/api/portal/quick-search?${params.toString()}`, {
        signal: controller.signal,
        headers: { 'x-portal-scope': portalHeader },
      })
        .then(async (res) => {
          if (!res.ok) return [] as LiveQuickSearchItem[];
          const json = (await res.json()) as {
            success?: boolean;
            data?: { items?: LiveQuickSearchItem[] };
          };
          return json.success && Array.isArray(json.data?.items) ? json.data.items : [];
        })
        .then((items) => {
          if (controller.signal.aborted) return;
          setLiveState({ requestKey: currentLiveKey, items });

          // Catat telemetry miss secara fire-and-forget terdeduplikasi
          if (
            rawForTelemetry.length >= 3 &&
            localCount === 0 &&
            items.length === 0 &&
            !recordedMissesRef.current.has(normalizedKey)
          ) {
            recordedMissesRef.current.add(normalizedKey);
            fetch('/api/portal/quick-search', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-portal-scope': portalHeader,
              },
              body: JSON.stringify({
                scope,
                query: rawForTelemetry,
                localResultCount: 0,
                liveResultCount: 0,
              }),
            }).catch(() => {
              // Abaikan kegagalan telemetry agar tidak mengganggu pengguna
            });
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setLiveState({ requestKey: currentLiveKey, items: [] });
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    isOpen,
    currentLiveKey,
    effectiveLiveQuery,
    scope,
    localResult.items.length,
    localResult.normalizedQuery,
    trimmedQuery,
    liveState.requestKey,
  ]);

  function handleDialogKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
      return;
    }

    if (selectableOptions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % selectableOptions.length;
      setSelectionState({ key: selectionContextKey, index: next });
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (activeIndex - 1 + selectableOptions.length) % selectableOptions.length;
      setSelectionState({ key: selectionContextKey, index: prev });
      return;
    }

    if (e.key === 'Enter' && document.activeElement === inputRef.current) {
      const selected = selectableOptions[activeIndex];
      if (selected) {
        e.preventDefault();
        executeTarget(selected.item.target);
      }
    }
  }

  const showEmptyMiss =
    Boolean(trimmedQuery) &&
    !localResult.restrictedNotice &&
    !isFetchingLive &&
    localResult.items.length === 0 &&
    visibleLiveItems.length === 0;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="portal-qs-trigger"
        onClick={openModal}
        aria-label="Cari menu, panduan, atau data"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="Pencarian cepat & panduan (Ctrl+K atau /)"
        style={{ minWidth: 44, minHeight: 44 }}
      >
        <Search size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span className="portal-qs-trigger__label">{triggerLabel}</span>
        <kbd className="portal-qs-kbd">Ctrl+K</kbd>
      </button>

      {isOpen && (
        <div
          className="portal-qs-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="portal-qs-dialog"
            style={{ maxHeight: '90dvh', overflowY: 'auto' }}
            onKeyDown={handleDialogKeyDown}
          >
            <h2 id={titleId} className="sr-only">
              Pencarian Cepat {scopeMeta.label}
            </h2>

            {/* Search Input Header */}
            <div className="portal-qs-header">
              <div className="portal-qs-input-wrap">
                <Search size={18} aria-hidden="true" className="portal-qs-input-icon" />
                <input
                  ref={inputRef}
                  id={inputId}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={scopeMeta.placeholder}
                  aria-label="Ketik kata kunci pencarian"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={120}
                  className="portal-qs-input"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      inputRef.current?.focus();
                    }}
                    aria-label="Hapus kata kunci"
                    className="portal-qs-icon-btn"
                    style={{ minWidth: 44, minHeight: 44 }}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Tutup pencarian cepat"
                className="portal-qs-icon-btn portal-qs-close-btn"
                style={{ minWidth: 44, minHeight: 44 }}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {/* Scope & Detected Month Slot Indicator */}
            <div className="portal-qs-meta-bar">
              <span className="portal-qs-scope-pill">{scopeMeta.label}</span>
              {localResult.slots.monthLabel && (
                <span className="portal-qs-slot-pill">
                  Periode terdeteksi: {localResult.slots.monthLabel} {localResult.slots.year}
                </span>
              )}
              {isFetchingLive && (
                <span className="portal-qs-loading-pill" role="status">
                  <Loader2 size={12} className="spin-icon" aria-hidden="true" />
                  Mencari data langsung...
                </span>
              )}
            </div>

            {/* Body Results */}
            <div className="portal-qs-body">
              {!trimmedQuery && (
                <div className="portal-qs-examples">
                  <div className="portal-qs-section-label">Contoh pencarian cepat</div>
                  <div className="portal-qs-chip-row">
                    {scopeMeta.examples.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="portal-qs-chip"
                        onClick={() => {
                          setQuery(ex);
                          inputRef.current?.focus();
                        }}
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {displayLocalItems.length > 0 && (
                <div className="portal-qs-section">
                  <div className="portal-qs-section-label">
                    {trimmedQuery ? 'Menu dan Panduan Ringkas' : 'Pintasan Utama'}
                  </div>
                  <div className="portal-qs-list" role="listbox" aria-label="Hasil menu dan panduan">
                    {displayLocalItems.map((item, idx) => {
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          className={`portal-qs-item${isActive ? ' portal-qs-item--active' : ''}`}
                          onMouseEnter={() =>
                            setSelectionState({ key: selectionContextKey, index: idx })
                          }
                          onClick={() => executeTarget(item.target)}
                        >
                          <div className="portal-qs-item__top">
                            <div className="portal-qs-item__heading">
                              <span className="portal-qs-item__icon">
                                {renderLocalCategoryIcon(item.category)}
                              </span>
                              <div className="portal-qs-item__titles">
                                <span className="portal-qs-item__title">{item.title}</span>
                                <span className="portal-qs-item__subtitle">{item.subtitle}</span>
                              </div>
                            </div>
                            <span className="portal-qs-item__badge">
                              {formatLocalCategoryLabel(item.category)}
                            </span>
                          </div>

                          {trimmedQuery && item.steps.length > 0 && (
                            <ol className="portal-qs-steps">
                              {item.steps.map((step, sIdx) => (
                                <li key={sIdx}>{step}</li>
                              ))}
                            </ol>
                          )}

                          <div className="portal-qs-item__cta">
                            <span>{item.target.ctaLabel}</span>
                            <ArrowRight size={14} aria-hidden="true" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {trimmedQuery && visibleLiveItems.length > 0 && (
                <div className="portal-qs-section">
                  <div className="portal-qs-section-label">Data Langsung dari Sistem</div>
                  <div className="portal-qs-list" role="listbox" aria-label="Hasil data langsung">
                    {visibleLiveItems.map((item, liveIdx) => {
                      const globalIdx = displayLocalItems.length + liveIdx;
                      const isActive = globalIdx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          className={`portal-qs-item portal-qs-item--compact${isActive ? ' portal-qs-item--active' : ''}`}
                          onMouseEnter={() =>
                            setSelectionState({ key: selectionContextKey, index: globalIdx })
                          }
                          onClick={() => executeTarget(item.target)}
                        >
                          <div className="portal-qs-item__top">
                            <div className="portal-qs-item__heading">
                              <span className="portal-qs-item__icon portal-qs-item__icon--live">
                                {renderLiveEntityIcon(item.entityType)}
                              </span>
                              <div className="portal-qs-item__titles">
                                <span className="portal-qs-item__title">{item.title}</span>
                                <span className="portal-qs-item__subtitle">{item.subtitle}</span>
                              </div>
                            </div>
                            <span className="portal-qs-item__badge portal-qs-item__badge--live">
                              {item.badge ?? formatLiveEntityLabel(item.entityType)}
                            </span>
                          </div>
                          <div className="portal-qs-item__cta">
                            <span>{item.target.ctaLabel}</span>
                            <ArrowRight size={14} aria-hidden="true" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {localResult.restrictedNotice && (
                <div className="portal-qs-restricted" role="status">
                  <div className="portal-qs-restricted__header">
                    <ShieldAlert size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
                    <span className="portal-qs-restricted__title">
                      {localResult.restrictedNotice.title}
                    </span>
                  </div>
                  <p className="portal-qs-restricted__desc">
                    {localResult.restrictedNotice.message}
                  </p>
                  <div className="portal-qs-chip-row">
                    {scopeMeta.examples.slice(0, 4).map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="portal-qs-chip"
                        onClick={() => {
                          setQuery(ex);
                          inputRef.current?.focus();
                        }}
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {showEmptyMiss && (
                <div className="portal-qs-empty" role="status">
                  <p className="portal-qs-empty__title">
                    Belum ada hasil cocok untuk &ldquo;{trimmedQuery}&rdquo;
                  </p>
                  <p className="portal-qs-empty__desc">
                    Coba kata kunci yang lebih singkat seperti nama produk, nama pemasok, atau pilih contoh berikut.
                  </p>
                  <div className="portal-qs-chip-row" style={{ justifyContent: 'center' }}>
                    {scopeMeta.examples.slice(0, 4).map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="portal-qs-chip"
                        onClick={() => {
                          setQuery(ex);
                          inputRef.current?.focus();
                        }}
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Keyboard Hints */}
            <div className="portal-qs-footer">
              <span className="portal-qs-hint">
                <kbd>↑</kbd> <kbd>↓</kbd> pilih
              </span>
              <span className="portal-qs-hint">
                <CornerDownLeft size={12} aria-hidden="true" /> buka tujuan
              </span>
              <span className="portal-qs-hint">
                <kbd>Esc</kbd> tutup
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
