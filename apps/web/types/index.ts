// ============================================================
// API Response Types
// ============================================================

export interface ApiResponse<T = unknown> {
  code: number
  message: string
  data: T
  params?: Record<string, string | number>
}

export interface Pagination {
  page: number
  page_size: number
  total: number
}

export interface PaginatedData<T> {
  list: T[]
  pagination: Pagination
}

// ============================================================
// Auth
// ============================================================

export interface LoginRequest {
  account: string
  password: string
}

export interface RegisterRequest {
  username: string
  password: string
  email: string
  captcha_id: string
  captcha: string
}

export interface CaptchaResult {
  captcha_id: string
  captcha_image: string
}

export interface AuthResult {
  token: string
  user: UserProfile
  /** 默认密码登录后需强制修改密码 */
  must_change_password?: boolean
  has_email?: boolean
  has_phone?: boolean
}

/** 登录页默认密码提示 */
export interface LoginHintResult {
  default_password: string
}

/** 发送邮箱验证码结果（返回有效期与重发间隔，供前端倒计时） */
export interface SendCodeResult {
  expire_minutes: number
  resend_after_seconds: number
}

export interface UserProfile {
  id: string
  username: string
  email: string
  role: 'USER' | 'STAFF' | 'ADMIN'
  points: number
  created_at: string
  /** 手机号（脱敏展示，如 138****8000） */
  phone?: string
  has_phone?: boolean
  has_email?: boolean
  must_change_password?: boolean
  /** RBAC 后台权限码（登录后由后端返回，前端按此渲染菜单/按钮） */
  permissions?: string[]
}

/** 绑定手机号 / 邮箱结果 */
export interface BindResult {
  /** 是否执行了账号合并（目标标识已被其他账号占用） */
  merged: boolean
  /** 是否幂等命中（目标标识 == 当前账号已绑定值） */
  idempotent: boolean
}

// ============================================================
// Product & Category
// ============================================================

export interface Category {
  id: string
  name: string
  sort_order: number
}

export interface ProductSpec {
  id: string
  name: string
  price: number
  stock_available: number
  card_key_count?: number
  is_visible?: boolean
  sort_order?: number
}

export interface WholesaleRule {
  min_quantity: number
  unit_price: number
}

/** Product list item (returned by GET /products) */
export interface ProductCard {
  id: string
  title: string
  description?: string
  cover_url?: string
  video_url?: string
  base_price: number
  currency?: string
  category_id: string
  stock_available: number
  has_specs: boolean
  delivery_type?: string
  sales_count?: number
  initial_sales?: number
  is_enabled?: boolean
  /** 是否在商城首页/分类/搜索列表展示（关闭后仍可通过商品链接直接访问） */
  homepage_visible?: boolean
  /** 商品短链编码（/s/{shortCode}） */
  short_code?: string
  sort_order?: number
  created_at?: string
}

/** Full product detail (returned by GET /products/{id}) */
export interface ProductDetail extends ProductCard {
  detail_md?: string
  detail_images?: string[]
  /** 主图列表（详情页缩略图切换，封面图固定作为第一张） */
  gallery_images?: string[]
  specs: ProductSpec[]
  spec_enabled?: boolean
  wholesale_enabled: boolean
  wholesale_rules: WholesaleRule[]
  low_stock_threshold?: number
  category_name?: string
  updated_at?: string
  /** 商品详情页点击/浏览量（长链 + 短链访问次数） */
  click_count?: number
  /** 分销推广链接产生的点击数 */
  promotion_click_count?: number
}

// ============================================================
// Cart
// ============================================================

export interface CartItem {
  id: string
  product_id: string
  spec_id: string | null
  product_title: string
  spec_name: string | null
  cover_url?: string
  currency?: string
  unit_price: number
  quantity: number
  subtotal: number
  stock_available?: number
}

export interface Cart {
  items: CartItem[]
  total_amount: number
}

// ============================================================
// Order
// ============================================================

export type OrderStatus = 'PENDING' | 'PAID' | 'DELIVERED' | 'COMPLETED' | 'EXPIRED' | 'REFUNDED' | 'PARTIALLY_REFUNDED'

export type OrderType = 'DIRECT' | 'CART'

