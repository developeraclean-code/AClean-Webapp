import React, { lazy, Suspense, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import EmergencyModeView from './views/EmergencyModeView.jsx'
import { getEmergencyVaultMeta } from './lib/emergencyVault.js'
import * as Sentry from "@sentry/react"
import { sentryBeforeSend } from "./lib/sentryPrivacy.js"

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/field-sw.js", { scope: "/" })
      .catch(error => console.warn("[FIELD_SW]", error?.message || error));
  });
}

// Initialize Sentry for error tracking
if (import.meta.env.PROD && import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    release: import.meta.env.VITE_APP_BUILD_SHA || undefined,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend(event) {
      // Skip noisy errors (optional)
      if (event.exception?.values?.[0]?.type === "ChunkLoadError") {
        return null; // Chunk load errors sudah ditangani dengan reload
      }
      return sentryBeforeSend(event);
    }
  });
}

// Auto-reload saat dynamic import gagal (deploy baru di Vercel — asset hash lama hilang).
// index.html kini no-cache (vercel.json) → reload selalu ambil chunk hash terbaru.
// Guard berbasis timestamp: reload maksimal sekali per 15 detik agar tak infinite loop
// bila memang broken (fallback ke error boundary "Silakan refresh").
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault(); // tangani sendiri via reload; jangan lempar error mentah
  const KEY = 'chunk_reload_ts';
  const last = Number(sessionStorage.getItem(KEY) || 0);
  if (Date.now() - last < 15000) return;
  sessionStorage.setItem(KEY, String(Date.now()));
  window.location.reload();
});

const CustomerPortalView = lazy(() => import('./views/CustomerPortalView.jsx'))
const MaintenancePortalView = lazy(() => import('./views/MaintenancePortalView.jsx'))
const ProjectPortalView = lazy(() => import('./views/ProjectPortalView.jsx'))
const FieldEmergencyReportView = lazy(() => import('./views/FieldEmergencyReportView.jsx'))

// Deteksi path token portal — render portal tanpa App shell.
// Customer portal: /status/<48-hex> atau /<48-hex>
const pathMatch = window.location.pathname.match(/^\/(?:status\/)?([a-f0-9]{48})$/)
// Maintenance portal B2B — dua format didukung:
//   Baru: /status/mtk_xxxxx  (app.aclean.id/status/mtk_xxx)
//   Lama: /m/mtk_xxxxx       (backward compat — QR lama / link yang sudah terlanjur dibagikan)
const maintMatch = window.location.pathname.match(/^\/(?:status\/|m\/)(mtk_[a-z0-9]{40})$/)
// Project portal — /p/ptk_xxxxx atau /status/ptk_xxxxx
const projMatch = window.location.pathname.match(/^\/(?:status\/|p\/)(ptk_[a-z0-9]{40})$/)

// Jika cache lama masih membuka domain customer lama tanpa token yang valid,
// redirect ke landing page agar tidak tampil halaman login internal
const isCustomerDomain = window.location.hostname === "status.aclean.id";
if (isCustomerDomain && !pathMatch && !maintMatch && !projMatch) {
  window.location.replace("https://aclean.id");
}

const portalFallback = (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#f0f4f8" }}>
    <div style={{ textAlign: "center", fontFamily: "sans-serif" }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>❄️</div>
      <div style={{ fontWeight: 700, color: "#0369a1" }}>Memuat...</div>
    </div>
  </div>
)

const portalErrorFallback = (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#f0f4f8" }}>
    <div style={{ textAlign: "center", fontFamily: "sans-serif", padding: 24 }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
      <div style={{ fontWeight: 700, color: "#dc2626" }}>Halaman gagal dimuat</div>
      <div style={{ fontSize: 14, color: "#475569", marginTop: 8 }}>Coba muat ulang halaman ini.</div>
      <button type="button" onClick={() => window.location.reload()} style={{ marginTop: 16, padding: "10px 16px", border: 0, borderRadius: 8, background: "#0369a1", color: "white", cursor: "pointer" }}>
        Muat ulang
      </button>
    </div>
  </div>
)

function Root() {
  const [emergencyActive, setEmergencyActive] = useState(() => Boolean(getEmergencyVaultMeta()?.active))
  const emergencyInitialAccess = useRef(null)
  if (window.location.pathname === '/field-emergency') {
    return <Sentry.ErrorBoundary fallback={portalErrorFallback}><Suspense fallback={portalFallback}><FieldEmergencyReportView /></Suspense></Sentry.ErrorBoundary>
  }
  if (maintMatch) {
    return (
      <Sentry.ErrorBoundary fallback={portalErrorFallback}>
        <Suspense fallback={portalFallback}>
          <MaintenancePortalView token={maintMatch[1]} />
        </Suspense>
      </Sentry.ErrorBoundary>
    )
  }
  if (projMatch) {
    return (
        <Sentry.ErrorBoundary fallback={portalErrorFallback}>
        <Suspense fallback={portalFallback}>
          <ProjectPortalView token={projMatch[1]} />
        </Suspense>
      </Sentry.ErrorBoundary>
    )
  }
  if (pathMatch) {
    return (
      <Sentry.ErrorBoundary fallback={portalErrorFallback}>
        <Suspense fallback={
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#f0f4f8" }}>
            <div style={{ textAlign: "center", fontFamily: "sans-serif" }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>❄️</div>
              <div style={{ fontWeight: 700, color: "#0369a1" }}>Memuat...</div>
            </div>
          </div>
        }>
          <CustomerPortalView token={pathMatch[1]} />
        </Suspense>
      </Sentry.ErrorBoundary>
    )
  }
  return (
    <Sentry.ErrorBoundary fallback={
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#f0f4f8" }}>
        <div style={{ textAlign: "center", fontFamily: "sans-serif" }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>⚠️</div>
          <div style={{ fontWeight: 700, color: "#dc2626" }}>Ada kesalahan</div>
          <div style={{ fontSize: 14, color: "#666", marginTop: 8 }}>Silakan refresh halaman</div>
        </div>
      </div>
    }>
      {emergencyActive
        ? <EmergencyModeView initialAccess={emergencyInitialAccess.current} onInitialAccessConsumed={() => { emergencyInitialAccess.current = null }} onClosed={() => setEmergencyActive(false)} />
        : <App onEmergencyActivated={access => { emergencyInitialAccess.current = access; setEmergencyActive(true) }} />}
    </Sentry.ErrorBoundary>
  )
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
)
