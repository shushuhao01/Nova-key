"use client"

import { useState, useEffect, useCallback, useRef, type RefObject, type ReactNode } from "react"
import { Plus, Search, Edit, Trash2, Upload, X, AlertCircle, ChevronDown, EyeOff, Eye, KeyRound, Loader2, ImagePlus, Link2, Package, ShoppingCart, MousePointerClick, Megaphone, History, Layers, Tag, Clock, ExternalLink, Image as ImageIcon } from "lucide-react"
import { toast } from "sonner"
import Link from "next/link"
import { cn, getCurrencySymbol, thumbUrl, fallbackToOriginal } from "@/lib/utils"
import { Modal } from "@/components/ui/modal"
import { useLocale } from "@/lib/context"
import { adminProductApi, adminCategoryApi, adminCardKeyApi, currencyApi, withMockFallback } from "@/services/api"
import { mockCategories } from "@/lib/mock-data"
import type { ProductDetail, Category, ProductSpec, CurrencyItem, CardKeyStockSummary, CardImportBatch } from "@/types"

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp", "image/svg+xml"]
const ALLOWED_IMAGE_ACCEPT = ".jpg,.jpeg,.png,.gif,.webp,.bmp,.svg"

function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return "不支持的图片格式，仅支持 JPG/PNG/GIF/WebP/BMP/SVG"
  }
  if (file.size > 10 * 1024 * 1024) {
    return "图片大小不能超过 10MB"
  }
  return null
}

/** 低库存判断：多规格商品任一 SKU 可用库存低于阈值即视为低库存 */
function isLowStock(product: ProductDetail): boolean {
  const threshold = product.low_stock_threshold ?? 10
  if (product.has_specs && product.specs?.length) {
    return product.specs.some((s) => s.stock_available <= threshold)
  }
  return product.stock_available > 0 && product.stock_available <= threshold
}

/** 商品详情弹窗分区卡片 */
function DetailSection({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-3">
        <span className="text-muted-foreground">{icon}</span>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

/** 商品详情弹窗信息行 */
function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 py-1.5 text-sm last:border-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="break-all text-right text-foreground">{children}</span>
    </div>
  )
}