export interface OrderBrief {
  id: string
  total_amount: number
  actual_amount: number
  status: OrderStatus
  order_type: OrderType
  payment_method: string
  created_at: string
  // USDT 支付字段（仅 USDT 订单返回）
  usdt_tx_id?: string
  // TXID 审核状态（仅 USDT 订单且有审核记录时返回）
  txid_review_status?: string
  txid_review_reason?: string
}

export interface OrderItemDetail {
  id: string
  product_id: string
  product_title: string
  spec_name: string | null
  quantity: number
  unit_price: number
  subtotal: number
}

export interface OrderDetail extends OrderBrief {
  email: string
  /** 下单手机号（手机号下单才有） */
  phone?: string | null
  points_deducted: number
  points_discount: number
  expires_at: string
  paid_at: string | null
  delivered_at: string | null
  items: OrderItemDetail[]
}

export interface JsapiPayParams {
  appId: string
  timeStamp: string
  nonceStr: string
  package: string
  signType: string
  paySign: string
}

export interface PaymentCreateResult {
  order_id: string
  payment_url: string
  qrcode_url?: string
  pay_url?: string
  expires_at: string
  // 微信内 JSAPI 支付拉起参数（WeixinJSBridge.invoke('getBrandWCPayRequest') 所需）
  jsapi_params?: JsapiPayParams
  // 微信内 JSAPI 下单失败原因（已回退扫码兜底时返回，用于提示真实错误）
  jsapi_error?: string
  // USDT 新增（仅 USDT 渠道返回）
  wallet_address?: string
  crypto_amount?: string
  chain?: string
}

export interface TxidVerifyResult {
  result: "AUTO_APPROVED" | "AUTO_REJECTED" | "PENDING_REVIEW"
  reason: string
}

export interface CreateOrderResult {
  order: OrderDetail
  /** 0 元订单（优惠券全额抵扣）时为 null，无需支付 */
  payment: PaymentCreateResult | null
  /** 匿名手机号下单自动建号：true=本次新建账号，false=归属已有账号（仅下单响应返回，一次性字段） */
  auto_registered?: boolean
  /** 脱敏手机号（如 138****8000），仅下单响应返回 */
  login_phone?: string
  /** 首次建号时的初始密码，仅本次响应返回，不落库、不写日志 */
  initial_password?: string
}

export interface DeliverResultGroup {
  product_title: string
  spec_name: string | null
  card_keys: string[]
}

export interface DeliverResult {
  order_id: string
  status: OrderStatus
  groups: DeliverResultGroup[]
}

// ============================================================
// Currency
// ============================================================

export interface CurrencyItem {
  code: string
  name: string
  symbol: string
}

// ============================================================
// Payment
// ============================================================

export type ProviderType = 'epay' | 'native_alipay' | 'native_wxpay' | 'usdt'

export interface PaymentChannelConfig {
  // 易支付
  pid?: string
  key?: string
  api_url?: string
  notify_url?: string
  return_url?: string
  // 原生支付宝
  appid?: string
  private_key?: string
  alipay_public_key?: string
  gateway_url?: string
  // 原生微信
  mchid?: string
  api_v3_key?: string
  serial_no?: string
  private_key_path?: string
  /** 商家支付证书 apiclient_cert.pem 的服务器绝对路径（上传后自动写入） */
  wxpay_cert_path?: string
  // USDT
  wallet_address?: string
  rate_api_url?: string
  [key: string]: string | undefined
}

export interface PaymentChannelItem {
  id: string
  channel_code: string
  channel_name: string
  provider_type: ProviderType
  config_data?: PaymentChannelConfig | null
  is_enabled: boolean
  sort_order: number
  created_at: string
}

// ============================================================
// Admin Notifications
// ============================================================

/** 消息通知模板（预设，后台勾选启用与渠道） */
export interface NotificationTemplateItem {
  id: string
  code: string
  name: string
  category: string
  title: string
  content: string
  /** 勾选的发送渠道，逗号分隔：DINGTALK,WECOM,EMAIL,SMS */
  channels: string
  /** 勾选短信渠道时必填：阿里云短信模板 CODE */
  sms_template_code?: string
  enabled: boolean
  auto_trigger: boolean
  sort_order: number
}

/** 消息通知渠道配置（钉钉/企业微信机器人/通知邮箱） */
export interface NotificationChannelItem {
  id: string
  channel_type: string
  name: string
  enabled: boolean
  sort_order: number
  webhook_url?: string
  /** 钉钉加签密钥（安全设置选「加签」时必填） */
  secret?: string
  email_to?: string
  /** 短信渠道接收手机号 */
  phone_to?: string
}

