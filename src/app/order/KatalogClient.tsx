'use client';

// =============================================================
// Wiramart v2.0 — KatalogClient
// Client view interaktif untuk search, filter kategori & grid produk.
// =============================================================

import React, { useState, useMemo, useSyncExternalStore } from 'react';
import type { KatalogItem } from '@/features/order/katalog.service';
import KatalogHeader from './components/KatalogHeader';
import CategoryBar, { type CategoryInfo } from './components/CategoryBar';
import ProductCard from './components/ProductCard';
import CartFloatingBar from './components/CartFloatingBar';
import {
  SearchX,
  RefreshCw,
  Download,
  Smartphone,
  CheckCircle2,
  X,
  Copy,
} from 'lucide-react';

interface KatalogClientProps {
  initialItems: KatalogItem[];
}

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

const PWA_INSTALL_EVENT = 'wiramart-pwa-install-state-change';
const INITIAL_VISIBLE_COUNT = 30;
const VISIBLE_STEP = 30;

let deferredPwaPrompt: BeforeInstallPromptEvent | null = null;
let isPwaInstalledInRuntime = false;
let swListenerInitialized = false;

function initPwaInstallListeners(): void {
  if (typeof window === 'undefined' || swListenerInitialized) return;
  swListenerInitialized = true;

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        // Service worker registration optional fallback
      });
  }

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPwaPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event(PWA_INSTALL_EVENT));
  });

  window.addEventListener('appinstalled', () => {
    deferredPwaPrompt = null;
    isPwaInstalledInRuntime = true;
    window.dispatchEvent(new Event(PWA_INSTALL_EVENT));
  });
}

if (typeof window !== 'undefined') {
  initPwaInstallListeners();
}

function subscribePwaInstallState(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  initPwaInstallListeners();
  window.addEventListener(PWA_INSTALL_EVENT, callback);
  const mq = window.matchMedia('(display-mode: standalone)');
  mq.addEventListener?.('change', callback);
  return () => {
    window.removeEventListener(PWA_INSTALL_EVENT, callback);
    mq.removeEventListener?.('change', callback);
  };
}

function getIsStandaloneSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  if (isPwaInstalledInRuntime) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

function getHasNativePromptSnapshot(): boolean {
  return deferredPwaPrompt !== null;
}

