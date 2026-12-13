package com.orionkey.service.impl;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.orionkey.constant.CardKeyStatus;
import com.orionkey.constant.ErrorCode;
import com.orionkey.constant.OrderStatus;
import com.orionkey.common.PageResult;
import com.orionkey.entity.*;
import com.orionkey.exception.BusinessException;
import com.orionkey.repository.*;
import com.orionkey.service.EmailService;
import com.orionkey.service.NotificationService;
import com.orionkey.service.SmsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * 消息通知服务实现。
 * <ul>
 *   <li>预设模板（注册/下单/支付/发货/库存预警/日报/周报/月报）首次启动自动写入，已有不覆盖；</li>
 *   <li>渠道：钉钉机器人、企业微信机器人（webhook markdown）、通知邮箱（复用 SMTP）；</li>
 *   <li>事件触发 {@link #sendTemplate(String, Map)} 异步发送，任何渠道异常仅记日志；</li>
 *   <li>系统消息写入 system_messages 供后台铃铛查看/已读/清空；</li>
 *   <li>定时报表：日报（每日）、周报（周一）、月报（每月1日）、库存预警（每日），模板勾选启用才发送。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationServiceImpl implements NotificationService {

    private final NotificationTemplateRepository templateRepository;
    private final NotificationChannelRepository channelRepository;
    private final SystemMessageRepository messageRepository;
    private final SiteConfigRepository siteConfigRepository;
    private final OrderRepository orderRepository;
    private final UserRepository userRepository;
    private final VisitStatsRepository visitStatsRepository;
    private final ProductRepository productRepository;
    private final ProductSpecRepository productSpecRepository;
    private final CardKeyRepository cardKeyRepository;
    private final EmailService emailService;
    private final ObjectMapper objectMapper;
    private final SmsService smsService;

    private static final DateTimeFormatter FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final DateTimeFormatter DAY_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter MONTH_FMT = DateTimeFormatter.ofPattern("yyyy年M月");

    /** 渠道编码常量 */
    private static final String CH_DINGTALK = "DINGTALK";
    private static final String CH_WECOM = "WECOM";
    private static final String CH_EMAIL = "EMAIL";
    private static final String CH_SMS = "SMS";
    /**
     * 预设模板默认勾选渠道（不含短信）：
     * 短信需管理员显式勾选并填写 {@code sms_template_code}，避免新建模板因缺少短信模板 CODE 而保存失败。
     */
    private static final String ALL_CHANNELS = CH_DINGTALK + "," + CH_WECOM + "," + CH_EMAIL;

    private final RestClient restClient = RestClient.builder().build();

    // ═══════════ 预设模板 / 渠道初始化 ═══════════

    /**
     * 首次启动时写入预设模板与渠道（幂等：按 code/channelType 存在则跳过，不覆盖后台修改）。
     */
    @jakarta.annotation.PostConstruct
    @Transactional
    public void initDefaults() {
        seedChannels();
        seedTemplates();
        log.info("Notification templates/channels initialized");
    }

    private void seedChannels() {
        Map<String, Object> d = Map.of("webhook_url", "");
        channelRepository.findByChannelType(CH_DINGTALK).orElseGet(() -> {
            NotificationChannel c = new NotificationChannel();
            c.setChannelType(CH_DINGTALK);
            c.setName("钉钉机器人");
            c.setConfigJson(writeJson(d));
            c.setEnabled(true);
            c.setSortOrder(1);
            return channelRepository.save(c);
        });
        channelRepository.findByChannelType(CH_WECOM).orElseGet(() -> {
            NotificationChannel c = new NotificationChannel();
            c.setChannelType(CH_WECOM);
            c.setName("企业微信机器人");
            c.setConfigJson(writeJson(d));
            c.setEnabled(true);
            c.setSortOrder(2);
            return channelRepository.save(c);
        });
        channelRepository.findByChannelType(CH_EMAIL).orElseGet(() -> {
            NotificationChannel c = new NotificationChannel();
            c.setChannelType(CH_EMAIL);
            c.setName("通知邮箱");
            c.setConfigJson(writeJson(Map.of("email_to", "")));
            c.setEnabled(true);
            c.setSortOrder(3);
            return channelRepository.save(c);
        });
        channelRepository.findByChannelType(CH_SMS).orElseGet(() -> {
            NotificationChannel c = new NotificationChannel();
            c.setChannelType(CH_SMS);
            c.setName("短信通知");
            c.setConfigJson(writeJson(Map.of("phone_to", "")));
            c.setEnabled(false);
            c.setSortOrder(4);
            return channelRepository.save(c);
        });
    }

    /** 预设消息模板（全部默认关闭，管理员在后台勾选启用与渠道） */
    private void seedTemplates() {
        List<Map<String, Object>> list = List.of(
                template("REGISTER", "新用户注册", "USER",
                        "新用户注册通知",
                        "{site_name}：新用户 {username}（{email}）于 {time} 注册成功。",
                        ALL_CHANNELS, false, 10),
                // ── 登录/找回密码（功能性邮件：收件人为用户本人，走 sendTemplateToEmail 直发） ──
                template("PASSWORD_RESET_CODE", "找回密码验证码", "USER",
                        "找回密码验证码",
                        "{site_name}：您正在申请重置账号密码，请在页面中填写以下验证码。\n验证码：{code}\n有效期 {expire_minutes} 分钟，请勿泄露给他人。\n如非本人操作，请忽略本邮件。",
                        ALL_CHANNELS, true, 12),
                template("LOGIN_CODE", "验证码登录", "USER",
                        "登录验证码",
                        "{site_name}：您正在使用邮箱验证码登录，请在页面中填写以下验证码。\n验证码：{code}\n有效期 {expire_minutes} 分钟，请勿泄露给他人。\n如非本人操作，请忽略本邮件。",
                        ALL_CHANNELS, true, 14),
                // ── 管理员重置密码（功能性邮件/短信：收件人为用户本人） ──
                template("ADMIN_RESET_PASSWORD", "管理员重置密码通知", "USER",
                        "账号密码已重置",
                        "{site_name}：您的账号 {username} 密码已重置，请使用新密码登录并及时修改。\n新密码：{new_password}\n登录地址：{login_url}\n重置时间：{time}",
                        CH_EMAIL, true, 16),
                template("ORDER_CREATED", "新订单提交", "ORDER",
                        "新订单提交通知",
                        "{site_name}：新订单 {order_no}\n商品：{product} x{quantity}\n金额：¥{amount}\n支付方式：{payment_method}\n推广员：{promoter}\n提交时间：{time}",
                        ALL_CHANNELS, false, 20),
                template("ORDER_PAID", "订单支付成功", "ORDER",
                        "订单支付成功通知",
                        "{site_name}：订单 {order_no} 已支付 ¥{amount}（{payment_method}），等待自动发货。\n推广员：{promoter}\n支付时间：{time}",
                        ALL_CHANNELS, false, 30),
                template("ORDER_DELIVERED", "订单发货完成", "ORDER",
                        "订单发货通知",
                        "{site_name}：订单 {order_no} 已自动发货，共 {quantity} 张卡密（商品：{product}）。\n发货时间：{time}",
                        ALL_CHANNELS, false, 40),
                // ── 订单（用户站内信，铃铛） ──
                template("ORDER_PAID_USER", "订单支付成功（用户）", "ORDER",
                        "订单支付成功",
                        "{site_name}：订单 {order_no} 已支付 ¥{amount}（{payment_method}），正在为您自动发货。\n支付时间：{time}",
                        ALL_CHANNELS, false, 32),
                template("ORDER_DELIVERED_USER", "订单发货完成（用户）", "ORDER",
                        "订单发货完成",
                        "{site_name}：订单 {order_no} 已发货，共 {quantity} 张卡密（商品：{product}），可在「我的订单」查看。\n发货时间：{time}",
                        ALL_CHANNELS, false, 42),
                template("ORDER_REFUNDED", "订单退款通知", "ORDER",
                        "订单退款通知",
                        "{site_name}：订单 {order_no} 已退款 ¥{amount}。\n退款原因：{reason}\n退款时间：{time}",
                        ALL_CHANNELS, false, 45),
                template("TXID_REVIEW", "USDT 交易待审核", "ORDER",
                        "USDT 交易待人工审核",
                        "{site_name}：订单 {order_no} 提交的 TXID {txid} 未自动匹配，已进入人工审核队列，请及时处理。",
                        ALL_CHANNELS, false, 50),
                template("LOW_STOCK", "库存预警", "SYSTEM",
                        "库存不足预警",
                        "{site_name}：商品「{product}」{spec}剩余库存仅 {stock} 张，低于预警阈值 {threshold}，请及时补货。",
                        ALL_CHANNELS, false, 60, true),
                template("DAILY_REPORT", "每日经营数据", "REPORT",
                        "每日经营数据日报",
                        "{site_name} 经营数据日报（{date}）\n销售额：¥{sales}（环比 {yoy}%）\n成交订单：{orders} 笔\n新增用户：{users} 人\n访问 UV：{uv}",
                        ALL_CHANNELS, false, 70, true),
                template("WEEKLY_REPORT", "周经营账单", "REPORT",
                        "周经营账单",
                        "{site_name} 周经营账单（{week_range}）\n销售额：¥{sales}\n成交订单：{orders} 笔\n新增用户：{users} 人",
                        ALL_CHANNELS, false, 80, true),
                template("MONTHLY_REPORT", "月经营账单", "REPORT",
                        "月经营账单",
                        "{site_name} 月经营账单（{month}）\n销售额：¥{sales}\n成交订单：{orders} 笔\n新增用户：{users} 人",
                        ALL_CHANNELS, false, 90, true),
                // ── 分销推广（管理员视角） ──
                template("DIST_APPLIED", "分销员申请通知", "DISTRIBUTION",
                        "新分销员申请",
                        "{site_name}：新用户 {user_email}（{distributor_code}）提交了分销员申请，请及时审核。\n申请时间：{time}",
                        ALL_CHANNELS, false, 110),
                template("DIST_STATUS_CHANGED", "分销员状态变更", "DISTRIBUTION",
                        "分销员状态变更",
                        "{site_name}：分销员 {user_email}（{distributor_code}）状态已变更为 {status}。\n变更时间：{time}",
                        ALL_CHANNELS, false, 120),
                template("WITHDRAWAL_PENDING", "提现申请待审核", "DISTRIBUTION",
                        "提现申请待审核",
                        "{site_name}：分销员 {distributor_code}（{user_email}）提交提现申请 ¥{amount}，请及时处理。\n申请时间：{time}",
                        ALL_CHANNELS, false, 130),
                // ── 分销提现（用户站内信 + 邮箱） ──
                template("WITHDRAWAL_APPLIED", "提现申请提交成功", "DISTRIBUTION",
                        "提现申请已提交",
                        "{site_name}：您的提现申请 ¥{amount} 已提交，平台将在审核通过后打款至您的微信零钱。\n申请时间：{time}",
                        ALL_CHANNELS, false, 140),
                template("WITHDRAWAL_APPROVED", "提现审核通过", "DISTRIBUTION",
                        "提现审核通过",
                        "{site_name}：您的提现申请 ¥{amount} 已审核通过，正在为您打款至微信零钱。\n审核时间：{time}",
                        ALL_CHANNELS, false, 150),
                template("WITHDRAWAL_SUCCESS", "提现到账通知", "DISTRIBUTION",
                        "提现已到账",
                        "{site_name}：您的提现 ¥{amount} 已成功打款至微信零钱，请注意查收。\n到账时间：{time}",
                        ALL_CHANNELS, false, 160),
                template("WITHDRAWAL_REJECTED", "提现申请被拒", "DISTRIBUTION",
                        "提现申请未通过",
                        "{site_name}：您的提现申请 ¥{amount} 未通过审核。\n原因：{reason}\n处理时间：{time}",
                        ALL_CHANNELS, false, 170),
                // ── 分销员状态（用户站内信） ──
                template("DIST_STATUS_PENDING", "分销员申请已提交", "DISTRIBUTION",
                        "分销员申请已提交",
                        "{site_name}：您的分销员申请已提交（推广员ID：{distributor_code}），请等待平台审核。\n提交时间：{time}",
                        ALL_CHANNELS, false, 172),
                template("DIST_STATUS_APPROVED", "分销员审核通过", "DISTRIBUTION",
                        "分销员申请已通过",
                        "{site_name}：恭喜！您的分销员申请已审核通过（推广员ID：{distributor_code}），现在可以分享推广赚取佣金了。\n通过时间：{time}",
                        ALL_CHANNELS, false, 175),
                template("DIST_STATUS_REJECTED", "分销员审核拒绝", "DISTRIBUTION",
                        "分销员申请未通过",
                        "{site_name}：抱歉，您的分销员申请未通过审核。\n原因：{reason}\n处理时间：{time}",
                        ALL_CHANNELS, false, 180),
                template("DIST_STATUS_DISABLED", "分销员账号已禁用", "DISTRIBUTION",
                        "分销员账号已禁用",
                        "{site_name}：您的分销员账号（{distributor_code}）已被禁用，如有疑问请联系客服。\n处理时间：{time}",
                        ALL_CHANNELS, false, 185),
                // ── 分销佣金（用户站内信） ──
                template("COMMISSION_EARNED", "佣金入账", "DISTRIBUTION",
                        "获得佣金",
                        "{site_name}：客户通过您的推广完成下单，您获得佣金 ¥{commission_amount}。\n订单号：{order_id}\n入账时间：{time}",
                        ALL_CHANNELS, false, 190),
                template("COMMISSION_SETTLED", "佣金已结算", "DISTRIBUTION",
                        "佣金已结算",
                        "{site_name}：您的佣金 ¥{commission_amount} 已结算至可提现余额（商品：{product_title}），可在分销中心申请提现。\n结算时间：{time}",
                        ALL_CHANNELS, false, 195),
                template("COMMISSION_CANCELLED", "佣金已取消", "DISTRIBUTION",
                        "佣金已取消",
                        "{site_name}：因订单 {order_id}（商品：{product_title}）发生退款，对应佣金 ¥{commission_amount} 已取消。\n处理时间：{time}",
                        ALL_CHANNELS, false, 200)
        );
        for (Map<String, Object> t : list) {
            String code = (String) t.get("code");
            templateRepository.findByCode(code).orElseGet(() -> {
                NotificationTemplate nt = new NotificationTemplate();
                nt.setCode(code);
                nt.setName((String) t.get("name"));
                nt.setCategory((String) t.get("category"));
                nt.setTitle((String) t.get("title"));
                nt.setContent((String) t.get("content"));
                nt.setChannels((String) t.get("channels"));
                nt.setEnabled(Boolean.TRUE.equals(t.get("enabled")));
                nt.setAutoTrigger(Boolean.TRUE.equals(t.get("autoTrigger")));
                nt.setSortOrder((Integer) t.get("sortOrder"));
                return templateRepository.save(nt);
            });
        }
        // 历史遗留模板：DATA_SUMMARY 无任何业务触发路径（日报由 DAILY_REPORT 承担），
        // 保留只会让管理员启用后收不到消息，故直接清理
        templateRepository.findByCode("DATA_SUMMARY").ifPresent(templateRepository::delete);
        upgradeOrderTemplatesWithPromoter();
        upgradeLowStockTemplateWithSpec();
    }

    /**
     * 存量库存预警模板补充 SKU 规格字段：仅当内容仍为旧默认文案时替换为新文案，不覆盖管理员自定义内容。
     */
    private void upgradeLowStockTemplateWithSpec() {
        String oldDefault = "{site_name}：商品「{product}」剩余库存仅 {stock} 张，低于预警阈值 {threshold}，请及时补货。";
        String newDefault = "{site_name}：商品「{product}」{spec}剩余库存仅 {stock} 张，低于预警阈值 {threshold}，请及时补货。";
        templateRepository.findByCode("LOW_STOCK").ifPresent(t -> {
            String content = t.getContent();
            if (content == null || !oldDefault.equals(content.trim())) return;
            t.setContent(newDefault);
            templateRepository.save(t);
            log.info("Notification template LOW_STOCK upgraded with spec field");
        });
    }

    /**
     * 存量订单模板补充推广员字段：仅当内容中缺少 {promoter} 时插入一行，不覆盖管理员已有自定义内容。
     */
    private void upgradeOrderTemplatesWithPromoter() {
        String line = "推广员：{promoter}";
        for (Map.Entry<String, String> e : Map.of(
                "ORDER_CREATED", "提交时间：",
                "ORDER_PAID", "支付时间：").entrySet()) {
            templateRepository.findByCode(e.getKey()).ifPresent(t -> {
                String content = t.getContent();
                if (content == null || content.contains("{promoter}")) return;
                int idx = content.lastIndexOf(e.getValue());
                String updated = idx >= 0
                        ? content.substring(0, idx) + line + "\n" + content.substring(idx)
                        : content + (content.endsWith("\n") ? "" : "\n") + line;
                t.setContent(updated);
                templateRepository.save(t);
                log.info("Notification template {} upgraded with promoter field", e.getKey());
            });
        }
    }

    private Map<String, Object> template(String code, String name, String category, String title,
                                         String content, String channels, boolean enabled, int sortOrder) {
        return template(code, name, category, title, content, channels, enabled, sortOrder, false);
    }

    private Map<String, Object> template(String code, String name, String category, String title,
                                         String content, String channels, boolean enabled, int sortOrder, boolean autoTrigger) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", code);
        m.put("name", name);
        m.put("category", category);
        m.put("title", title);
        m.put("content", content);
        m.put("channels", channels);
        m.put("enabled", enabled);
        m.put("autoTrigger", autoTrigger);
        m.put("sortOrder", sortOrder);
        return m;
    }

    private String writeJson(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return "{}";
        }
    }

    // ═══════════ 模板 / 渠道 / 消息 管理（供 Controller 调用） ═══════════

    /** 模板列表（分页 + 分类/启用状态筛选） */
    @Transactional(readOnly = true)
    public PageResult<Map<String, Object>> listTemplates(int page, int pageSize, String category, Boolean enabled) {
        Pageable pageable = PageRequest.of(Math.max(page - 1, 0), Math.min(Math.max(pageSize, 1), 100),
                Sort.by(Sort.Direction.ASC, "sortOrder").and(Sort.by(Sort.Direction.ASC, "createdAt")));
        Page<NotificationTemplate> pageResult = templateRepository.findByFilters(
                StringUtils.hasText(category) ? category : null, enabled, pageable);
        List<Map<String, Object>> list = pageResult.getContent().stream().map(this::toTemplateMap).toList();
        return PageResult.of(list, pageResult.getNumber() + 1, pageResult.getSize(), pageResult.getTotalElements());
    }

    /** 新增自定义模板（编码唯一；排到模板列表末尾） */
    @Transactional
    public NotificationTemplate createTemplate(Map<String, Object> body) {
        String code = str(body.get("code")).toUpperCase(Locale.ROOT).replaceAll("\\s+", "_");
        String name = str(body.get("name"));
        if (code.isBlank() || name.isBlank()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "模板编码与名称不能为空");
        }
        if (templateRepository.findByCode(code).isPresent()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "模板编码已存在: " + code);
        }
        NotificationTemplate t = new NotificationTemplate();
        t.setCode(code);
        t.setName(name);
        t.setCategory(str(body.get("category")).isBlank() ? "USER" : str(body.get("category")));
        t.setTitle(str(body.get("title")).isBlank() ? name : str(body.get("title")));
        t.setContent(str(body.get("content")).isBlank() ? name : str(body.get("content")));
        t.setChannels(str(body.get("channels")).isBlank() ? ALL_CHANNELS : str(body.get("channels")));
        t.setSmsTemplateCode(str(body.get("sms_template_code")));
        validateSmsTemplateCode(t.getChannels(), t.getSmsTemplateCode());
        t.setEnabled(Boolean.TRUE.equals(body.get("enabled")));
        t.setAutoTrigger(Boolean.TRUE.equals(body.get("auto_trigger")));
        t.setSortOrder(templateRepository.findMaxSortOrder() + 10);
        return templateRepository.save(t);
    }

    private Map<String, Object> toTemplateMap(NotificationTemplate t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", t.getId());
        m.put("code", t.getCode());
        m.put("name", t.getName());
        m.put("category", t.getCategory());
        m.put("title", t.getTitle());
        m.put("content", t.getContent());
        m.put("channels", t.getChannels());
        m.put("sms_template_code", t.getSmsTemplateCode());
        m.put("enabled", t.isEnabled());
        m.put("auto_trigger", t.isAutoTrigger());
        m.put("sort_order", t.getSortOrder());
        return m;
    }

    /** 更新模板（enabled / channels / title / content / sms_template_code） */
    @Transactional
    public void updateTemplate(UUID id, Map<String, Object> body) {
        NotificationTemplate t = templateRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("模板不存在"));
        if (body.containsKey("enabled")) {
            t.setEnabled(Boolean.TRUE.equals(body.get("enabled")));
        }
        Object ch = body.get("channels");
        if (ch instanceof String s && !s.isBlank()) {
            t.setChannels(s);
        }
        if (body.get("title") instanceof String title && !title.isBlank()) {
            t.setTitle(title);
        }
        if (body.get("content") instanceof String content && !content.isBlank()) {
            t.setContent(content);
        }
        if (body.get("sms_template_code") instanceof String smsCode) {
            t.setSmsTemplateCode(smsCode.trim());
        }
        validateSmsTemplateCode(t.getChannels(), t.getSmsTemplateCode());
        templateRepository.save(t);
    }

    /** 勾选短信渠道时，必须填写短信模板 CODE（否则短信无法发送） */
    private void validateSmsTemplateCode(String channels, String smsTemplateCode) {
        if (channels == null) return;
        boolean smsSelected = Arrays.stream(channels.split("\\s*,\\s*"))
                .anyMatch(CH_SMS::equalsIgnoreCase);
        if (smsSelected && (smsTemplateCode == null || smsTemplateCode.isBlank())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "勾选短信渠道时必须填写短信模板 CODE");
        }
    }

    /** 渠道配置列表 */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listChannels() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (NotificationChannel c : channelRepository.findAllByOrderBySortOrderAsc()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", c.getId());
            m.put("channel_type", c.getChannelType());
            m.put("name", c.getName());
            m.put("enabled", c.isEnabled());
            m.put("sort_order", c.getSortOrder());
            // 合并配置字段到顶层，便于前端直接编辑
            try {
                Map<String, Object> cfg = c.getConfigJson() == null || c.getConfigJson().isBlank()
                        ? Map.of() : objectMapper.readValue(c.getConfigJson(), new TypeReference<Map<String, Object>>() {
                });
                m.putAll(cfg);
            } catch (Exception e) {
                log.warn("Invalid channel config json for {}: {}", c.getChannelType(), c.getConfigJson());
            }
            out.add(m);
        }
        return out;
    }

    /** 保存渠道配置（按 channelType upsert，允许添加新渠道） */
    @Transactional
    public void saveChannel(String channelType, Map<String, Object> body) {
        NotificationChannel c = channelRepository.findByChannelType(channelType).orElseGet(() -> {
            NotificationChannel nc = new NotificationChannel();
            nc.setChannelType(channelType);
            nc.setName(String.valueOf(body.getOrDefault("name", channelType)));
            return nc;
        });
        if (body.get("name") instanceof String name && !name.isBlank()) {
            c.setName(name);
        }
        if (body.containsKey("enabled")) {
            c.setEnabled(Boolean.TRUE.equals(body.get("enabled")));
        }
        Map<String, Object> cfg = new LinkedHashMap<>();
        if (body.get("webhook_url") instanceof String url) {
            cfg.put("webhook_url", url.trim());
        }
        // 钉钉加签密钥：安全设置选择「加签」时必填（企微/邮箱渠道会忽略该字段）
        if (body.get("secret") instanceof String secret) {
            cfg.put("secret", secret.trim());
        }
        if (body.get("email_to") instanceof String to) {
            cfg.put("email_to", to.trim());
        }
        // 短信渠道接收手机号（仅 CH_SMS 使用）
        if (body.get("phone_to") instanceof String phoneTo) {
            cfg.put("phone_to", phoneTo.trim());
        }
        if (!cfg.isEmpty()) {
            c.setConfigJson(writeJson(cfg));
        }
        channelRepository.save(c);
    }

    // ═══════════ 系统消息（后台铃铛） ═══════════

    @Transactional(readOnly = true)
    public Page<SystemMessage> listMessages(int page, int pageSize, Boolean unreadOnly) {
        Pageable pageable = PageRequest.of(Math.max(page - 1, 0), Math.min(Math.max(pageSize, 1), 100),
                Sort.by(Sort.Direction.DESC, "createdAt"));
        return unreadOnly != null && unreadOnly
                ? messageRepository.findByReadFalseOrderByCreatedAtDesc(pageable)
                : messageRepository.findAllByOrderByCreatedAtDesc(pageable);
    }

    @Transactional(readOnly = true)
    public long unreadCount() {
        return messageRepository.countByReadFalse();
    }

    @Transactional
    public void markRead(UUID id) {
        messageRepository.findById(id).ifPresent(m -> {
            m.setRead(true);
            messageRepository.save(m);
        });
    }

    @Transactional
    public int markAllRead() {
        return messageRepository.markAllRead();
    }

    @Transactional
    public void clearAll() {
        messageRepository.deleteAll();
    }

    // ═══════════ 事件通知发送 ═══════════

    /**
     * 发送模板通知（异步，不阻塞业务，异常仅记日志）：
     * 模板必须 enabled 才发送；写入系统消息始终执行（供铃铛查看）。
     */
    @Async
    @Override
    @Transactional
    public void sendTemplate(String code, Map<String, Object> vars) {
        try {
            NotificationTemplate t = templateRepository.findByCode(code).orElse(null);
            if (t == null) {
                log.warn("Notification template not found: {}", code);
                return;
            }
            Map<String, Object> merged = new LinkedHashMap<>();
            if (vars != null) {
                merged.putAll(vars);
            }
            merged.putIfAbsent("site_name", siteName());
            merged.putIfAbsent("time", LocalDateTime.now().format(FMT));

            String title = render(t.getTitle(), merged);
            String content = render(t.getContent(), merged);

            // 1. 始终写入系统消息（铃铛）
            SystemMessage msg = new SystemMessage();
            msg.setTitle(title);
            msg.setContent(content);
            msg.setMessageType(t.getCategory());
            messageRepository.save(msg);

            // 2. 模板未启用则不向外分发
            if (!t.isEnabled()) {
                return;
            }
            for (String chType : t.getChannels().split("\\s*,\\s*")) {
                if (chType.isBlank()) continue;
                channelRepository.findByChannelType(chType.trim()).ifPresent(ch -> {
                    if (!ch.isEnabled()) return;
                    try {
                        dispatch(ch, t, title, content, merged);
                    } catch (Exception e) {
                        log.error("Notification dispatch failed: template={}, channel={}, err={}",
                                code, chType, e.getMessage());
                    }
                });
            }
        } catch (Exception e) {
            log.error("sendTemplate({}) failed: {}", code, e.getMessage(), e);
        }
    }

    /**
     * 向指定邮箱（用户本人）直接发送模板邮件，用于登录/找回密码验证码等「功能性邮件」。
     * 与 {@link #sendTemplate} 的渠道分发模型区分：
     * <ul>
     *   <li>收件人是用户本人（参数传入），而非后台配置的管理员通知邮箱；</li>
     *   <li>不走渠道配置、不写系统消息、忽略模板 enabled/channels 开关；</li>
     *   <li>同步发送，发送失败直接抛出异常由调用方兜底（如回滚验证码记录）。</li>
     * </ul>
     * 模板缺失时使用内置兜底文案，保证验证码邮件仍可送达。
     */
    @Override
    @Transactional(readOnly = true)
    public void sendTemplateToEmail(String code, String toEmail, Map<String, Object> vars) {
        NotificationTemplate t = templateRepository.findByCode(code).orElse(null);
        Map<String, Object> merged = new LinkedHashMap<>();
        if (vars != null) {
            merged.putAll(vars);
        }
        merged.putIfAbsent("site_name", siteName());
        merged.putIfAbsent("time", LocalDateTime.now().format(FMT));

        String title;
        String content;
        if (t != null) {
            title = render(t.getTitle(), merged);
            content = render(t.getContent(), merged);
        } else {
            // 兜底：模板被管理员误删时仍能发出验证码
            log.warn("Email template not found, use builtin fallback: {}", code);
            title = "PASSWORD_RESET_CODE".equals(code) ? "找回密码验证码" : "登录验证码";
            content = render("{site_name}：您的验证码为 {code}，有效期 {expire_minutes} 分钟，请勿泄露给他人。", merged);
        }
        emailService.sendNoticeEmail(toEmail, "【" + siteName() + "】" + title, content);
    }

    /**
     * 向指定手机号（用户本人）直接发送模板短信，用于管理员重置密码等「功能性短信」。
     * 不走渠道配置（不使用渠道的 phone_to）、不写系统消息、忽略模板 enabled/channels 开关；
     * 短信模板 CODE 取消息模板的 {@code sms_template_code}，未启用或未配置时返回 false。
     */
    @Override
    @Transactional(readOnly = true)
    public boolean sendTemplateToSms(String code, String toPhone, Map<String, Object> vars) {
        if (toPhone == null || toPhone.isBlank()) {
            return false;
        }
        if (!smsService.isEnabled()) {
            log.debug("SMS service disabled, skip functional sms: template={}", code);
            return false;
        }
        NotificationTemplate t = templateRepository.findByCode(code).orElse(null);
        String smsTemplateCode = t == null ? "" : str(t.getSmsTemplateCode());
        if (smsTemplateCode.isBlank()) {
            log.warn("SMS template code not configured for notification template: {}", code);
            return false;
        }
        Map<String, Object> merged = new LinkedHashMap<>();
        if (vars != null) {
            merged.putAll(vars);
        }
        merged.putIfAbsent("site_name", siteName());
        merged.putIfAbsent("time", LocalDateTime.now().format(FMT));
        try {
            Map<String, Object> params = new LinkedHashMap<>();
            merged.forEach((k, v) -> {
                if (v != null) params.put(k, String.valueOf(v));
            });
            smsService.sendTemplate(toPhone.trim(), smsTemplateCode, params);
            return true;
        } catch (Exception e) {
            log.error("sendTemplateToSms({}) failed: {}", code, e.getMessage());
            return false;
        }
    }

    /** 按渠道类型分发（短信渠道需要模板的短信 CODE 与渲染变量） */
    private void dispatch(NotificationChannel ch, NotificationTemplate template,
                          String title, String content, Map<String, Object> vars) {
        Map<String, Object> cfg;
        try {
            cfg = ch.getConfigJson() == null || ch.getConfigJson().isBlank()
                    ? Map.of() : objectMapper.readValue(ch.getConfigJson(), new TypeReference<Map<String, Object>>() {
            });
        } catch (Exception e) {
            log.warn("Invalid channel config for {}: {}", ch.getChannelType(), ch.getConfigJson());
            return;
        }
        switch (ch.getChannelType()) {
            case CH_DINGTALK -> {
                String url = str(cfg.get("webhook_url"));
                if (url.isBlank()) {
                    log.debug("DingTalk webhook_url not configured");
                    return;
                }
                // 加签模式：需把 timestamp + sign 拼到 webhook 地址上，否则钉钉返回签名不匹配
                String secret = str(cfg.get("secret"));
                if (!secret.isBlank()) {
                    url = dingTalkSignedUrl(url, secret);
                }
                postWebhook(url, Map.of(
                        "msgtype", "markdown",
                        "markdown", Map.of("title", title, "text", "### " + title + "\n\n" + content)));
            }
            case CH_WECOM -> {
                String url = str(cfg.get("webhook_url"));
                if (url.isBlank()) {
                    log.debug("WeCom webhook_url not configured");
                    return;
                }
                postWebhook(url, Map.of(
                        "msgtype", "markdown",
                        "markdown", Map.of("content", title + "\n\n" + content)));
            }
            case CH_EMAIL -> {
                String to = str(cfg.get("email_to"));
                if (to.isBlank()) {
                    log.debug("Notice email_to not configured");
                    return;
                }
                emailService.sendNoticeEmail(to, "【" + siteName() + "】" + title, content);
            }
            case CH_SMS -> {
                // 发送条件：短信服务已启用 + 渠道配置了接收手机号 + 模板配置了短信模板 CODE
                String to = str(cfg.get("phone_to"));
                if (to.isBlank()) {
                    log.debug("Notice sms phone_to not configured");
                    return;
                }
                if (!smsService.isEnabled()) {
                    log.debug("SMS service disabled, skip notification sms");
                    return;
                }
                String smsTemplateCode = template == null ? "" : str(template.getSmsTemplateCode());
                if (smsTemplateCode.isBlank()) {
                    log.warn("SMS template code not configured for notification template: {}",
                            template == null ? "-" : template.getCode());
                    return;
                }
                Map<String, Object> params = new LinkedHashMap<>();
                if (vars != null) {
                    vars.forEach((k, v) -> {
                        if (v != null) params.put(k, String.valueOf(v));
                    });
                }
                smsService.sendTemplate(to, smsTemplateCode, params);
            }
            default -> log.warn("Unknown notification channel type: {}", ch.getChannelType());
        }
    }

    private void postWebhook(String url, Map<String, Object> body) {
        restClient.post()
                .uri(url)
                .header("Content-Type", "application/json;charset=UTF-8")
                .body(body)
                .retrieve()
                .toBodilessEntity();
    }

    /**
     * 钉钉加签：timestamp + "\n" + secret 做 HmacSHA256，结果 Base64 后 URL 编码，
     * 追加到 webhook 地址（官方文档 https://open.dingtalk.com/document/orgapp/custom-robot-access）：
     * <pre>webhook?access_token=xxx&amp;timestamp=xxx&amp;sign=xxx</pre>
     */
    private String dingTalkSignedUrl(String webhookUrl, String secret) {
        try {
            long timestamp = System.currentTimeMillis();
            String stringToSign = timestamp + "\n" + secret;
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] signData = mac.doFinal(stringToSign.getBytes(StandardCharsets.UTF_8));
            String sign = URLEncoder.encode(Base64.getEncoder().encodeToString(signData), StandardCharsets.UTF_8);
            String sep = webhookUrl.contains("?") ? "&" : "?";
            return webhookUrl + sep + "timestamp=" + timestamp + "&sign=" + sign;
        } catch (Exception e) {
            log.warn("DingTalk sign compute failed, send without sign: {}", e.getMessage());
            return webhookUrl;
        }
    }

    /** 未解析的模板变量，如 {email} */
    private static final java.util.regex.Pattern UNRESOLVED_VAR =
            java.util.regex.Pattern.compile("\\{[A-Za-z0-9_]+\\}");

    /** 渲染模板：{key} → 值；调用方未提供（或值为 null）的变量统一显示为 "-"，避免消息中出现原始占位符 */
    private String render(String text, Map<String, Object> vars) {
        if (text == null) return "";
        String out = text;
        for (Map.Entry<String, Object> e : vars.entrySet()) {
            if (e.getValue() != null) {
                out = out.replace("{" + e.getKey() + "}", String.valueOf(e.getValue()));
            }
        }
        return UNRESOLVED_VAR.matcher(out).replaceAll("-");
    }

    private String str(Object o) {
        return o == null ? "" : String.valueOf(o).trim();
    }

    private String siteName() {
        return siteConfigRepository.findByConfigKey("site_name")
                .map(SiteConfig::getConfigValue)
                .filter(v -> v != null && !v.isBlank())
                .orElse("Nova key");
    }

    // ═══════════ 测试发送 ═══════════

    /**
     * 同步测试发送指定模板：写入系统消息，并按模板勾选的渠道逐项分发，
     * 返回每个渠道的检测结果（与支付渠道测试连接风格一致），便于前端展示 ✅/❌。
     */
    @Transactional
    public Map<String, Object> testSend(String code) {
        NotificationTemplate t = templateRepository.findByCode(code)
                .orElseThrow(() -> new IllegalArgumentException("模板不存在: " + code));
        Map<String, Object> merged = new LinkedHashMap<>();
        // 测试预览：为预设模板的变量注入示例值，避免预览内容出现待替换的 {变量}
        merged.putAll(sampleVars(t.getContent()));
        merged.put("site_name", siteName());
        merged.put("time", LocalDateTime.now().format(FMT));
        if ("LOW_STOCK".equals(code)) {
            // 库存预警按 SKU 维度推送，测试发送用示例值预览多规格文案
            merged.put("product", "示例商品");
            merged.put("spec", "（规格：月卡）");
            merged.put("stock", 3);
            merged.put("threshold", 10);
        }
        String title = render(t.getTitle(), merged);
        String content = render(t.getContent(), merged);

        // 写入系统消息（铃铛）
        SystemMessage msg = new SystemMessage();
        msg.setTitle(title);
        msg.setContent(content);
        msg.setMessageType(t.getCategory());
        messageRepository.save(msg);

        List<Map<String, Object>> items = new ArrayList<>();
        boolean templateEnabled = t.isEnabled();
        items.add(Map.of("name", "模板状态", "status", templateEnabled,
                "message", templateEnabled ? "模板已启用" : "模板未启用，仅写入系统消息，未向外部渠道发送"));

        for (String chType : t.getChannels().split("\\s*,\\s*")) {
            String type = chType.trim();
            if (type.isBlank()) continue;
            NotificationChannel ch = channelRepository.findByChannelType(type).orElse(null);
            if (ch == null) {
                items.add(Map.of("name", type, "status", false, "message", "渠道不存在"));
                continue;
            }
            if (!ch.isEnabled()) {
                items.add(Map.of("name", ch.getName(), "status", false, "message", "渠道未启用"));
                continue;
            }
            if (!templateEnabled) {
                items.add(Map.of("name", ch.getName(), "status", false, "message", "模板未启用，跳过"));
                continue;
            }
            try {
                dispatch(ch, t, title, content, merged);
                items.add(Map.of("name", ch.getName(), "status", true, "message", "发送成功"));
            } catch (Exception e) {
                items.add(Map.of("name", ch.getName(), "status", false, "message", "发送失败：" + e.getMessage()));
            }
        }

        boolean passed = items.stream().allMatch(i -> Boolean.TRUE.equals(i.get("status")));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("template_code", code);
        result.put("template_name", t.getName());
        result.put("passed", passed);
        result.put("items", items);
        result.put("message", passed ? "通知测试发送通过" : "部分渠道未发送成功，请根据上方 ❌ 项检查配置");
        return result;
    }

    /**
     * 测试发送的示例变量：只注入模板正文中实际出现的变量，便于预览可读；
     * 未在示例表中的自定义变量仍由 {@link #render} 兜底显示为 "-"。
     */
    private Map<String, Object> sampleVars(String content) {
        Map<String, Object> samples = new LinkedHashMap<>();
        samples.put("username", "demo_user");
        samples.put("email", "demo@example.com");
        samples.put("phone", "13800138000");
        samples.put("user_email", "demo@example.com");
        samples.put("code", "123456");
        samples.put("expire_minutes", 10);
        samples.put("new_password", "Abc@123456");
        samples.put("login_url", "https://example.com/login");
        samples.put("order_no", "A1B2C3D4");
        samples.put("order_id", "A1B2C3D4");
        samples.put("product", "示例商品");
        samples.put("product_title", "示例商品");
        samples.put("spec", "");
        samples.put("quantity", 2);
        samples.put("amount", "99.00");
        samples.put("payment_method", "支付宝");
        samples.put("promoter", "demo_promoter");
        samples.put("reason", "示例原因");
        samples.put("txid", "0x1234abcd");
        samples.put("stock", 3);
        samples.put("threshold", 10);
        samples.put("date", LocalDate.now().format(DAY_FMT));
        samples.put("sales", "1234.00");
        samples.put("orders", 12);
        samples.put("users", 3);
        samples.put("uv", 45);
        samples.put("week_range", "2026-12-07 ~ 2026-12-13");
        samples.put("month", LocalDate.now().format(MONTH_FMT));
        samples.put("distributor_code", "D202612139527");
        samples.put("status", "APPROVED");
        samples.put("commission_amount", "8.80");
        Map<String, Object> used = new LinkedHashMap<>();
        if (content == null) return used;
        for (Map.Entry<String, Object> e : samples.entrySet()) {
            if (content.contains("{" + e.getKey() + "}")) {
                used.put(e.getKey(), e.getValue());
            }
        }
        return used;
    }

    // ═══════════ 定时报表 ═══════════

    /** 每日 09:00：经营日报 + 库存预警 */
    @Scheduled(cron = "0 0 9 * * ?")
    public void dailyReportJob() {
        LocalDate today = LocalDate.now();
        sendDailyReport(today);
        sendLowStockAlert(today);
    }

    /** 每周一 09:05：周账单 */
    @Scheduled(cron = "0 5 9 ? * MON")
    public void weeklyReportJob() {
        LocalDate today = LocalDate.now();
        LocalDate monday = today.minusDays(today.getDayOfWeek().getValue() - 1L);
        LocalDate start = monday.minusWeeks(1);
        LocalDateTime from = start.atStartOfDay();
        LocalDateTime to = monday.atStartOfDay();
        Map<String, Object> vars = baseReportVars();
        vars.put("week_range", start.format(DAY_FMT) + " ~ " + monday.minusDays(1).format(DAY_FMT));
        vars.put("sales", money(orderRepository.sumSalesBetween(from, to)));
        vars.put("orders", orderRepository.countPaidOrdersBetween(from, to));
        vars.put("users", userRepository.countByCreatedAtBetween(from, to));
        sendTemplate("WEEKLY_REPORT", vars);
    }

    /** 每月 1 日 09:10：月账单 */
    @Scheduled(cron = "0 10 9 1 * ?")
    public void monthlyReportJob() {
        LocalDate today = LocalDate.now();
        LocalDate monthStart = today.withDayOfMonth(1);
        LocalDate prevMonthStart = monthStart.minusMonths(1);
        LocalDateTime from = prevMonthStart.atStartOfDay();
        LocalDateTime to = monthStart.atStartOfDay();
        Map<String, Object> vars = baseReportVars();
        vars.put("month", prevMonthStart.format(MONTH_FMT));
        vars.put("sales", money(orderRepository.sumSalesBetween(from, to)));
        vars.put("orders", orderRepository.countPaidOrdersBetween(from, to));
        vars.put("users", userRepository.countByCreatedAtBetween(from, to));
        sendTemplate("MONTHLY_REPORT", vars);
    }

    private void sendDailyReport(LocalDate date) {
        LocalDateTime from = date.minusDays(1).atStartOfDay();
        LocalDateTime to = date.atStartOfDay();
        LocalDateTime prevFrom = date.minusDays(2).atStartOfDay();
        BigDecimal sales = orderRepository.sumSalesBetween(from, to);
        BigDecimal prevSales = orderRepository.sumSalesBetween(prevFrom, from);
        Map<String, Object> vars = baseReportVars();
        vars.put("date", date.minusDays(1).format(DAY_FMT));
        vars.put("sales", money(sales));
        vars.put("yoy", yoy(sales, prevSales));
        vars.put("orders", orderRepository.countPaidOrdersBetween(from, to));
        vars.put("users", userRepository.countByCreatedAtBetween(from, to));
        VisitStats vs = visitStatsRepository.findByVisitDate(date.minusDays(1)).orElse(null);
        vars.put("uv", vs != null ? vs.getUv() : 0);
        sendTemplate("DAILY_REPORT", vars);
    }

    private void sendLowStockAlert(LocalDate date) {
        List<Product> products = productRepository.findAll().stream()
                .filter(p -> p.getIsDeleted() == 0 && p.isEnabled())
                .toList();
        for (Product p : products) {
            int threshold = p.getLowStockThreshold();
            List<ProductSpec> specs = productSpecRepository.findByProductIdAndIsDeletedOrderBySortOrderAsc(p.getId(), 0);
            boolean hasSpecs = p.isSpecEnabled() && !specs.isEmpty();
            if (hasSpecs) {
                // 多规格：逐个 SKU 判断，任一 SKU 低于阈值即预警一次
                for (ProductSpec s : specs) {
                    long available = cardKeyRepository.countByProductIdAndSpecIdAndStatus(
                            p.getId(), s.getId(), CardKeyStatus.AVAILABLE);
                    if (available <= threshold) {
                        sendLowStockNotice(p.getTitle(), s.getName(), available, threshold);
                    }
                }
            } else {
                long available = cardKeyRepository.countByProductIdAndSpecIdIsNullAndStatus(p.getId(), CardKeyStatus.AVAILABLE);
                if (available <= threshold) {
                    sendLowStockNotice(p.getTitle(), null, available, threshold);
                }
            }
        }
    }

    private void sendLowStockNotice(String productName, String specName, long available, int threshold) {
        Map<String, Object> vars = new LinkedHashMap<>();
        vars.put("product", productName);
        // 单规格商品为空，多规格商品形如「（规格：月卡）」，使模板文案在两种场景下都自然
        vars.put("spec", !StringUtils.hasText(specName) ? "" : "（规格：" + specName + "）");
        vars.put("stock", available);
        vars.put("threshold", threshold);
        sendTemplate("LOW_STOCK", vars);
    }

    private Map<String, Object> baseReportVars() {
        Map<String, Object> vars = new LinkedHashMap<>();
        vars.put("site_name", siteName());
        vars.put("time", LocalDateTime.now().format(FMT));
        return vars;
    }

    private String money(BigDecimal v) {
        return v == null ? "0.00" : v.setScale(2, java.math.RoundingMode.HALF_UP).toPlainString();
    }

    /** 环比百分比（保留 1 位小数，可为负） */
    private String yoy(BigDecimal current, BigDecimal previous) {
        if (previous == null || previous.compareTo(BigDecimal.ZERO) == 0) {
            return current != null && current.compareTo(BigDecimal.ZERO) > 0 ? "+100%" : "0%";
        }
        BigDecimal delta = current.subtract(previous)
                .multiply(BigDecimal.valueOf(100))
                .divide(previous, 1, java.math.RoundingMode.HALF_UP);
        return (delta.compareTo(BigDecimal.ZERO) > 0 ? "+" : "") + delta.toPlainString() + "%";
    }
}