/** 短信测试连通 / 测试发送结果 */
export interface SmsTestResult {
  passed: boolean
  message: string
}

/** 系统消息（后台铃铛列表项） */
export interface SystemMessageItem {
  id: string
  title: string
  content: string
  message_type: string
  read: boolean
  created_at: string
}

/** 通知测试发送结果（逐渠道 ✅/❌，与支付渠道测试连接一致） */
export interface NotificationTestResult {
  template_code: string
  template_name: string
  passed: boolean
  items: { name: string; status: boolean; message: string }[]
  message: string
}

/** 测试连接的单项检测结果（如 AppID、商户号、连接测试等） */
export interface PaymentTestItem {
  name: string
  status: boolean
  message: string
}

/** 测试连接的逐项清单，与 CRM 项目支付配置的测试连接输出一致 */
export interface PaymentTestResult {
  success: boolean
  message: string
  items?: PaymentTestItem[]
}

// ============================================================
// Site Config
// ============================================================

export interface SiteConfig {
  site_name: string
  site_slogan?: string
  site_description?: string
  logo_url?: string
  favicon_url?: string
  announcement_enabled: boolean
  announcement?: string
  popup_enabled: boolean
  popup_content?: string
  contact_email?: string
  contact_telegram?: string
  contact_telegram_group?: string
  contact_phone?: string
  contact_address?: string
  wechat_kefu_link?: string
  wechat_qrcode?: string
  wecom_group_link?: string
  wecom_group_qrcode?: string
  points_enabled: boolean
  points_rate: number
  maintenance_enabled: boolean
  maintenance_message?: string
  footer_text?: string
  github_url?: string
  copyright?: string
  icp_number?: string
  police_number?: string
  custom_css?: string
  // 手机号相关公开开关（后台「客户配置」）
  customer_phone_enabled?: boolean
  phone_login_enabled?: boolean
  phone_register_enabled?: boolean
  phone_purchase_enabled?: boolean
  phone_query_enabled?: boolean
  phone_code_login_enabled?: boolean
  phone_reset_by_sms_enabled?: boolean
  phone_force_change_password?: boolean
  sms_enabled?: boolean
}

export interface SiteConfigKV {
  config_key: string
  config_value: string
  config_group?: string
  readonly?: boolean
}

// ============================================================
// Create Order Requests
// ============================================================

export type ContactType = 'EMAIL' | 'PHONE'

export interface CreateOrderRequest {
  product_id: string
  spec_id: string | null
  quantity: number
  /** 邮箱 / 手机号至少填一个（手机号通道需后台开启） */
  email?: string
  phone?: string
  /** 主联系渠道，缺省 EMAIL */
  contact_type?: ContactType
  payment_method: string
  use_points?: boolean
  idempotency_key: string
  device?: string
  /** 优惠券核销码（选填） */
  coupon_code?: string
}

export interface CreateCartOrderRequest {
  /** 邮箱 / 手机号至少填一个（手机号通道需后台开启） */
  email?: string
  phone?: string
  /** 主联系渠道，缺省 EMAIL */
  contact_type?: ContactType
  payment_method: string
  use_points?: boolean
  idempotency_key: string
  device?: string
  /** 优惠券核销码（选填） */
  coupon_code?: string
}

// ============================================================
// Marketing & Coupon
// ============================================================

export type CouponType = 'AMOUNT' | 'PERCENT'

/** 优惠券适用范围：ALL 全部商品通用 / SPECIFIC 仅指定商品可用 */
export type CouponScope = 'ALL' | 'SPECIFIC'

/** 营销活动（后台管理） */
export interface MarketingCampaignItem {
  id: string
  title: string
  subject: string
  content: string
  audience_type: 'ALL_USERS' | 'USER_IDS' | 'EMAILS' | 'CUSTOM_EMAILS'
  target_json: string | null
  status: 'DRAFT' | 'SENT'
  sent_count: number
  coupon_type: CouponType | null
  coupon_value: number | null
  coupon_min_amount: number | null
  coupon_code: string | null
  coupon_quantity: number
  coupon_claimed: number
  coupon_valid_from: string | null
  coupon_valid_to: string | null
  coupon_scope: CouponScope | null
  coupon_product_ids: string | null
  created_at: string
  updated_at: string
}

