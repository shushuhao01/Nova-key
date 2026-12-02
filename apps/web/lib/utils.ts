import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { SyntheticEvent } from 'react'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/** 规范化手机号：去除空格 / 连字符 / 括号，剥离 +86、0086、86 前缀 */
export function normalizePhone(raw: string): string {
  let v = raw.replace(/[\s\-()]/g, "")
  if (v.startsWith("+86")) {
    v = v.slice(3)
  } else if (v.startsWith("0086")) {
    v = v.slice(4)
  } else if (v.startsWith("86") && v.length === 13) {
    v = v.slice(2)
  }
  return v
}

/** 校验中国大陆手机号：11 位、1 开头、第二位 3-9 */
export function validatePhone(phone: string): boolean {
  return /^1[3-9]\d{9}$/.test(phone)
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  // Fallback for older environments
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === "x" ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

// Dynamic currency symbol cache (populated from API via initCurrencySymbols)
let currencySymbolMap: Record<string, string> = {}

export function initCurrencySymbols(currencies: { code: string; symbol: string }[]) {
  currencySymbolMap = {}
  for (const c of currencies) {
    currencySymbolMap[c.code] = c.symbol
  }
}

export function getCurrencySymbol(currency?: string): string {
  if (currency && currencySymbolMap[currency]) {
    return currencySymbolMap[currency]
  }
  // Static fallback for common currencies
  switch (currency) {
    case "USD": return "$"
    case "USDT": return "₮"
    case "EUR": return "€"
    case "GBP": return "£"
    case "JPY": return "¥"
    case "CNY":
    default: return "¥"
  }
}

export function formatPrice(amount: number, currency?: string): string {
  return `${getCurrencySymbol(currency)}${amount.toFixed(2)}`
}

/**
 * 是否为微信电脑客户端（Windows / macOS）内置浏览器。
 * 电脑版微信 WebView 不支持 JSAPI 拉起支付（会返回 system:access_denied），
 * 需按普通 PC 浏览器处理，展示扫码支付；手机 / iPad 微信仍走 JSAPI。
 */
export function isWechatDesktopBrowser(): boolean {
  if (typeof window === 'undefined') return false
  const ua = navigator.userAgent.toLowerCase()
  if (!ua.includes('micromessenger')) return false
  // 移动端（含 iPad）微信：不属于电脑客户端
  if (/ipad|iphone|ipod|android|mobile|harmonyos/.test(ua)) return false
  return ua.includes('windowswechat') || ua.includes('macwechat')
    || ua.includes('windows nt') || ua.includes('macintosh') || ua.includes('linux')
}

export function detectPaymentDevice(): string {
  if (typeof window === 'undefined') return 'pc'
  const ua = navigator.userAgent.toLowerCase()
  // 电脑版微信内置浏览器按 PC 处理（走扫码），手机 / iPad 微信仍为 wechat（走 JSAPI）
  if (ua.includes('micromessenger')) return isWechatDesktopBrowser() ? 'pc' : 'wechat'
  if (ua.includes('alipayclient') || ua.includes('alipay')) return 'alipay'
  if (/android|iphone|ipad|ipod|mobile/i.test(ua)) return 'mobile'
  return 'pc'
}

export function isMobileDevice(): boolean {
  return detectPaymentDevice() !== 'pc'
}

/** Strip invisible Unicode control characters (direction marks, zero-width chars, BOM) */
export function stripInvisible(text: string): string {
  return text.replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
}

/**
 * 列表/卡片用小图地址：后端上传时会在 thumbs/ 下生成缩略图，原图保持不变。
 * 老图没有缩略图时返回的地址会 404，调用方需 onError 回退到原图。
 */
export function thumbUrl(url?: string | null): string | undefined {
  if (!url) return undefined
  const isSupported = /\.(jpe?g|png)(\?.*)?$/i.test(url)
  if (!isSupported || !url.includes('/uploads/')) return url
  return url.replace('/uploads/', '/uploads/thumbs/')
}

/** img onError 回退原图（仅回退一次，避免死循环） */
export function fallbackToOriginal(e: SyntheticEvent<HTMLImageElement>, original?: string | null) {
  const img = e.currentTarget
  if (!original || img.dataset.fallback) return
  img.dataset.fallback = '1'
  img.src = original
}

export function formatDateTime(iso: string, locale?: string): string {
  try {
    const date = new Date(iso)
    return date.toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return iso
  }
}