export default function AdminProductsPage() {
  const { t } = useLocale()
  const [products, setProducts] = useState<ProductDetail[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [currencies, setCurrencies] = useState<CurrencyItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const pageSize = 20

  // Modal states
  const [showModal, setShowModal] = useState(false)
  const [editingProduct, setEditingProduct] = useState<ProductDetail | null>(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null)
  const [showImportModal, setShowImportModal] = useState<ProductDetail | null>(null)
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [detailProduct, setDetailProduct] = useState<ProductDetail | null>(null)
  const [detailStock, setDetailStock] = useState<CardKeyStockSummary[]>([])
  const [detailBatches, setDetailBatches] = useState<CardImportBatch[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [detailUploading, setDetailUploading] = useState(false)
  const [detailImagesUploading, setDetailImagesUploading] = useState(false)
  const [galleryUploading, setGalleryUploading] = useState(false)
  const [specsEnabled, setSpecsEnabled] = useState(false)
  const detailTextareaRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const categoryRef = useRef<HTMLSelectElement>(null)
  const basePriceRef = useRef<HTMLInputElement>(null)
  const [formErrors, setFormErrors] = useState<Record<string, boolean>>({})

  // Form state
  const [formData, setFormData] = useState({
    title: "",
    description: "",
    detail_md: "",
    detail_images: [] as string[],
    category_id: "",
    base_price: "",
    currency: "CNY",
    cover_url: "",
    gallery_images: [] as string[],
    video_url: "",
    low_stock_threshold: "10",
    wholesale_enabled: false,
    is_enabled: true,
    homepage_visible: true,
    initial_sales: "",
    sort_order: "",
    delivery_type: "AUTO",
  })
  const [formSpecs, setFormSpecs] = useState<{ id?: string; name: string; price: string; card_key_count?: number }[]>([])
  const [specDeleteConfirm, setSpecDeleteConfirm] = useState<{ idx: number; name: string; count: number } | null>(null)

  // Import modal state
  const [importSpecId, setImportSpecId] = useState("")
  const [importContent, setImportContent] = useState("")
  const [importing, setImporting] = useState(false)

  const fetchProducts = useCallback(async () => {
    setLoading(true)
    try {
      const data = await withMockFallback(
        () => adminProductApi.getList({
          page,
          page_size: pageSize,
          category_id: categoryFilter || undefined,
          is_enabled: statusFilter ? (statusFilter === "enabled" ? 1 : 0) : undefined,
          keyword: search || undefined,
        }),
        () => {
          // Mock fallback: build PaginatedData<ProductDetail> from mock
          const { mockProducts } = require("@/lib/mock-data")
          const { mockProductDetail } = require("@/lib/mock-data")
          let list = mockProducts.map((p: any) => mockProductDetail(p.id)).filter(Boolean)
          if (categoryFilter) list = list.filter((p: ProductDetail) => p.category_id === categoryFilter)
          if (statusFilter === "enabled") list = list.filter((p: ProductDetail) => p.is_enabled !== false)
          if (statusFilter === "disabled") list = list.filter((p: ProductDetail) => p.is_enabled === false)
          if (search) {
            const kw = search.toLowerCase()
            list = list.filter((p: ProductDetail) => p.title.toLowerCase().includes(kw))
          }
          return { list: list.slice((page - 1) * pageSize, page * pageSize), pagination: { page, page_size: pageSize, total: list.length } }
        }
      )
      setProducts(data.list)
      setTotal(data.pagination.total)
    } catch {
      setProducts([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [page, categoryFilter, statusFilter, search])

  useEffect(() => {
    async function fetchInitData() {
      try {
        const [cats, curs] = await Promise.all([
          withMockFallback(
            () => adminCategoryApi.getList(),
            () => [...mockCategories]
          ),
          withMockFallback(
            () => currencyApi.getList(),
            () => [
              { code: "CNY", name: "人民币", symbol: "¥" },
              { code: "USD", name: "美元", symbol: "$" },
              { code: "USDT", name: "USDT (TRC-20)", symbol: "₮" },
            ] as CurrencyItem[]
          ),
        ])
        setCategories(cats)
        setCurrencies(curs)
      } catch {
        setCategories([])
        setCurrencies([])
      }
    }
    fetchInitData()
  }, [])

  useEffect(() => { fetchProducts() }, [fetchProducts])

  const getCategoryName = (id: string) => categories.find(c => c.id === id)?.name || "-"

  const handleEdit = (product: ProductDetail) => {
    setEditingProduct(product)
    setFormData({
      title: product.title,
      description: product.description || "",
      detail_md: product.detail_md || "",
      detail_images: product.detail_images || [],
      category_id: product.category_id,
      base_price: String(product.base_price),
      currency: product.currency || "CNY",
      cover_url: product.cover_url || "",
      gallery_images: product.gallery_images || [],
      video_url: product.video_url || "",
      low_stock_threshold: String(product.low_stock_threshold ?? 10),
      wholesale_enabled: false,
      is_enabled: product.is_enabled !== false,
      homepage_visible: product.homepage_visible !== false,
      initial_sales: String(product.initial_sales ?? ""),
      sort_order: String(product.sort_order ?? ""),
      delivery_type: product.delivery_type || "AUTO",
    })
    const specs = product.specs.map(s => ({
      id: s.id,
      name: s.name,
      price: String(s.price),
      card_key_count: s.card_key_count,
    }))
    setFormSpecs(specs)
    setSpecsEnabled(product.spec_enabled === true)
    setShowModal(true)
  }

  const handleDelete = async (id: string) => {
    try {
      await withMockFallback(
        () => adminProductApi.delete(id),
        () => null
      )
      toast.success("删除成功")
      setShowDeleteConfirm(null)
      await fetchProducts()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "删除失败")
    }
  }

  const handleToggleStatus = async (product: ProductDetail) => {
    try {
      await withMockFallback(
        () => adminProductApi.update(product.id, { is_enabled: product.is_enabled === false }),
        () => null
      )
      toast.success(product.is_enabled === false ? "已上架" : "已下架")
      await fetchProducts()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "操作失败")
    }
  }

  const handleToggleHomepage = async (product: ProductDetail) => {
    try {
      const next = product.homepage_visible !== false
      await withMockFallback(
        () => adminProductApi.update(product.id, { homepage_visible: !next }),
        () => null
      )
      toast.success(next ? "已关闭首页显示，商品链接仍可访问" : "已开启首页显示")
      await fetchProducts()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "操作失败")
    }
  }

  const handleCopyLink = async (product: ProductDetail) => {
    // 优先使用短链（/s/{shortCode}），存量商品无短码时回退长链接
    const path = product.short_code ? `/s/${product.short_code}` : `/product/${product.id}`
    const url = `${window.location.origin}${path}`
    try {
      await navigator.clipboard.writeText(url)
      toast.success("商品链接已复制")
    } catch {
      toast.error("复制失败，请手动复制链接")
    }
  }

  const focusFirstError = (errors: Record<string, boolean>, refMap: Record<string, RefObject<HTMLElement | null>>) => {
    for (const key of Object.keys(errors)) {
      if (errors[key] && refMap[key]?.current) {
        refMap[key].current!.focus()
        refMap[key].current!.scrollIntoView({ behavior: "smooth", block: "center" })
        break
      }
    }
  }

  const handleSave = async () => {
    const errors: Record<string, boolean> = {}
    if (!formData.title.trim()) errors.title = true
    if (!formData.category_id) errors.category_id = true
    if (!specsEnabled && (!formData.base_price || parseFloat(formData.base_price) <= 0)) errors.base_price = true

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors)
      const messages: string[] = []
      if (errors.title) messages.push("商品名称")
      if (errors.category_id) messages.push("商品分类")
      if (errors.base_price) messages.push("基础售价")
      toast.error(`请填写：${messages.join("、")}`)
      focusFirstError(errors, { title: titleRef, category_id: categoryRef, base_price: basePriceRef })
      return
    }
    setFormErrors({})

    if (specsEnabled) {
      const specNames = new Set<string>()
      for (const spec of formSpecs) {
        if (!spec.name.trim()) { toast.error("规格名称不能为空"); return }
        if (!spec.price || parseFloat(spec.price) <= 0) { toast.error(`规格「${spec.name || "未命名"}」价格无效`); return }
        const normalizedName = spec.name.trim()
        if (specNames.has(normalizedName)) { toast.error(`规格名称「${normalizedName}」重复`); return }
        specNames.add(normalizedName)
      }
    }
    setSaving(true)
    try {
      // Auto-sync base_price = min(spec prices) when specs enabled
      let basePrice = parseFloat(formData.base_price) || 0
      if (specsEnabled && formSpecs.length > 0) {
        const specPrices = formSpecs.map(s => parseFloat(s.price)).filter(p => p > 0)
        if (specPrices.length > 0) {
          basePrice = Math.min(...specPrices)
        }
      }

      const payload = {
        title: formData.title,
        // 空字符串需原样提交（不能转成 undefined，否则字段会被 JSON 丢弃，后端保留旧值导致无法清空）
        description: formData.description,
        detail_md: formData.detail_md,
        detail_images: formData.detail_images,
        gallery_images: formData.gallery_images,
        category_id: formData.category_id,
        base_price: basePrice,
        currency: formData.currency,
        cover_url: formData.cover_url || undefined,
        video_url: formData.video_url || undefined,
        low_stock_threshold: parseInt(formData.low_stock_threshold) || 10,
        wholesale_enabled: false,
        spec_enabled: specsEnabled,
        is_enabled: formData.is_enabled,
        homepage_visible: formData.homepage_visible,
        initial_sales: parseInt(formData.initial_sales) || 0,
        sort_order: parseInt(formData.sort_order) || undefined,
        delivery_type: formData.delivery_type,
      }

      let productId: string
      if (editingProduct) {
        await withMockFallback(
          () => adminProductApi.update(editingProduct.id, payload),
          () => null
        )
        productId = editingProduct.id
      } else {
        const created = await withMockFallback(
          () => adminProductApi.create(payload),
          () => ({ id: "mock-id" } as ProductDetail)
        )
        productId = created.id
      }

      // Sync specs：仅在多规格启用时执行增删改，停用时仅通过 spec_enabled=false 控制显示，不删除规格
      if (productId && productId !== "mock-id" && specsEnabled) {
        const existingSpecs = editingProduct?.specs || []
        const existingIds = new Set(existingSpecs.map(s => s.id))
        const keepIds = new Set(formSpecs.filter(s => s.id).map(s => s.id!))

        // Delete removed specs (backend will reject if spec has card keys)
        for (const oldSpec of existingSpecs) {
          if (!keepIds.has(oldSpec.id)) {
            try {
              await adminProductApi.deleteSpec(productId, oldSpec.id)
            } catch (err: unknown) {
              // 后端拒绝删除（有卡密）：提示用户但不中断保存流程
              if (err instanceof Error) toast.error(err.message)
            }
          }
        }
        // Update existing + add new specs
        for (const spec of formSpecs) {
          if (spec.id && existingIds.has(spec.id)) {
            const old = existingSpecs.find(s => s.id === spec.id)
            if (old && (old.name !== spec.name || String(old.price) !== spec.price)) {
              try { await adminProductApi.updateSpec(productId, spec.id, { name: spec.name, price: parseFloat(spec.price) }) } catch { /* ignore */ }
            }
          } else {
            try { await adminProductApi.addSpec(productId, { name: spec.name, price: parseFloat(spec.price) }) } catch { /* ignore */ }
          }
        }
      }

      toast.success("保存成功")
      handleCloseModal()
      await fetchProducts()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "保存失败")
    } finally {
      setSaving(false)
    }
  }

  const handleCloseModal = () => {
    setShowModal(false)
    setEditingProduct(null)
    setFormData({ title: "", description: "", detail_md: "", detail_images: [], gallery_images: [], category_id: "", base_price: "", currency: "CNY", cover_url: "", video_url: "", low_stock_threshold: "10", wholesale_enabled: false, is_enabled: true, homepage_visible: true, initial_sales: "", sort_order: "", delivery_type: "AUTO" })
    setFormSpecs([])
    setSpecsEnabled(false)
    setSpecDeleteConfirm(null)
    setFormErrors({})
  }

  const handleImport = async () => {
    if (!showImportModal || !importContent.trim()) {
      toast.error("请输入卡密内容")
      return
    }
    setImporting(true)
    try {
      const result = await withMockFallback(
        () => adminCardKeyApi.import({
          product_id: showImportModal.id,
          spec_id: importSpecId || null,
          content: importContent,
        }),
        () => {
          const lines = importContent.trim().split("\n").filter(Boolean)
          return { id: "mock", product_id: showImportModal.id, spec_id: importSpecId || null, imported_by: "admin", total_count: lines.length, success_count: lines.length, fail_count: 0, fail_detail: null, created_at: new Date().toISOString() }
        }
      )
      toast.success(`导入成功: ${result.success_count} 条${result.fail_count > 0 ? `，失败 ${result.fail_count} 条` : ""}`)
      setShowImportModal(null)
      setImportContent("")
      setImportSpecId("")
      await fetchProducts()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "导入失败")
    } finally {
      setImporting(false)
    }
  }

  /** 打开商品详情弹窗：并行加载商品详情、卡密库存与卡密变动记录 */
  const handleViewDetail = async (product: ProductDetail) => {
    setShowDetailModal(true)
    setDetailProduct(product)
    setDetailStock([])
    setDetailBatches([])
    setDetailLoading(true)
    try {
      const [fresh, stock, batches] = await Promise.all([
        withMockFallback(() => adminProductApi.getDetail(product.id), () => product),
        withMockFallback(
          () => adminCardKeyApi.getStock({ product_id: product.id }),
          () => [] as CardKeyStockSummary[]
        ),
        withMockFallback(
          () => adminCardKeyApi.getImportBatches({ product_id: product.id, page: 1, page_size: 50 }),
          () => ({ list: [] as CardImportBatch[], pagination: { page: 1, page_size: 50, total: 0 } })
        ),
      ])
      setDetailProduct(fresh)
      setDetailStock(stock)
      setDetailBatches(batches.list)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "加载商品详情失败")
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("admin.products")}</h1>
          <p className="text-sm text-muted-foreground">{t("admin.manageProducts")}</p>
        </div>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
          onClick={() => setShowModal(true)}
        >
          <Plus className="h-4 w-4" />
          {t("admin.addProduct")}
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder={t("admin.searchProduct")}
            className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          />
        </div>
        <div className="relative">
          <select
            className="h-10 appearance-none rounded-lg border border-input bg-background pl-3 pr-8 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            value={categoryFilter}
            onChange={(e) => { setCategoryFilter(e.target.value); setPage(1) }}
          >
            <option value="">{t("admin.allCategoriesFilter")}</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        </div>
        <div className="relative">
          <select
            className="h-10 appearance-none rounded-lg border border-input bg-background pl-3 pr-8 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
          >
            <option value="">{t("admin.allStatus")}</option>
            <option value="enabled">{t("admin.active")}</option>
            <option value="disabled">{t("admin.inactive")}</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.product")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.category")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.basePrice")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.stockLabel")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.sold")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">{t("admin.statusLabel")}</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">首页显示</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">商品链接</th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">创建时间</th>
                  <th className="px-4 py-3 text-right font-medium text-muted-foreground">{t("admin.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id} className="border-b border-border/50 last:border-0 hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Link href={`/product/${product.id}`} className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted hover:opacity-80 transition-opacity">
                          {product.cover_url ? (
                            <img src={thumbUrl(product.cover_url)} onError={(e) => fallbackToOriginal(e, product.cover_url)} alt={product.title} className="h-full w-full object-cover" loading="lazy" decoding="async" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">N/A</div>
                          )}
                        </Link>
                        <div className="flex flex-col">
                          <Link href={`/product/${product.id}`} className="font-medium text-foreground hover:text-primary hover:underline transition-colors">
                            {product.title}
                          </Link>
                          <button
                            type="button"
                            className="mt-0.5 inline-flex items-center gap-1 font-mono text-left text-xs text-muted-foreground hover:text-foreground transition-colors"
                            title="点击复制商品ID"
                            onClick={() => {
                              if (navigator.clipboard?.writeText) {
                                navigator.clipboard.writeText(product.id).then(() => toast.success("商品ID已复制"))
                              }
                            }}
                          >
                            ID: {product.id.slice(0, 8)}…
                          </button>
                          {isLowStock(product) && (
                            <span className="text-xs text-amber-500 flex items-center gap-1">
                              <AlertCircle className="h-3 w-3" />
                              {t("admin.lowStock")}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                        {getCategoryName(product.category_id)}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-medium text-foreground">{getCurrencySymbol(product.currency)}{product.base_price}</td>
                    <td className="px-4 py-3">
                      <span className={cn("font-medium", product.stock_available === 0 ? "text-red-500" : product.stock_available <= (product.low_stock_threshold ?? 10) ? "text-amber-500" : "text-foreground")}>
                        {product.stock_available}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-foreground">{product.sales_count ?? 0}</td>
                    <td className="px-4 py-3">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", product.is_enabled !== false ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground")}>
                        {product.is_enabled !== false ? t("admin.active") : t("admin.inactive")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <button type="button" title={product.homepage_visible !== false ? "首页显示：开（点击关闭，商品链接仍可访问）" : "首页显示：关（点击开启）"} onClick={() => handleToggleHomepage(product)}>
                        <span className={cn("relative inline-flex h-5 w-9 items-center rounded-full transition-colors", product.homepage_visible !== false ? "bg-primary" : "bg-muted")}>
                          <span className={cn("inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform", product.homepage_visible !== false ? "translate-x-4" : "translate-x-0.5")} />
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button type="button" className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" title="复制商品链接" onClick={() => handleCopyLink(product)}>
                          <Link2 className="h-4 w-4" />
                        </button>
                        <a
                          href={product.short_code ? `/s/${product.short_code}` : `/product/${product.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="max-w-[170px] truncate font-mono text-xs text-primary hover:underline"
                          title={product.short_code ? `/s/${product.short_code}` : `/product/${product.id}`}
                        >
                          {product.short_code ? `/s/${product.short_code}` : `/product/${product.id}`}
                        </a>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {product.created_at ? new Date(product.created_at).toLocaleString() : "-"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" title="查看详情" onClick={() => handleViewDetail(product)}>
                          <Eye className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" title="编辑" onClick={() => handleEdit(product)}>
                          <Edit className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" title="导入卡密" onClick={() => { setShowImportModal(product); setImportSpecId("") }}>
                          <KeyRound className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" title={product.is_enabled !== false ? "下架" : "上架"} onClick={() => handleToggleStatus(product)}>
                          {product.is_enabled !== false ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors" title="删除" onClick={() => setShowDeleteConfirm(product.id)}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-sm text-muted-foreground">{t("admin.noProductData")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {total > pageSize && (
            <div className="flex items-center justify-between border-t border-border px-4 py-3">
              <span className="text-sm text-muted-foreground">共 {total} 件商品</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50">{t("admin.prevPage")}</button>
                <span className="text-sm text-muted-foreground">{page} / {Math.ceil(total / pageSize)}</span>
                <button type="button" disabled={page >= Math.ceil(total / pageSize)} onClick={() => setPage(p => p + 1)} className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground disabled:opacity-50">{t("admin.nextPage")}</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add/Edit Product Modal */}
      <Modal open={showModal} onClose={handleCloseModal} className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="border-b border-border px-6 py-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">
                {editingProduct ? t("admin.editProduct") : t("admin.addProduct")}
              </h2>
              <button type="button" onClick={handleCloseModal} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-5 p-6">
              {/* 商品名称 */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">{t("admin.productNameReq")}</label>
                <input ref={titleRef} type="text" className={cn("h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2", formErrors.title ? "border-destructive ring-destructive/20" : "border-input focus:ring-ring")} placeholder="请输入商品名称" value={formData.title} onChange={(e) => { setFormData({ ...formData, title: e.target.value }); setFormErrors(prev => ({ ...prev, title: false })) }} />
              </div>
              {/* 商品简介 */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">{t("admin.productBrief")}</label>
                <textarea className="min-h-[100px] resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="简短描述商品特点，支持换行排版" value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} />
              </div>
              {/* 分类 + 货币类型 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.categoryReq")}</label>
                  <select ref={categoryRef} className={cn("h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2", formErrors.category_id ? "border-destructive ring-destructive/20" : "border-input focus:ring-ring")} value={formData.category_id} onChange={(e) => { setFormData({ ...formData, category_id: e.target.value }); setFormErrors(prev => ({ ...prev, category_id: false })) }}>
                    <option value="">请选择分类</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">货币类型</label>
                  <select
                    className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                    value={formData.currency}
                    onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                  >
                    {currencies.map(c => (
                      <option key={c.code} value={c.code}>{c.code} - {c.name}</option>
                    ))}
                    {currencies.length === 0 && <option value="CNY">CNY - 人民币</option>}
                  </select>
                </div>
              </div>
              {/* 基础售价 + 封面图片 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.basePriceReq")}</label>
                  <input ref={basePriceRef} type="number" step="0.01" className={cn("h-10 rounded-lg border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2", formErrors.base_price ? "border-destructive ring-destructive/20" : "border-input focus:ring-ring")} placeholder="0.00" value={formData.base_price} onChange={(e) => { setFormData({ ...formData, base_price: e.target.value }); setFormErrors(prev => ({ ...prev, base_price: false })) }} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.coverUrl")}</label>
                  <div className="flex gap-2">
                    <input type="text" className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="https://..." value={formData.cover_url} onChange={(e) => setFormData({ ...formData, cover_url: e.target.value })} />
                    <label className={cn("flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground hover:bg-accent transition-colors", uploading && "pointer-events-none opacity-50")}>
                      {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      上传
                      <input
                        type="file"
                        accept={ALLOWED_IMAGE_ACCEPT}
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0]
                          if (!file) return
                          const err = validateImageFile(file)
                          if (err) { toast.error(err); e.target.value = ""; return }
                          setUploading(true)
                          try {
                            const result = await adminProductApi.uploadImage(file)
                            setFormData(prev => ({ ...prev, cover_url: result.url }))
                            toast.success("上传成功")
                          } catch (err: unknown) {
                            toast.error(err instanceof Error ? err.message : "上传失败")
                          } finally {
                            setUploading(false)
                            e.target.value = ""
                          }
                        }}
                      />
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">建议 1:1 正方形图片，支持 JPG/PNG/GIF/WebP，用于商品卡和详情页展示</p>
                </div>
              </div>
              {/* 商品主图（最多 5 张，详情页缩略图切换） */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">
                    商品主图 <span className="text-xs font-normal text-muted-foreground">（最多 5 张，封面图固定作为第一张）</span>
                  </label>
                  <label className={cn("flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors", (galleryUploading || formData.gallery_images.length >= 5) && "pointer-events-none opacity-50")}>
                    {galleryUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                    上传主图
                    <input
                      type="file"
                      multiple
                      accept={ALLOWED_IMAGE_ACCEPT}
                      className="hidden"
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || [])
                        e.target.value = ""
                        if (files.length === 0) return
                        const remaining = 5 - formData.gallery_images.length
                        if (remaining <= 0) { toast.error("主图最多 5 张"); return }
                        if (files.length > remaining) toast.error(`主图最多 5 张，已忽略多余的 ${files.length - remaining} 张`)
                        const urls: string[] = []
                        setGalleryUploading(true)
                        try {
                          for (const file of files.slice(0, remaining)) {
                            const err = validateImageFile(file)
                            if (err) { toast.error(`${file.name}：${err}`); continue }
                            const result = await adminProductApi.uploadImage(file)
                            urls.push(result.url)
                          }
                          if (urls.length > 0) {
                            setFormData(prev => ({ ...prev, gallery_images: [...prev.gallery_images, ...urls].slice(0, 5) }))
                          }
                        } catch (err: unknown) {
                          toast.error(err instanceof Error ? err.message : "上传失败")
                        } finally {
                          setGalleryUploading(false)
                        }
                      }}
                    />
                  </label>
                </div>
                {formData.gallery_images.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {formData.gallery_images.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-border">
                        <img src={url} alt={`主图 ${idx + 1}`} className="h-full w-full object-cover" />
                        <button
                          type="button"
                          className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity hover:bg-destructive group-hover:opacity-100"
                          onClick={() => setFormData(prev => ({ ...prev, gallery_images: prev.gallery_images.filter((_, i) => i !== idx) }))}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">详情页封面图下方会显示缩略图，点击可切换大图</p>
                )}
              </div>
              {/* 商品视频 */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">商品视频 <span className="text-xs font-normal text-muted-foreground">（可选，在详情页首图位置展示，点击播放）</span></label>
                <div className="flex gap-2">
                  <input type="text" className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="https://... 或上传视频文件" value={formData.video_url} onChange={(e) => setFormData({ ...formData, video_url: e.target.value })} />
                  <label className={cn("flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground hover:bg-accent transition-colors", uploading && "pointer-events-none opacity-50")}>
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    上传视频
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,video/x-msvideo,video/x-matroska,.mp4,.webm,.mov,.avi,.mkv"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        if (file.size > 100 * 1024 * 1024) { toast.error("视频不能超过 100MB"); e.target.value = ""; return }
                        setUploading(true)
                        try {
                          const result = await adminProductApi.uploadVideo(file)
                          setFormData(prev => ({ ...prev, video_url: result.url }))
                          toast.success("视频上传成功")
                        } catch (err: unknown) {
                          toast.error(err instanceof Error ? err.message : "视频上传失败")
                        } finally {
                          setUploading(false)
                          e.target.value = ""
                        }
                      }}
                    />
                  </label>
                  {formData.video_url && (
                    <button type="button" onClick={() => setFormData(prev => ({ ...prev, video_url: "" }))} className="flex h-10 shrink-0 items-center rounded-lg border border-input bg-background px-3 text-sm text-destructive hover:bg-destructive/5">
                      移除
                    </button>
                  )}
                </div>
                {formData.video_url && (
                  <video src={formData.video_url} className="mt-2 max-h-40 rounded-lg border border-border" controls preload="metadata" />
                )}
                <p className="text-xs text-muted-foreground">支持 MP4/WebM/MOV/AVI，最大 100MB。详情页会在首图位置展示视频，用户可点击播放</p>
              </div>
              {/* 排序权重 + 低库存预警 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">排序权重</label>
                  <input type="number" className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="0" value={formData.sort_order} onChange={(e) => setFormData({ ...formData, sort_order: e.target.value })} />
                  <p className="text-xs text-muted-foreground">数字越小越靠前，默认为 0</p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.lowStockAlert")}</label>
                  <input type="number" className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="10" value={formData.low_stock_threshold} onChange={(e) => setFormData({ ...formData, low_stock_threshold: e.target.value })} />
                </div>
              </div>
              {/* 上架状态 + 首页显示 + 初始销量 */}
              <div className="grid grid-cols-3 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.listingStatus")}</label>
                  <div className="flex h-10 items-center gap-2">
                    <button type="button" className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", formData.is_enabled ? "bg-primary" : "bg-muted")} onClick={() => setFormData({ ...formData, is_enabled: !formData.is_enabled })}>
                      <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", formData.is_enabled && "translate-x-5")} />
                    </button>
                    <span className="text-sm text-muted-foreground">{formData.is_enabled ? "已上架" : "已下架"}</span>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">首页显示</label>
                  <div className="flex h-10 items-center gap-2">
                    <button type="button" className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", formData.homepage_visible ? "bg-primary" : "bg-muted")} onClick={() => setFormData({ ...formData, homepage_visible: !formData.homepage_visible })}>
                      <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", formData.homepage_visible && "translate-x-5")} />
                    </button>
                    <span className="text-sm text-muted-foreground">{formData.homepage_visible ? "显示" : "隐藏"}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">隐藏后不出现在商城列表，商品链接仍可访问</p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">初始销量</label>
                  <input type="number" className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" placeholder="0" value={formData.initial_sales} onChange={(e) => setFormData({ ...formData, initial_sales: e.target.value })} />
                  <p className="text-xs text-muted-foreground">前台显示销量 = 真实销量 + 初始销量</p>
                </div>
              </div>
              {/* 发货方式 */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">发货方式</label>
                <div className="flex gap-3">
                  <button
                    type="button"
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                      formData.delivery_type === "AUTO"
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-input text-foreground hover:border-primary/30"
                    )}
                    onClick={() => setFormData({ ...formData, delivery_type: "AUTO" })}
                  >
                    自动发货
                  </button>
                  <button
                    type="button"
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                      formData.delivery_type === "MANUAL"
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-input text-foreground hover:border-primary/30"
                    )}
                    onClick={() => setFormData({ ...formData, delivery_type: "MANUAL" })}
                  >
                    手动发货
                  </button>
                </div>
              </div>
              {/* 商品规格 */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">商品规格</label>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">启用多规格</span>
                    <button type="button" className={cn("relative h-6 w-11 rounded-full transition-colors", specsEnabled ? "bg-primary" : "bg-muted")} onClick={() => {
                      if (specsEnabled) { setSpecsEnabled(false) } else { setSpecsEnabled(true); if (formSpecs.length === 0) setFormSpecs([{ name: "", price: "" }]) }
                    }}>
                      <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform", specsEnabled && "translate-x-5")} />
                    </button>
                  </div>
                </div>
                {/* 多规格启用时：可编辑 */}
                {specsEnabled && (
                  <div className="rounded-lg border border-border bg-muted/20 p-3 flex flex-col gap-2">
                    {formSpecs.map((spec, idx) => (
                      <div key={spec.id || idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          className="h-9 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                          placeholder="规格名称（如：1个月、6个月）"
                          value={spec.name}
                          onChange={(e) => {
                            const next = [...formSpecs]
                            next[idx] = { ...next[idx], name: e.target.value }
                            setFormSpecs(next)
                          }}
                        />
                        <input
                          type="number"
                          step="0.01"
                          className="h-9 w-32 rounded-lg border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                          placeholder="价格"
                          value={spec.price}
                          onChange={(e) => {
                            const next = [...formSpecs]
                            next[idx] = { ...next[idx], price: e.target.value }
                            setFormSpecs(next)
                          }}
                        />
                        <button
                          type="button"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                          onClick={() => {
                            const s = formSpecs[idx]
                            if (s.id && s.card_key_count && s.card_key_count > 0) {
                              setSpecDeleteConfirm({ idx, name: s.name, count: s.card_key_count })
                            } else {
                              setFormSpecs(prev => prev.filter((_, i) => i !== idx))
                            }
                          }}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="flex h-9 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-border text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors"
                      onClick={() => setFormSpecs(prev => [...prev, { name: "", price: "" }])}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加规格
                    </button>
                  </div>
                )}
                {/* 多规格停用但有已保存的规格时：只读置灰展示，提示规格和卡密已保留 */}
                {!specsEnabled && formSpecs.length > 0 && formSpecs.some(s => s.id) && (
                  <div className="rounded-lg border border-border bg-muted/30 p-3 flex flex-col gap-2 opacity-60">
                    <p className="text-xs text-muted-foreground">以下规格及其卡密已保留，重新启用多规格后可继续使用</p>
                    {formSpecs.filter(s => s.id).map((spec) => (
                      <div key={spec.id} className="flex items-center gap-2">
                        <span className="h-9 flex-1 rounded-lg border border-input bg-muted px-3 text-sm text-muted-foreground leading-9">{spec.name}</span>
                        <span className="h-9 w-32 rounded-lg border border-input bg-muted px-3 text-sm text-muted-foreground leading-9">{spec.price}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {/* 商品详情图（多图上传） */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">{t("admin.detailImages")}</label>
                  <label className={cn("flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors", detailImagesUploading && "pointer-events-none opacity-50")}>
                    {detailImagesUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                    上传详情图
                    <input
                      type="file"
                      accept={ALLOWED_IMAGE_ACCEPT}
                      className="hidden"
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || [])
                        if (files.length === 0) return
                        for (const file of files) {
                          const err = validateImageFile(file)
                          if (err) { toast.error(`${file.name}：${err}`); continue }
                          setDetailImagesUploading(true)
                          try {
                            const result = await adminProductApi.uploadImage(file)
                            setFormData(prev => ({ ...prev, detail_images: [...prev.detail_images, result.url] }))
                          } catch (err2: unknown) {
                            toast.error(`${file.name}：${err2 instanceof Error ? err2.message : "上传失败"}`)
                          } finally {
                            setDetailImagesUploading(false)
                          }
                        }
                        e.target.value = ""
                      }}
                    />
                  </label>
                </div>
                {formData.detail_images.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {formData.detail_images.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="group relative overflow-hidden rounded-lg border border-border">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={`详情图 ${idx + 1}`} className="aspect-square w-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, detail_images: prev.detail_images.filter((_, i) => i !== idx) }))}
                          className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity hover:bg-black/80 group-hover:opacity-100"
                          title="移除"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">{t("admin.detailImagesHint")}</p>
              </div>
              {/* 详细说明（放在最底部） */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">{t("admin.detailMd")}</label>
                  <label className={cn("flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors", detailUploading && "pointer-events-none opacity-50")}>
                    {detailUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />}
                    插入图片
                    <input
                      type="file"
                      accept={ALLOWED_IMAGE_ACCEPT}
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const err = validateImageFile(file)
                        if (err) { toast.error(err); e.target.value = ""; return }
                        setDetailUploading(true)
                        try {
                          const result = await adminProductApi.uploadImage(file)
                          const textarea = detailTextareaRef.current
                          const mdImage = `![${file.name}](${result.url})`
                          if (textarea) {
                            const start = textarea.selectionStart
                            const end = textarea.selectionEnd
                            const text = formData.detail_md
                            const before = text.substring(0, start)
                            const after = text.substring(end)
                            const newText = before + (before.length > 0 && !before.endsWith("\n") ? "\n" : "") + mdImage + "\n" + after
                            setFormData(prev => ({ ...prev, detail_md: newText }))
                            requestAnimationFrame(() => {
                              const newPos = before.length + (before.length > 0 && !before.endsWith("\n") ? 1 : 0) + mdImage.length + 1
                              textarea.selectionStart = textarea.selectionEnd = newPos
                              textarea.focus()
                            })
                          } else {
                            setFormData(prev => ({ ...prev, detail_md: prev.detail_md + (prev.detail_md ? "\n" : "") + mdImage + "\n" }))
                          }
                          toast.success("图片已插入")
                        } catch (err: unknown) {
                          toast.error(err instanceof Error ? err.message : "上传失败")
                        } finally {
                          setDetailUploading(false)
                          e.target.value = ""
                        }
                      }}
                    />
                  </label>
                </div>
                <textarea
                  ref={detailTextareaRef}
                  className="min-h-32 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                  placeholder={"支持 Markdown 格式编辑\n# 标题  ## 二级标题  ### 三级标题\n**粗体**  *斜体*  空一行为段落换行\n![图片描述](图片URL) — 可点击上方「插入图片」自动生成"}
                  value={formData.detail_md}
                  onChange={(e) => setFormData({ ...formData, detail_md: e.target.value })}
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 border-t border-border px-6 py-4">
              <button type="button" className="rounded-lg border border-input bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:bg-accent transition-colors" onClick={handleCloseModal}>{t("admin.cancel")}</button>
              <button type="button" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50" onClick={handleSave} disabled={saving}>{saving ? t("admin.saving") : t("admin.save")}</button>
            </div>
      </Modal>

      {/* Delete Confirmation */}
      <Modal open={showDeleteConfirm !== null} onClose={() => setShowDeleteConfirm(null)} className="max-w-md">
            <div className="flex flex-col gap-4 p-6">
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-destructive/10 p-2"><AlertCircle className="h-5 w-5 text-destructive" /></div>
                <div className="flex-1">
                  <h3 className="text-base font-semibold text-foreground">{t("admin.deleteConfirm")}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{t("admin.deleteProductMsg")}</p>
                </div>
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" className="rounded-lg border border-input bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:bg-accent transition-colors" onClick={() => setShowDeleteConfirm(null)}>{t("admin.cancel")}</button>
                <button type="button" className="rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 transition-colors" onClick={() => showDeleteConfirm && handleDelete(showDeleteConfirm)}>{t("admin.delete")}</button>
              </div>
            </div>
      </Modal>

      {/* Spec Delete Confirmation */}
      <Modal open={specDeleteConfirm !== null} onClose={() => setSpecDeleteConfirm(null)} className="max-w-md">
            <div className="flex flex-col gap-4 p-6">
              <div className="flex items-start gap-3">
                <div className="rounded-full bg-destructive/10 p-2"><AlertCircle className="h-5 w-5 text-destructive" /></div>
                <div className="flex-1">
                  <h3 className="text-base font-semibold text-foreground">确认删除规格</h3>
                  {specDeleteConfirm && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      规格「{specDeleteConfirm.name}」下有 <span className="font-medium text-foreground">{specDeleteConfirm.count}</span> 个有效卡密，删除后可用卡密将自动作废，已售卡密保留在订单记录中。确认删除？
                    </p>
                  )}
                </div>
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" className="rounded-lg border border-input bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:bg-accent transition-colors" onClick={() => setSpecDeleteConfirm(null)}>取消</button>
                <button type="button" className="rounded-lg bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 transition-colors" onClick={() => {
                  if (specDeleteConfirm) {
                    setFormSpecs(prev => prev.filter((_, i) => i !== specDeleteConfirm.idx))
                    setSpecDeleteConfirm(null)
                  }
                }}>确认删除</button>
              </div>
            </div>
      </Modal>

      {/* Import Card Keys Modal */}
      <Modal open={showImportModal !== null} onClose={() => setShowImportModal(null)} className="max-w-2xl">
            <div className="border-b border-border px-6 py-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-foreground">{t("admin.importKeys")} — {showImportModal?.title}</h2>
              <button type="button" onClick={() => setShowImportModal(null)} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-col gap-5 p-6">
              {showImportModal && showImportModal.specs.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-medium text-foreground">{t("admin.selectSpec")}</label>
                  <select className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring" value={importSpecId} onChange={(e) => setImportSpecId(e.target.value)}>
                    <option value="">默认规格</option>
                    {showImportModal.specs.map((spec) => (
                      <option key={spec.id} value={spec.id}>{spec.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-foreground">{t("admin.importContent")}</label>
                <textarea className="min-h-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground font-mono break-all focus:outline-none focus:ring-2 focus:ring-ring" placeholder={"请输入卡密，每行一个\n例如：\nXXXX-YYYY-ZZZZ-AAAA\nBBBB-CCCC-DDDD-EEEE"} value={importContent} onChange={(e) => setImportContent(e.target.value)} />
              </div>
              <p className="text-xs text-muted-foreground">提示：支持批量导入，每行一个卡密。导入后会自动增加对应的库存数量。</p>
            </div>
            <div className="flex justify-end gap-3 border-t border-border px-6 py-4">
              <button type="button" className="rounded-lg border border-input bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:bg-accent transition-colors" onClick={() => setShowImportModal(null)}>{t("admin.cancel")}</button>
              <button type="button" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50" onClick={handleImport} disabled={importing}>{importing ? t("admin.saving") : t("admin.import")}</button>
            </div>
      </Modal>

      {/* Product Detail Modal */}
      <Modal open={showDetailModal} onClose={() => setShowDetailModal(false)} className="max-w-6xl max-h-[92vh]">
        <div className="flex max-h-[92vh] flex-col">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="flex min-w-0 items-center gap-4">
              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-border bg-muted">
                {detailProduct?.cover_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbUrl(detailProduct.cover_url)} onError={(e) => fallbackToOriginal(e, detailProduct.cover_url)} alt={detailProduct.title} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-muted-foreground"><ImageIcon className="h-5 w-5" /></div>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-semibold text-foreground">{detailProduct?.title || "-"}</h2>
                  {detailProduct && (
                    <>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", detailProduct.is_enabled !== false ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground")}>
                        {detailProduct.is_enabled !== false ? "已上架" : "已下架"}
                      </span>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", detailProduct.homepage_visible !== false ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                        首页显示：{detailProduct.homepage_visible !== false ? "开" : "关"}
                      </span>
                    </>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <button
                    type="button"
                    className="font-mono hover:text-foreground transition-colors"
                    title="点击复制商品ID"
                    onClick={() => {
                      if (detailProduct && navigator.clipboard?.writeText) {
                        navigator.clipboard.writeText(detailProduct.id).then(() => toast.success("商品ID已复制"))
                      }
                    }}
                  >
                    ID: {detailProduct?.id}
                  </button>
                  {detailProduct && (
                    <a
                      href={detailProduct.short_code ? `/s/${detailProduct.short_code}` : `/product/${detailProduct.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {detailProduct.short_code ? `/s/${detailProduct.short_code}` : `/product/${detailProduct.id}`}
                    </a>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowDetailModal(false)}
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {!detailProduct ? (
              <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                加载中...
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {detailLoading && (
                  <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在加载最新库存与卡密记录...
                  </div>
                )}

                {/* 数据概览 */}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  {[
                    { label: "销量", value: detailProduct.sales_count ?? 0, icon: <ShoppingCart className="h-3.5 w-3.5" />, tone: "text-sky-600" },
                    { label: "可用库存", value: detailProduct.stock_available, icon: <Package className="h-3.5 w-3.5" />, tone: detailProduct.stock_available === 0 ? "text-red-500" : "text-emerald-600" },
                    { label: "点击（访问）", value: detailProduct.click_count ?? 0, icon: <MousePointerClick className="h-3.5 w-3.5" />, tone: "text-foreground" },
                    { label: "推广点击", value: detailProduct.promotion_click_count ?? 0, icon: <Megaphone className="h-3.5 w-3.5" />, tone: "text-amber-600" },
                    { label: "卡密总数", value: detailStock.reduce((sum, s) => sum + s.total, 0), icon: <KeyRound className="h-3.5 w-3.5" />, tone: "text-foreground" },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-border bg-card p-3">
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{item.icon}{item.label}</div>
                      <div className={cn("mt-1 text-xl font-semibold", item.tone)}>{item.value}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
                  {/* 左列 */}
                  <div className="flex flex-col gap-5 xl:col-span-2">
                    <DetailSection title="主图与相册" icon={<ImageIcon className="h-4 w-4" />}>
                      {(() => {
                        const covers = Array.from(new Set([detailProduct.cover_url, ...(detailProduct.gallery_images || [])].filter(Boolean))) as string[]
                        if (covers.length === 0) return <p className="text-sm text-muted-foreground">暂无主图</p>
                        return (
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                            {covers.map((url) => (
                              <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-muted">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={thumbUrl(url)} onError={(e) => fallbackToOriginal(e, url)} alt="商品图" className="h-full w-full object-cover transition-transform group-hover:scale-105" loading="lazy" />
                              </a>
                            ))}
                          </div>
                        )
                      })()}
                    </DetailSection>

                    <DetailSection title="产品信息" icon={<Package className="h-4 w-4" />}>
                      <div className="flex flex-col gap-4">
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">产品描述</p>
                          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{detailProduct.description || "暂无产品描述"}</p>
                        </div>
                        {(detailProduct.detail_images?.length ?? 0) > 0 && (
                          <div>
                            <p className="mb-2 text-xs font-medium text-muted-foreground">详情图（{detailProduct.detail_images!.length}）</p>
                            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                              {detailProduct.detail_images!.map((url) => (
                                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="aspect-square overflow-hidden rounded-lg border border-border bg-muted">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={thumbUrl(url)} onError={(e) => fallbackToOriginal(e, url)} alt="详情图" className="h-full w-full object-cover" loading="lazy" />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                        {detailProduct.detail_md && (
                          <div>
                            <p className="mb-1 text-xs font-medium text-muted-foreground">详细说明</p>
                            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 font-mono text-xs text-foreground">{detailProduct.detail_md}</pre>
                          </div>
                        )}
                      </div>
                    </DetailSection>

                    <DetailSection title="规格与库存" icon={<Layers className="h-4 w-4" />}>
                      {detailStock.length === 0 ? (
                        <p className="text-sm text-muted-foreground">暂无卡密库存数据</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[420px] text-sm">
                            <thead>
                              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                                <th className="py-2 pr-3 font-medium">规格</th>
                                <th className="py-2 pr-3 font-medium">单价</th>
                                <th className="py-2 pr-3 text-right font-medium">卡密总数</th>
                                <th className="py-2 pr-3 text-right font-medium">已售</th>
                                <th className="py-2 pr-3 text-right font-medium">可用</th>
                                <th className="py-2 pr-3 text-right font-medium">锁定</th>
                                <th className="py-2 text-right font-medium">作废</th>
                              </tr>
                            </thead>
                            <tbody>
                              {detailStock.map((row) => {
                                const spec = detailProduct.specs?.find((s) => s.id === row.spec_id)
                                return (
                                  <tr key={`${row.spec_id || "default"}`} className="border-b border-border/50 last:border-0">
                                    <td className="py-2 pr-3 font-medium text-foreground">{row.spec_name || "默认库存池"}</td>
                                    <td className="py-2 pr-3 text-foreground">{getCurrencySymbol(detailProduct.currency)}{spec?.price ?? detailProduct.base_price}</td>
                                    <td className="py-2 pr-3 text-right text-foreground">{row.total}</td>
                                    <td className="py-2 pr-3 text-right text-foreground">{row.sold}</td>
                                    <td className={cn("py-2 pr-3 text-right font-medium", row.available === 0 ? "text-red-500" : "text-emerald-600")}>{row.available}</td>
                                    <td className="py-2 pr-3 text-right text-foreground">{row.locked}</td>
                                    <td className="py-2 text-right text-muted-foreground">{row.invalid}</td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </DetailSection>

                    <DetailSection title="卡密变动记录" icon={<History className="h-4 w-4" />}>
                      {detailBatches.length === 0 ? (
                        <p className="text-sm text-muted-foreground">暂无卡密导入/变动记录</p>
                      ) : (
                        <div className="max-h-60 overflow-auto rounded-lg border border-border/60">
                          <table className="w-full text-sm">
                            <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                              <tr className="text-left text-xs text-muted-foreground">
                                <th className="px-3 py-2 font-medium">时间</th>
                                <th className="px-3 py-2 font-medium">规格</th>
                                <th className="px-3 py-2 text-right font-medium">导入</th>
                                <th className="px-3 py-2 text-right font-medium">成功</th>
                                <th className="px-3 py-2 text-right font-medium">失败</th>
                              </tr>
                            </thead>
                            <tbody>
                              {detailBatches.map((batch) => (
                                <tr key={batch.id} className="border-t border-border/50">
                                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{batch.created_at ? new Date(batch.created_at).toLocaleString() : "-"}</td>
                                  <td className="px-3 py-2 text-foreground">{batch.spec_id ? (detailProduct.specs?.find((s) => s.id === batch.spec_id)?.name || "已删除规格") : "默认库存池"}</td>
                                  <td className="px-3 py-2 text-right text-foreground">{batch.total_count}</td>
                                  <td className="px-3 py-2 text-right text-emerald-600">{batch.success_count}</td>
                                  <td className={cn("px-3 py-2 text-right", batch.fail_count > 0 ? "text-red-500" : "text-muted-foreground")}>{batch.fail_count}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </DetailSection>
                  </div>

                  {/* 右列 */}
                  <div className="flex flex-col gap-5">
                    <DetailSection title="基本信息" icon={<Tag className="h-4 w-4" />}>
                      <div className="flex flex-col">
                        <InfoRow label="分类">{getCategoryName(detailProduct.category_id)}</InfoRow>
                        <InfoRow label="基础价格">{getCurrencySymbol(detailProduct.currency)}{detailProduct.base_price}</InfoRow>
                        <InfoRow label="币种">{detailProduct.currency || "CNY"}</InfoRow>
                        <InfoRow label="商品模式">{detailProduct.spec_enabled || detailProduct.has_specs ? "多规格" : "单规格"}</InfoRow>
                        <InfoRow label="配送方式">{detailProduct.delivery_type === "AUTO" || !detailProduct.delivery_type ? "自动发货" : detailProduct.delivery_type}</InfoRow>
                        <InfoRow label="上架状态">{detailProduct.is_enabled !== false ? "已上架" : "已下架"}</InfoRow>
                        <InfoRow label="首页显示">{detailProduct.homepage_visible !== false ? "开启" : "关闭"}</InfoRow>
                        <InfoRow label="低库存阈值">{detailProduct.low_stock_threshold ?? 10}</InfoRow>
                        <InfoRow label="排序">{detailProduct.sort_order ?? 0}</InfoRow>
                        <InfoRow label="创建时间">
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />{detailProduct.created_at ? new Date(detailProduct.created_at).toLocaleString() : "-"}</span>
                        </InfoRow>
                        <InfoRow label="更新时间">
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />{detailProduct.updated_at ? new Date(detailProduct.updated_at).toLocaleString() : "-"}</span>
                        </InfoRow>
                      </div>
                    </DetailSection>

                    <DetailSection title="推广设置" icon={<Megaphone className="h-4 w-4" />}>
                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">批发价</span>
                          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", detailProduct.wholesale_enabled ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground")}>
                            {detailProduct.wholesale_enabled ? "已开启" : "未开启"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">推广点击</span>
                          <span className="font-semibold text-amber-600">{detailProduct.promotion_click_count ?? 0} 次</span>
                        </div>
                        {(detailProduct.wholesale_rules?.length ?? 0) > 0 && (
                          <div className="overflow-hidden rounded-lg border border-border/60">
                            <table className="w-full text-sm">
                              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                                <tr>
                                  <th className="px-3 py-1.5 font-medium">起批量</th>
                                  <th className="px-3 py-1.5 text-right font-medium">单价</th>
                                </tr>
                              </thead>
                              <tbody>
                                {detailProduct.wholesale_rules.map((rule, idx) => (
                                  <tr key={idx} className="border-t border-border/50">
                                    <td className="px-3 py-1.5 text-foreground">≥ {rule.min_quantity}</td>
                                    <td className="px-3 py-1.5 text-right text-foreground">{getCurrencySymbol(detailProduct.currency)}{rule.unit_price}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </DetailSection>

                    <DetailSection title="卡密状态概览" icon={<KeyRound className="h-4 w-4" />}>
                      {(() => {
                        const total = detailStock.reduce((s, i) => s + i.total, 0)
                        const sold = detailStock.reduce((s, i) => s + i.sold, 0)
                        const available = detailStock.reduce((s, i) => s + i.available, 0)
                        const locked = detailStock.reduce((s, i) => s + i.locked, 0)
                        const invalid = detailStock.reduce((s, i) => s + i.invalid, 0)
                        return (
                          <div className="grid grid-cols-2 gap-2 text-sm">
                            {[
                              { label: "总量", value: total, tone: "text-foreground" },
                              { label: "已售", value: sold, tone: "text-sky-600" },
                              { label: "可用", value: available, tone: "text-emerald-600" },
                              { label: "锁定", value: locked, tone: "text-amber-600" },
                              { label: "作废", value: invalid, tone: "text-muted-foreground" },
                            ].map((item) => (
                              <div key={item.label} className="rounded-lg bg-muted/40 px-3 py-2">
                                <div className="text-xs text-muted-foreground">{item.label}</div>
                                <div className={cn("text-lg font-semibold", item.tone)}>{item.value}</div>
                              </div>
                            ))}
                          </div>
                        )
                      })()}
                    </DetailSection>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-border px-6 py-3">
            <button
              type="button"
              className="rounded-lg border border-input bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:bg-accent transition-colors"
              onClick={() => setShowDetailModal(false)}
            >
              关闭
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