export interface CampaignPayload {
  title: string
  subject?: string
  content?: string
  audience_type: string
  target_json?: string | null
  coupon_type?: CouponType | null
  coupon_value?: number | null
  coupon_min_amount?: number | null
  coupon_code?: string | null
  coupon_quantity?: number
  coupon_valid_from?: string | null
  coupon_valid_to?: string | null
  coupon_scope?: CouponScope | null
  coupon_product_ids?: string | null
}

/** 优惠券校验结果（下单页确认核销） */
export interface CouponValidateResult {
  valid: boolean
  discount?: number
  coupon_type?: CouponType
  coupon_value?: number
  message?: string
}

/** 优惠券领取结果 */
export interface CouponClaimResult {
  code: string
  coupon_type: CouponType
  coupon_value: number
  coupon_title?: string
  valid_from: string | null
  valid_to: string | null
}

/** 公开查询优惠券信息（领取页展示） */
export interface CouponInfo {
  code: string | null
  title: string
  coupon_type: CouponType
  coupon_value: number
  coupon_min_amount: number
  coupon_valid_from: string | null
  coupon_valid_to: string | null
  coupon_quantity: number
  coupon_claimed: number
  coupon_issued?: number
  coupon_scope: CouponScope | null
  coupon_product_ids: string | null
  is_canceled: number
  is_unique: boolean
}

/** 后台：优惠券（recordType=COUPON）列表项 */
export interface MarketingCouponItem {
  id: string
  title: string
  coupon_type: CouponType | null
  coupon_value: number | null
  coupon_min_amount: number | null
  coupon_code: string | null
  coupon_quantity: number
  coupon_per_user_limit?: number
  coupon_claimed: number
  coupon_sent?: number
  coupon_used: number
  coupon_valid_from: string | null
  coupon_valid_to: string | null
  coupon_scope: CouponScope | null
  coupon_product_ids: string | null
  is_canceled: number
  created_at: string
  updated_at: string
}

/** 后台：优惠券创建/编辑请求 */
export interface CouponPayload {
  title: string
  coupon_type: CouponType
  coupon_value: number
  coupon_min_amount?: number
  coupon_code?: string | null
  coupon_quantity?: number
  coupon_per_user_limit?: number
  coupon_valid_from?: string | null
  coupon_valid_to?: string | null
  coupon_scope?: CouponScope
  coupon_product_ids?: string | null
}

/** 后台：营销邮件（recordType=EMAIL）列表项 */
export interface MarketingEmailItem {
  id: string
  title: string
  subject: string | null
  content: string | null
  audience_type: 'ALL_USERS' | 'USER_IDS' | 'EMAILS' | 'CUSTOM_EMAILS'
  target_json: string | null
  status: 'DRAFT' | 'SCHEDULED' | 'SENT'
  sent_count: number
  failed_count: number
  send_at: string | null
  sent_at?: string | null
  is_canceled: number
  coupon_ref_id: string | null
  coupon_title: string | null
  recipient_count: number
  opened_count?: number
  clicked_count?: number
  bounced_count?: number
  created_at: string
  updated_at: string
}

/** 后台：营销邮件创建/编辑请求 */
export interface EmailPayload {
  title: string
  subject?: string | null
  content?: string | null
  audience_type: 'ALL_USERS' | 'USER_IDS' | 'EMAILS' | 'CUSTOM_EMAILS'
  target_json?: string | null
  send_at?: string | null
  coupon_ref_id?: string | null
}

/** 营销邮件收件人（发送用户弹窗） */
export interface MarketingRecipientItem {
  email: string
  username: string | null
  code: string | null
  delivered: number
  error: string | null
  sent_at: string | null
  opened_at?: string | null
  clicked_at?: string | null
  bounced?: number
  bounce_reason?: string | null
}

/** 收件人分页结果 + 送达/打开/点击/退信统计 */
export interface RecipientsResult {
  list: MarketingRecipientItem[]
  total: number
  page: number
  page_size: number
  total_pages: number
  delivered: number
  failed: number
  opened?: number
  clicked?: number
  bounced?: number
}

/** 营销邮件已读用户（含消费总额/订单数/推广员/优惠券领取状态） */
export interface OpenedUserItem {
  username: string | null
  email: string | null
  total_spent?: number | null
  order_count?: number | null
  distributor_name?: string | null
  opened_at?: string | null
  coupon_status?: string | null
}

