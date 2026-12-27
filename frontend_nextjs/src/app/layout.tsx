import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import AccountFormHost from "@/components/account/AccountFormHost";
import ConnectionDialog from "@/components/connection/ConnectionDialog";
import ConnectionGate from "@/components/connection/ConnectionGate";
import FormationAlarmFeed from "@/components/formation/FormationAlarmFeed";
import FormationScanRunner from "@/components/formation/FormationScanRunner";
import AppNav from "@/components/layout/AppNav";
import { NavProgress } from "@/components/layout/NavProgress";
import FirstOpenRedirect from "@/components/layout/FirstOpenRedirect";
import ConnectionSync from "@/components/layout/ConnectionSync";
import UserPrefsSync from "@/components/layout/UserPrefsSync";
import SettingsDialog from "@/components/settings/SettingsDialog";
import LocaleSync from "@/components/layout/LocaleSync";
import ThemeSync from "@/components/layout/ThemeSync";
import NewsAlertRunner from "@/components/news/NewsAlertRunner";
import { LOCALE_INIT_SCRIPT } from "@/i18n/config";
import { Toaster } from "@/components/ui/animated-toast";
import { APP_NAME } from "@/lib/appName";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { STORAGE_MIGRATION_SCRIPT } from "@/lib/storageMigration";
import { VERSION } from "@/app/version";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f7" },
    { media: "(prefers-color-scheme: dark)", color: "#1b1a1d" },
  ],
};

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Next.js + FastAPI Algorithmic Trading Bot",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: APP_NAME,
  },
  icons: {
    icon: { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    // Quadrat ohne Alphakanal: iOS rundet die Ecken selbst
    apple: { url: "/apple-icon-180.png", sizes: "180x180", type: "image/png" },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="tr"
      // Varsayılan koyu; inline script ilk paint'ten önce kullanıcının tercihine göre düzeltir
      className={`${geistSans.variable} ${geistMono.variable} dark h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        {/* Eski anahtar adları, depolamayı okuyan her şeyden önce taşınır.
            suppressHydrationWarning: tarayıcı eklentileri <head>'e script enjekte edebiliyor; pozisyon kayınca hydration uyarısı çıkmasın */}
        <script
          dangerouslySetInnerHTML={{ __html: STORAGE_MIGRATION_SCRIPT }}
          suppressHydrationWarning
        />
        <script
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
          suppressHydrationWarning
        />
        {/* Seçili dili ilk paint'ten önce <html lang>'a yazar */}
        <script
          dangerouslySetInnerHTML={{ __html: LOCALE_INIT_SCRIPT }}
          suppressHydrationWarning
        />
      </head>
      <body
        className="min-h-full flex flex-col text-foreground"
        suppressHydrationWarning
      >
        <ThemeSync />
        <LocaleSync />
        <ConnectionSync />
        <UserPrefsSync />
        <FirstOpenRedirect />
        <FormationScanRunner />
        <FormationAlarmFeed />
        <Suspense fallback={null}>
          <NewsAlertRunner />
        </Suspense>
        {/* Sürüm sunucudan: tarayıcıdaki JS paketi farklı sürümde olsa da hydration tutar (1215-A1.1, UI-33) */}
        <NavProgress>
          <AppNav version={VERSION} />
          <main className="flex-1">
            <ConnectionGate>{children}</ConnectionGate>
          </main>
        </NavProgress>
        <AccountFormHost />
        <ConnectionDialog />
        <SettingsDialog />
        <Toaster />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/service-worker.js')
                    .then(function(reg) { console.log('PWA SW registered:', reg.scope); })
                    .catch(function(err) { console.log('PWA SW error:', err); });
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