export default function KatalogClient({ initialItems }: KatalogClientProps) {
  const [items, setItems] = useState<KatalogItem[]>(initialItems);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('ALL');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const isStandalonePwa = useSyncExternalStore(subscribePwaInstallState, getIsStandaloneSnapshot, () => false);
  const hasNativeInstallPrompt = useSyncExternalStore(subscribePwaInstallState, getHasNativePromptSnapshot, () => false);

  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);
  const [copiedLinkToast, setCopiedLinkToast] = useState(false);

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleSelectCategory = (categoryId: string) => {
    setSelectedCategoryId(categoryId);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleTriggerInstallPwa = async () => {
    if (deferredPwaPrompt) {
      try {
        await deferredPwaPrompt.prompt();
        const choice = await deferredPwaPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          deferredPwaPrompt = null;
          isPwaInstalledInRuntime = true;
          window.dispatchEvent(new Event(PWA_INSTALL_EVENT));
        }
        return;
      } catch {
        // fallback ke panduan visual bila prompt gagal dipanggil
      }
    }
    setShowInstallGuideModal(true);
  };

  const handleCopyOrderUrl = async () => {
    try {
      const targetUrl = typeof window !== 'undefined' ? `${window.location.origin}/order` : '';
      await navigator.clipboard.writeText(targetUrl);
      setCopiedLinkToast(true);
      window.setTimeout(() => setCopiedLinkToast(false), 2400);
    } catch {
      // ignore
    }
  };

  // Dynamic Categories from available products
  const categories: CategoryInfo[] = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();

    for (const item of items) {
      const existing = map.get(item.categoryId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(item.categoryId, {
          id: item.categoryId,
          name: item.categoryName,
          count: 1,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  // Filtered Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    return items.filter((product) => {
      const matchesCategory =
        selectedCategoryId === 'ALL' || product.categoryId === selectedCategoryId;
      const matchesSearch =
        q.length === 0 ||
        product.name.toLowerCase().includes(q) ||
        product.categoryName.toLowerCase().includes(q);

      return matchesCategory && matchesSearch;
    });
  }, [items, searchQuery, selectedCategoryId]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount],
  );
  const remainingCount = Math.max(0, filteredProducts.length - visibleProducts.length);

  // Pull-to-refresh or reload catalog
  const handleRefresh = async () => {
    try {
      setIsRefreshing(true);
      const res = await fetch('/api/order/katalog', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data?.items) {
          setItems(json.data.items);
        }
      }
    } catch {
      // ignore
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <main style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
      {/* Modal Panduan Install PWA (Muncul jika browser HP butuh klik menu Chrome / Safari atau dibuka dari WhatsApp) */}
      {showInstallGuideModal && (
        <div
          className="pwa-welcome-overlay"
          onClick={() => setShowInstallGuideModal(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div className="pwa-install-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="pwa-install-modal-header">
              <div className="pwa-install-modal-badge">
                <Smartphone size={16} />
                <span>INSTALASI APLIKASI WIRAMART</span>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                className="pwa-install-modal-close"
                aria-label="Tutup panduan install"
              >
                <X size={18} />
              </button>
            </div>

            <h3 id="pwa-install-guide-title" className="pwa-install-modal-title">
              Pasang Aplikasi Wiramart di HP Anda
            </h3>
            <p className="pwa-install-modal-desc">
              Pasang ikon Wiramart di layar utama HP agar langsung membuka katalog pesan antar dalam sekali ketuk.
            </p>

            {hasNativeInstallPrompt && (
              <button
                type="button"
                onClick={() => {
                  setShowInstallGuideModal(false);
                  void handleTriggerInstallPwa();
                }}
                className="pwa-welcome-cta"
                style={{ marginBottom: 14 }}
              >
                <Download size={17} />
                <span>Instal Sekarang (1-Klik Otomatis)</span>
              </button>
            )}

            <div className="pwa-install-steps-list">
              <div className="pwa-install-step-box">
                <div className="pwa-install-step-title">
                  <CheckCircle2 size={16} />
                  <span>HP Android (Google Chrome)</span>
                </div>
                <ol className="pwa-install-step-ol">
                  <li>Pastikan halaman ini dibuka di aplikasi <strong>Google Chrome</strong> (bukan browser di dalam WhatsApp/Instagram).</li>
                  <li>Ketuk ikon <strong>Titik Tiga (⋮)</strong> di pojok kanan atas Chrome.</li>
                  <li>Pilih <strong>&ldquo;Instal aplikasi&rdquo; (Install app)</strong> atau <strong>&ldquo;Tambahkan ke Layar Utama&rdquo;</strong>, lalu ketuk <strong>Instal</strong>.</li>
                </ol>
              </div>

              <div className="pwa-install-step-box">
                <div className="pwa-install-step-title">
                  <CheckCircle2 size={16} />
                  <span>iPhone / iPad (Safari)</span>
                </div>
                <ol className="pwa-install-step-ol">
                  <li>Buka halaman ini di browser <strong>Safari</strong>.</li>
                  <li>Ketuk ikon <strong>Bagikan (Share)</strong> di bilah bawah layar.</li>
                  <li>Geser ke bawah dan pilih <strong>&ldquo;Tambahkan ke Layar Utama&rdquo; (Add to Home Screen)</strong>.</li>
                </ol>
              </div>
            </div>

            <div className="pwa-install-modal-actions">
              <button
                type="button"
                onClick={handleCopyOrderUrl}
                className="pwa-install-copy-btn"
              >
                <Copy size={15} />
                <span>{copiedLinkToast ? 'Link /order Tersalin!' : 'Salin Link untuk Dibuka di Chrome'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                className="pwa-install-done-btn"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Header with Search */}
      <KatalogHeader
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        onInstallPwa={handleTriggerInstallPwa}
        canShowInstallBtn={!isStandalonePwa}
        hasNativeInstallPrompt={hasNativeInstallPrompt}
      />

      {/* Smart Install App Strip (Hanya muncul bila belum di-install sebagai PWA standalone) */}
      {!isStandalonePwa && !installBannerDismissed && (
        <div className="pwa-install-smart-strip">
          <button
            type="button"
            onClick={handleTriggerInstallPwa}
            className="pwa-install-smart-strip__main"
          >
            <div className="pwa-install-smart-strip__icon">
              <Download size={16} />
            </div>
            <div className="pwa-install-smart-strip__text">
              <strong>
                {hasNativeInstallPrompt
                  ? 'Aplikasi Wiramart Siap Di-download!'
                  : 'Pasang Aplikasi Wiramart di HP'}
              </strong>
              <span>
                {hasNativeInstallPrompt
                  ? 'Ketuk di sini untuk instal aplikasi langsung ke layar utama HP'
                  : 'Ketuk untuk instal ke layar utama HP (akses 1-klik & layar penuh)'}
              </span>
            </div>
            <span className="pwa-install-smart-strip__cta">Instal</span>
          </button>
          <button
            type="button"
            onClick={() => setInstallBannerDismissed(true)}
            className="pwa-install-smart-strip__close"
            aria-label="Sembunyikan banner instal aplikasi"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Categories Horizontal Scroll */}
      <CategoryBar
        categories={categories}
        selectedCategoryId={selectedCategoryId}
        onSelectCategory={handleSelectCategory}
      />

      {/* Catalog Meta Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 16px 12px 16px',
        }}
      >
        <span
          style={{
            fontSize: 12.5,
            color: 'var(--pwa-text-muted)',
            fontWeight: 500,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {visibleProducts.length < filteredProducts.length ? (
            <>
              Menampilkan <strong>{visibleProducts.length}</strong> dari{' '}
              <strong>{filteredProducts.length}</strong> produk
            </>
          ) : (
            <>
              Menampilkan <strong>{filteredProducts.length}</strong> produk
            </>
          )}
        </span>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={isRefreshing}
          className="pwa-refresh-btn"
          title="Segarkan data stok"
        >
          <RefreshCw
            size={12}
            style={{
              animation: isRefreshing ? 'spin 1s linear infinite' : 'none',
            }}
          />
          <span>{isRefreshing ? 'Memuat...' : 'Segarkan'}</span>
        </button>
      </div>

      {/* Product Grid / Empty Search */}
      {filteredProducts.length === 0 ? (
        <div className="pwa-empty-state" style={{ margin: 'auto 0' }}>
          <div className="pwa-empty-icon">
            <SearchX size={32} />
          </div>
          <h3 className="pwa-empty-title">Produk Tidak Ditemukan</h3>
          <p className="pwa-empty-desc">
            {searchQuery
              ? `Tidak ada produk dengan kata kunci "${searchQuery}". Coba kata kunci lain.`
              : 'Belum ada produk aktif di kategori ini.'}
          </p>
        </div>
      ) : (
        <>
          <div className="pwa-product-grid">
            {visibleProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>

          {remainingCount > 0 && (
            <div className="pwa-load-more-wrap">
              <button
                type="button"
                className="pwa-load-more-btn"
                onClick={() => setVisibleCount((prev) => prev + VISIBLE_STEP)}
              >
                Tampilkan Lebih Banyak (sisa {remainingCount} produk)
              </button>
            </div>
          )}
        </>
      )}

      {/* Floating Cart Indicator */}
      <CartFloatingBar />
    </main>
  );
}