export interface OpenedUsersResult {
  list: OpenedUserItem[]
  total: number
  page: number
  page_size: number
  total_pages: number
}

/** 个人中心：我的优惠券 */
export interface MyCouponItem {
  id: string
  code: string
  type: CouponType
  value: number
  valid_from: string | null
  valid_to: string | null
  claimed_at: string | null
  used_at: string | null
  order_id: string | null
  scope: CouponScope
  product_ids: string[]
  status: 'CLAIMED' | 'USED' | 'EXPIRED'
  campaign_title: string
  coupon_min_amount: number
}

// ============================================================
// Admin Customers
// ============================================================

export interface CustomerOverview {
  total_registered: number
  total_anonymous: number
  total_customers: number
  new_registered: number
  new_anonymous: number
  new_customers: number
  deal_registered: number
  deal_anonymous: number
  deal_customers: number
  no_deal_customers: number
}

/** 注册客户列表项 */
export interface RegisteredCustomerItem {
  id: string
  username: string
  /** 邮箱（手机号注册用户可能未填邮箱） */
  email: string | null
  /** 手机号（手机号注册用户才有；无则为空） */
  phone?: string | null
  points: number
  is_banned: boolean
  created_at: string
  order_count: number
  paid_count: number
  total_spent: number
  /** 是否绑定微信（公众号绑定或分销员绑定） */
  wechat_customer?: boolean
  /** 公众号关注状态：SUBSCRIBED / UNSUBSCRIBED / null */
  mp_subscribe?: "SUBSCRIBED" | "UNSUBSCRIBED" | null
  /** 微信昵称 */
  mp_nickname?: string | null
  /** 微信头像 URL（可能为空，前端用默认头像兜底） */
  mp_avatar?: string | null
  /** 推广员等级：1=一级推广员（蓝色推标）2=二级推广员（绿色推标），非推广员为 null */
  distributor_level?: 1 | 2 | null
}

/** 匿名客户列表项（同一手机号只算 1 个客户；无手机号时回落到邮箱） */
export interface AnonymousCustomerItem {
  /** 客户标识：手机号优先，无手机号回落到邮箱 */
  contact: string
  phone: string | null
  email: string | null
  order_count: number
  paid_count: number
  total_spent: number
  first_order_at: string | null
  last_order_at: string | null
}

/** 客户订单摘要 */
export interface CustomerOrderItem {
  id: string
  email: string | null
  /** 下单手机号（手机号下单才有） */
  phone?: string | null
  status: string
  payment_method: string | null
  total_amount: number
  actual_amount: number
  coupon_code: string | null
  coupon_discount: number
  created_at: string
  paid_at: string | null
  delivered_at: string | null
  items: {
    product_title: string
    spec_name: string | null
    quantity: number
    unit_price: number
    subtotal: number
  }[]
}

/** 注册客户详情 */
export interface RegisteredCustomerDetail extends RegisteredCustomerItem {
  registered_at: string
  orders: PaginatedData<CustomerOrderItem>
}

/** 匿名客户详情 */
export interface AnonymousCustomerDetail {
  /** 客户标识：手机号优先，无手机号回落到邮箱 */
  contact: string
  phone: string | null
  email: string | null
  order_count: number
  paid_count: number
  total_spent: number
  first_order_at: string | null
  last_order_at: string | null
  orders: PaginatedData<CustomerOrderItem>
}

/** 管理员重置客户密码结果（新密码仅此一次返回，关闭弹窗后不可再查看） */
export interface AdminResetPasswordResult {
  username: string
  email: string | null
  phone: string | null
  new_password: string
  /** 通知状态：EMAIL / SMS / EMAIL,SMS / NONE */
  notify: string
}

// ============================================================
// Points
// ============================================================

export interface PointRecord {
  change_amount: number
  balance_after: number
  reason: string
  order_id: string | null
  created_at: string
}

export interface PointsData {
  total_points: number
  list: PointRecord[]
  pagination: Pagination
}

// ============================================================
// Admin Dashboard
// ============================================================

export interface LowStockSpec {
  spec_id: string
  name: string
  available_stock: number
}

export interface LowStockProduct {
  product_id: string
  title: string
  available_stock: number
  threshold: number
  /** 多规格商品中低于预警阈值的 SKU 明细；无规格商品为空数组 */
  low_stock_specs?: LowStockSpec[]
}

