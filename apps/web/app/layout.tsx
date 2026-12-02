import React from "react"
import type { Metadata, Viewport } from "next"
import { Toaster } from "sonner"
import { AppProviders } from "@/lib/context"
import { ThemeScript } from "./theme-script"
import { DynamicFavicon } from "@/components/dynamic-favicon"
import { ConfirmDialogHost } from "@/components/ui/confirm-dialog"
import "./globals.css"

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"),
  title: {
    template: "%s | Nova key",
    default: "Nova key - Auto Card Delivery",
  },
  description: "Automated virtual goods card delivery platform",
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    siteName: "Nova key",
  },
  twitter: {
    card: "summary_large_image",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
}

/**
 * 发版后浏览器缓存异常（如 net::ERR_CACHE_READ_FAILURE）或旧页面加载已不存在的
 * /_next/static chunk 时会抛出 ChunkLoadError，导致整站显示
 * "Application error: a client-side exception has occurred"。
 * 这里在 hydration 之前注入监听：命中 chunk 加载失败时自动刷新一次（10 秒内不重复），
 * 让用户无感恢复，而不是停在错误页。
 */
const CHUNK_RECOVERY_SCRIPT = `
(function () {
  var KEY = '__chunk_reload_ts__';
  function isAssetFailure(target) {
    if (!target) return false;
    var src = target.src || target.href || '';
    return typeof src === 'string' && src.indexOf('/_next/') !== -1;
  }
  function isChunkMessage(msg) {
    return typeof msg === 'string' && (
      msg.indexOf('ChunkLoadError') !== -1 ||
      /Loading chunk \\S+ failed/.test(msg) ||
      msg.indexOf('Failed to fetch dynamically imported module') !== -1 ||
      msg.indexOf('Importing a module script failed') !== -1 ||
      msg.indexOf('ERR_CACHE_READ_FAILURE') !== -1
    );
  }
  function recover() {
    try {
      var last = Number(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last < 10000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch (e) {}
    location.reload();
  }
  window.addEventListener('error', function (e) {
    if (isAssetFailure(e && e.target) || isChunkMessage(e && e.message)) recover();
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    if (isChunkMessage(r && (r.message || String(r)))) recover();
  });
})();
`


export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh" suppressHydrationWarning>
      <head>
        <ThemeScript />
        <script dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_SCRIPT }} />
      </head>
      <body className="font-sans antialiased" suppressHydrationWarning>
        <AppProviders>
          <DynamicFavicon />
          {children}
          <ConfirmDialogHost />
          <Toaster position="top-center" richColors closeButton />
        </AppProviders>
      </body>
    </html>
  )
}