export interface DashboardStats {
  today_sales: number
  month_sales: number
  yesterday_sales: number
  today_orders: number
  month_orders: number
  yesterday_orders: number
  conversion_rate: number
  month_conversion_rate: number
  yesterday_conversion_rate: number
  today_pv: number
  today_uv: number
  month_pv: number
  month_uv: number
  yesterday_pv: number
  yesterday_uv: number
  low_stock_products: LowStockProduct[]
}

export interface SalesTrend {
  date: string
  sales_amount: number
  order_count: number
}

// ============================================================
// Admin Visit Analytics (访问数据)
// ============================================================

/** 访问明细行 */
export interface VisitLogItem {
  id: string
  visit_time: string | null
  ip: string
  country: string | null
  province: string | null
  city: string | null
  isp: string | null
  device: string | null
  device_label: string
  os: string | null
  browser: string | null
  source: string | null
  source_label: string
  referer: string | null
  path: string
  visitor_id: string | null
}

/** 汇总指标 */
export interface VisitSummary {
  today_pv: number
  today_uv: number
  pv: number
  uv: number
  ips: number
  visitors: number
  new_uv: number
  returning_uv: number
  avg_pv: number
  peak_hour: number
  peak_hour_pv: number
  bounce_rate: number
  avg_duration_sec: number
  avg_page_count: number
  sessions: number
  pv_per_visitor: number
}

/** PV/UV 趋势（读 visit_stats，历史连续） */
export interface VisitTrend {
  dates: string[]
  pv: number[]
  uv: number[]
}

/** 时段分布 */
export interface VisitHours {
  labels: string[]
  pv: number[]
}

/** 带占比的来源 / 设备项 */
export interface VisitRatioItem {
  code: string
  name: string
  pv: number
  uv: number
  ratio: number
}

/** 简单 PV/UV 项（域名 / 系统 / 浏览器 / 省份 / 运营商） */
export interface VisitSimpleItem {
  name: string
  pv: number
  uv: number
}

/** 城市项 */
export interface VisitCityItem {
  province: string
  name: string
  pv: number
  uv: number
}

/** 页面项 */
export interface VisitPageItem {
  path: string
  pv: number
  uv: number
}

/** IP 项 */
export interface VisitIpItem {
  ip: string
  province: string
  city: string
  isp: string
  pv: number
  last_path: string
  last_time: string | null
}

/** 会话来源项 */
export interface VisitSessionSourceItem {
  code: string
  name: string
  sessions: number
  bounce_rate: number
}

/** 会话统计 */
export interface VisitSessionStats {
  sessions: number
  bounces: number
  bounce_rate: number
  avg_duration_sec: number
  avg_page_count: number
  sources: VisitSessionSourceItem[]
}

/** 漏斗阶段 */
export interface VisitFunnelStage {
  stage: number
  label: string
  visitors: number
  rate: number
  conversion: number
}

/** 实时数据 */
export interface VisitRealtime {
  online: number
}

/** 访问数据综合分析结果 */
export interface VisitAnalytics {
  range: { start: string; end: string; days: number }
  summary: VisitSummary
  trend: VisitTrend
  hours: VisitHours
  sources: VisitRatioItem[]
  referers: VisitSimpleItem[]
  devices: VisitRatioItem[]
  os: VisitSimpleItem[]
  browsers: VisitSimpleItem[]
  regions: VisitSimpleItem[]
  cities: VisitCityItem[]
  isps: VisitSimpleItem[]
  pages: VisitPageItem[]
  ips: VisitIpItem[]
  sessions: VisitSessionStats
  funnel: VisitFunnelStage[]
  realtime: VisitRealtime
}

/** 筛选项 */
export interface VisitOptionItem {
  value: string
  label: string
}

export interface VisitOptions {
  sources: VisitOptionItem[]
  devices: VisitOptionItem[]
  retention_days: number
}

/** 访问数据配置（键为 snake_case 原始配置键） */
export interface VisitConfig {
  visit_track_enabled: boolean
  visit_exclude_admin: boolean
  visit_exclude_bot: boolean
  visit_retention_days: number
  visit_geolocation_enabled: boolean
  visit_ip_xdb_path: string
  visit_ip_whitelist: string
  visit_ip_blacklist: string
}

// ============================================================
// Channel Links (渠道链接 / 引流归因)
// ============================================================

/** 渠道链接 */
export interface ChannelLink {
  id: string
  code: string
  name: string | null
  channel: string | null
  target_path: string
  remark: string | null
  enabled: boolean
  click_count: number
  unique_click_count: number
  /** 该渠道累计成交（已支付）订单数 */
  paid_orders: number
  /** 转化率（%）：付费订单 / 独立点击 */
  conversion_rate: number
  url: string
  created_at: string | null
}

/** 渠道短链公开解析结果 */
export interface ChannelResolveResult {
  channel_code: string
  code: string
  name: string | null
  target_path: string
}

/** 渠道趋势（PV / UV / 点击） */
export interface ChannelTrend {
  dates: string[]
  pv: number[]
  uv: number[]
  clicks: number[]
}

/** 渠道流量指标 */
export interface ChannelTraffic {
  clicks: number
  unique_clicks: number
  pv: number
  uv: number
  ips: number
  new_uv: number
  sessions: number
  bounces: number
  bounce_rate: number
  avg_duration_sec: number
  avg_page_count: number
  pv_per_visitor: number
}

/** 渠道转化指标 */
export interface ChannelConversion {
  orders: number
  paid_orders: number
  sales: number
  aov: number
  conversion_rate: number
}

/** 渠道基础信息 */
export interface ChannelInfo {
  code: string
  id?: string
  name?: string | null
  channel?: string | null
  target_path?: string
  remark?: string | null
  enabled?: boolean
  url?: string
}

/** 渠道综合分析结果 */
export interface ChannelAnalytics {
  range: { start: string; end: string; days: number }
  channel: ChannelInfo
  traffic: ChannelTraffic
  conversion: ChannelConversion
  trend: ChannelTrend
  hours: VisitHours
  devices: VisitRatioItem[]
  regions: VisitSimpleItem[]
  pages: VisitPageItem[]
  funnel: VisitFunnelStage[]
}

// ============================================================
// Admin Card Keys
// ============================================================

export interface CardKeyStockSummary {
  product_id: string
  product_title: string
  spec_id: string | null
  spec_name: string | null
  spec_enabled?: boolean
  total: number
  available: number
  sold: number
  locked: number
  invalid: number
}

export interface CardKeyListItem {
  id: string
  content: string
  status: 'AVAILABLE' | 'LOCKED' | 'SOLD' | 'INVALID'
  order_id: string | null
  created_at: string
  sold_at: string | null
  buyer: string | null
}

export interface SoldCardKeyRecord {
  id: string
  content: string
  product_title: string | null
  amount: number
  sold_at: string | null
  buyer: string | null
  promoter: string | null
}

export interface CardImportBatch {
  id: string
  product_id: string
  spec_id: string | null
  imported_by: string
  total_count: number
  success_count: number
  fail_count: number
  fail_detail: string | null
  created_at: string
}

export interface OrderCardKey {
  card_key_id: string
  content: string
  product_title: string
  spec_name: string | null
  status: 'AVAILABLE' | 'LOCKED' | 'SOLD' | 'INVALID'
}

// ============================================================
// Admin Orders
// ============================================================

export interface AdminOrderItem extends OrderDetail {
  user_id: string | null
  username: string | null
  is_risk_flagged: boolean
  // 支付渠道提供商类型（native_wxpay/native_alipay/epay/usdt），用于判断是否可发起退款
  provider_type?: string | null
  // 下单设备/来源（PC浏览器 Chrome / 手机浏览器 Safari / 微信 等）
  device?: string | null
  // 推广员（推荐成交的分销员用户名，无则 null）
  promoter?: string | null
  // 订单完成 / 退款信息
  completed_at?: string | null
  refunded_amount?: number
  refund_reason?: string | null
  refunded_at?: string | null
}

/** 订单管理页顶部统计卡片（随筛选条件动态变化） */
export interface AdminOrderStats {
  total_orders: number
  total_amount: number
  /** 有效金额：已支付且未退款的订单实付金额合计 */
  effective_amount: number
  valid_orders: number
  invalid_orders: number
  total_customers: number
}

// ============================================================
// 业绩结算（支付管理 - 业绩结算 Tab）
// ============================================================

/** 业绩结算汇总卡片 */
export interface SettlementSummary {
  /** 总业绩：已支付订单实付合计（含退款） */
  gross_amount: number
  /** 有效金额：总业绩 - 退款金额 */
  effective_amount: number
  /** 退款金额 */
  refunded_amount: number
  /** 分销佣金（一级 + 二级） */
  commission_amount: number
  /** 剩余利润：有效金额 - 分销佣金 */
  profit_amount: number
  valid_orders: number
  refunded_orders: number
  total_orders: number
  total_customers: number
}

export interface SettlementTrendPoint {
  date: string
  gross_amount: number
  net_amount: number
  orders: number
  refund_amount: number
}

export interface SettlementPaymentMethod {
  payment_method: string
  amount: number
  orders: number
  /** 占有效金额百分比 */
  ratio: number
}

export interface SettlementStatus {
  status: string
  amount: number
  orders: number
  /** 占区间全部订单金额百分比 */
  ratio: number
}

export interface SettlementDistributor {
  distributor_code: string
  name: string
  /** 佣金金额（一级 + 二级） */
  amount: number
  orders: number
  /** 该成员带来的销售金额 */
  sales_amount: number
  /** 佣金比例 = 佣金 / 销售金额 */
  ratio: number
}

/** 推广员排行明细（业绩结算「查看更多」），包含一级/二级佣金拆分 */
export interface SettlementDistributorDetail extends SettlementDistributor {
  /** 一级佣金 */
  commission_amount: number
  /** 二级佣金 */
  parent_commission_amount: number
}

export interface SettlementReport {
  summary: SettlementSummary
  trend_granularity: 'day' | 'month'
  trend: SettlementTrendPoint[]
  payment_methods: SettlementPaymentMethod[]
  statuses: SettlementStatus[]
  distributors: SettlementDistributor[]
}

// ============================================================
// Admin System (RBAC：内部员工 + 角色权限)
// ============================================================

/** 内部员工列表项（系统管理-用户管理） */
export interface SystemStaffItem {
  id: string
  username: string
  email: string
  role: 'ADMIN' | 'STAFF'
  role_id: string | null
  role_name: string | null
  is_deleted: 0 | 1
  created_at: string
}

/** 内部员工详情 */
export interface SystemStaffDetail extends SystemStaffItem {
  permissions: string[]
}

/** 角色列表项（系统管理-角色管理） */
export interface SystemRoleItem {
  id: string
  code: string
  name: string
  description: string | null
  permissions: string[]
  is_system: 0 | 1
  user_count: number
  created_at: string
}

/** 权限点（码 + 名称） */
export interface PermissionItem {
  code: string
  name: string
}

// ============================================================
// Admin Operation Logs
// ============================================================

export interface OperationLog {
  id: string
  user_id: string
  username: string
  action: string
  target_type: string
  target_id?: string
  detail?: string
  ip_address: string
  created_at: string
}

/** 操作日志定时清理配置 */
export interface OperationLogCleanupConfig {
  /** 是否启用定时清理（默认 true） */
  enabled: boolean
  /** 保留时长（小时），超过该时长的日志被清理（默认 24） */
  hours: number
}

// ============================================================
// Admin Risk
// ============================================================

export interface RiskConfig {
  // 人机验证
  turnstile_enabled: boolean
  // 设备指纹限流
  device_rate_limit_enabled: boolean
  device_order_limit_per_hour: number
  device_txid_limit_per_hour: number
  txid_submit_limit_per_order: number
  device_query_limit_per_hour: number
  device_login_limit_per_hour: number
  device_register_limit_per_hour: number
  // 已有配置
  rate_limit_per_second: number
  login_attempt_limit: number
  max_purchase_per_user: number
  max_pending_orders_per_ip: number
  max_pending_orders_per_user: number
  order_expire_minutes: number
}

// ============================================================
// Admin TXID Review
// ============================================================

export type TxidReviewStatus = 'PENDING_REVIEW' | 'AUTO_APPROVED' | 'AUTO_REJECTED' | 'APPROVED' | 'REJECTED'

export interface UnmatchedTransaction {
  id: string
  order_id: string
  txid: string
  chain: string | null
  on_chain_from: string | null
  on_chain_to: string | null
  on_chain_amount: number | null
  expected_amount: number
  amount_diff: number | null
  source: 'USER_SUBMIT' | 'WEBHOOK_MISMATCH'
  status: TxidReviewStatus
  verify_reason: string | null
  reviewer_id: string | null
  reviewed_at: string | null
  submitted_at: string
  created_at: string
}
