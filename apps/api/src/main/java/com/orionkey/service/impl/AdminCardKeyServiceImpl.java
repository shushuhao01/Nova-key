package com.orionkey.service.impl;

import com.orionkey.common.PageResult;
import com.orionkey.constant.CardKeyStatus;
import com.orionkey.constant.ErrorCode;
import com.orionkey.entity.CardImportBatch;
import com.orionkey.entity.CardKey;
import com.orionkey.entity.Distributor;
import com.orionkey.entity.Order;
import com.orionkey.entity.OrderItem;
import com.orionkey.entity.Product;
import com.orionkey.entity.ProductCategory;
import com.orionkey.entity.User;
import com.orionkey.exception.BusinessException;
import com.orionkey.repository.*;
import com.orionkey.service.AdminCardKeyService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class AdminCardKeyServiceImpl implements AdminCardKeyService {

    private final CardKeyRepository cardKeyRepository;
    private final CardImportBatchRepository cardImportBatchRepository;
    private final ProductRepository productRepository;
    private final ProductSpecRepository productSpecRepository;
    private final OrderItemRepository orderItemRepository;
    private final OrderRepository orderRepository;
    private final UserRepository userRepository;
    private final DistributorRepository distributorRepository;
    private final ProductCategoryRepository productCategoryRepository;

    private static final DateTimeFormatter XLSX_DT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    @Override
    public List<?> getStockSummary(UUID productId, UUID specId) {
        // Get all products or specific product
        List<Product> products;
        if (productId != null) {
            products = productRepository.findById(productId).map(List::of).orElse(List.of());
        } else {
            products = productRepository.findAll();
        }

        List<Map<String, Object>> result = new ArrayList<>();
        for (Product p : products) {
            if (p.getIsDeleted() != 0) continue;
            var specs = productSpecRepository.findByProductIdAndIsDeletedOrderBySortOrderAsc(p.getId(), 0);

            if (specId == null) {
                // 无规格筛选：展示默认库存池（spec_id=null）+ 所有规格库存
                Map<String, Object> defaultEntry = buildStockEntry(p.getId(), p.getTitle(), null, null);
                long defaultTotal = ((Number) defaultEntry.get("total")).longValue();
                // 如果默认池有卡密，或者商品没有任何规格，则显示默认池条目
                if (defaultTotal > 0 || specs.isEmpty()) {
                    defaultEntry.put("spec_enabled", p.isSpecEnabled());
                    result.add(defaultEntry);
                }
                for (var spec : specs) {
                    Map<String, Object> entry = buildStockEntry(p.getId(), p.getTitle(), spec.getId(), spec.getName());
                    entry.put("spec_enabled", p.isSpecEnabled());
                    result.add(entry);
                }
            } else {
                // 按指定规格筛选
                for (var spec : specs) {
                    if (spec.getId().equals(specId)) {
                        Map<String, Object> entry = buildStockEntry(p.getId(), p.getTitle(), spec.getId(), spec.getName());
                        entry.put("spec_enabled", p.isSpecEnabled());
                        result.add(entry);
                    }
                }
            }
        }
        return result;
    }

    @Override
    @Transactional
    public Map<String, Object> importCardKeys(Map<String, Object> req, UUID importedBy) {
        UUID productId = UUID.fromString((String) req.get("product_id"));
        UUID specId = req.get("spec_id") != null ? UUID.fromString((String) req.get("spec_id")) : null;
        String content = (String) req.get("content");

        productRepository.findById(productId)
                .filter(p -> p.getIsDeleted() == 0)
                .orElseThrow(() -> new BusinessException(ErrorCode.PRODUCT_NOT_FOUND, "商品不存在"));

        // 校验 specId 归属：防止传入不属于该商品的规格 ID
        if (specId != null) {
            productSpecRepository.findById(specId)
                    .filter(s -> s.getProductId().equals(productId) && s.getIsDeleted() == 0)
                    .orElseThrow(() -> new BusinessException(ErrorCode.SPEC_NOT_FOUND, "规格不存在或不属于该商品"));
        }

        String[] lines = content.split("\\r?\\n");
        int total = 0, success = 0, fail = 0;
        StringBuilder failDetail = new StringBuilder();
        List<CardKey> importedCardKeys = new ArrayList<>();

        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) continue;
            total++;

            if (cardKeyRepository.existsByContentAndProductIdAndSpecId(trimmed, productId, specId)) {
                fail++;
                failDetail.append("重复: ").append(trimmed).append("\n");
                continue;
            }

            CardKey key = new CardKey();
            key.setProductId(productId);
            key.setSpecId(specId);
            key.setContent(trimmed);
            key.setStatus(CardKeyStatus.AVAILABLE);
            cardKeyRepository.save(key);
            importedCardKeys.add(key);
            success++;
        }

        if (total == 0) {
            throw new BusinessException(ErrorCode.CARD_KEY_FORMAT_ERROR, "卡密导入格式错误");
        }

        CardImportBatch batch = new CardImportBatch();
        batch.setProductId(productId);
        batch.setSpecId(specId);
        batch.setImportedBy(importedBy);
        batch.setTotalCount(total);
        batch.setSuccessCount(success);
        batch.setFailCount(fail);
        batch.setFailDetail(fail > 0 ? failDetail.toString() : null);
        cardImportBatchRepository.save(batch);

        // Update import batch id on successfully imported card keys
        for (CardKey key : importedCardKeys) {
            key.setImportBatchId(batch.getId());
            cardKeyRepository.save(key);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", batch.getId());
        result.put("product_id", batch.getProductId());
        result.put("spec_id", batch.getSpecId());
        result.put("imported_by", batch.getImportedBy());
        result.put("total_count", batch.getTotalCount());
        result.put("success_count", batch.getSuccessCount());
        result.put("fail_count", batch.getFailCount());
        result.put("fail_detail", batch.getFailDetail());
        result.put("created_at", batch.getCreatedAt());
        return result;
    }

    @Override
    public PageResult<?> getImportBatches(UUID productId, int page, int pageSize) {
        var pageable = PageRequest.of(page - 1, pageSize);
        Page<CardImportBatch> batchPage;
        if (productId != null) {
            batchPage = cardImportBatchRepository.findByProductIdOrderByCreatedAtDesc(productId, pageable);
        } else {
            batchPage = cardImportBatchRepository.findAllByOrderByCreatedAtDesc(pageable);
        }
        return PageResult.of(batchPage, batchPage.getContent());
    }

    @Override
    @Transactional
    public void invalidateCardKey(UUID id) {
        CardKey key = cardKeyRepository.findById(id)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "卡密不存在"));
        if (key.getStatus() == CardKeyStatus.SOLD) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "已售出的卡密不可作废");
        }
        key.setStatus(CardKeyStatus.INVALID);
        cardKeyRepository.save(key);
    }

    @Override
    @Transactional
    public int batchInvalidateCardKeys(UUID productId, UUID specId) {
        return cardKeyRepository.updateStatusByProductIdAndSpecId(
                productId, specId, CardKeyStatus.AVAILABLE, CardKeyStatus.INVALID);
    }

    @Override
    public List<?> getCardKeysByOrder(UUID orderId) {
        List<CardKey> keys = cardKeyRepository.findByOrderId(orderId);
        List<OrderItem> items = orderItemRepository.findByOrderId(orderId);
        Map<UUID, OrderItem> itemMap = new HashMap<>();
        for (OrderItem item : items) {
            itemMap.put(item.getId(), item);
        }

        return keys.stream().map(k -> {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("card_key_id", k.getId());
            map.put("content", k.getContent());
            OrderItem item = k.getOrderItemId() != null ? itemMap.get(k.getOrderItemId()) : null;
            map.put("product_title", item != null ? item.getProductTitle() : null);
            map.put("spec_name", item != null ? item.getSpecName() : null);
            map.put("status", k.getStatus().name());
            return map;
        }).toList();
    }

    @Override
    public PageResult<?> listCardKeys(UUID productId, UUID specId, String status, String keyword, int page, int pageSize) {
        var pageable = PageRequest.of(page - 1, pageSize);
        String kw = keyword == null ? "" : keyword.trim().toLowerCase();
        List<CardKeyStatus> statuses = parseStatuses(status);
        Page<CardKey> keyPage;
        if (statuses != null && statuses.size() == 1 && statuses.contains(CardKeyStatus.SOLD)) {
            keyPage = cardKeyRepository.findAdminSoldList(productId, specId, kw, pageable);
        } else {
            keyPage = cardKeyRepository.findAdminList(productId, specId, statuses, kw, pageable);
        }
        var list = keyPage.getContent().stream().map(k -> {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("id", k.getId());
            map.put("content", k.getContent());
            map.put("status", k.getStatus().name());
            map.put("order_id", k.getOrderId());
            map.put("created_at", k.getCreatedAt());
            map.put("sold_at", k.getSoldAt());
            map.put("buyer", resolveBuyer(k.getOrderId()));
            return map;
        }).toList();
        return PageResult.of(keyPage, list);
    }

    @Override
    public PageResult<?> listSoldRecords(String keyword, int page, int pageSize) {
        var pageable = PageRequest.of(page - 1, pageSize);
        String kw = keyword == null ? "" : keyword.trim().toLowerCase();
        Page<CardKey> keyPage = cardKeyRepository.findSoldRecords(kw, pageable);

        // 批量取订单 + 规格/商品标题 + 推广员
        List<CardKey> keys = keyPage.getContent();
        Set<UUID> orderIds = keys.stream().map(CardKey::getOrderId).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, Order> orderMap = orderIds.isEmpty() ? Map.of()
                : orderRepository.findByIdIn(orderIds.stream().toList()).stream().collect(Collectors.toMap(Order::getId, o -> o));

        Set<UUID> productIds = keys.stream().map(CardKey::getProductId).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, Product> productMap = productIds.isEmpty() ? Map.of()
                : productRepository.findAllById(productIds).stream().collect(Collectors.toMap(Product::getId, p -> p));

        Set<UUID> distIds = orderMap.values().stream().map(Order::getReferralDistributorId).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, Distributor> distMap = distIds.isEmpty() ? Map.of()
                : distributorRepository.findAllById(distIds).stream().collect(Collectors.toMap(Distributor::getId, d -> d));
        Set<UUID> distUserIds = distMap.values().stream().map(Distributor::getUserId).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, User> distUserMap = distUserIds.isEmpty() ? Map.of()
                : userRepository.findAllById(distUserIds).stream().collect(Collectors.toMap(User::getId, u -> u));

        var list = keys.stream().map(k -> {
            Order o = k.getOrderId() != null ? orderMap.get(k.getOrderId()) : null;
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("id", k.getId());
            map.put("content", k.getContent());
            Product p = productMap.get(k.getProductId());
            map.put("product_title", p != null ? p.getTitle() : resolveOrderProductTitle(k, o));
            map.put("amount", o != null && o.getActualAmount() != null ? o.getActualAmount() : BigDecimal.ZERO);
            map.put("sold_at", k.getSoldAt());
            map.put("buyer", resolveBuyerFromOrder(o));
            map.put("promoter", resolvePromoter(o, distMap, distUserMap));
            return map;
        }).toList();
        return PageResult.of(keyPage, list);
    }

    @Override
    public byte[] exportCardKeyOverview(UUID productId) {
        List<Product> products = (productId != null
                ? productRepository.findById(productId).map(List::of).orElse(List.of())
                : productRepository.findAll())
                .stream().filter(p -> p.getIsDeleted() == 0).toList();

        Set<UUID> categoryIds = products.stream().map(Product::getCategoryId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, String> categoryNames = categoryIds.isEmpty() ? Map.of()
                : productCategoryRepository.findAllById(categoryIds).stream()
                .collect(Collectors.toMap(ProductCategory::getId, ProductCategory::getName));

        try (XSSFWorkbook wb = new XSSFWorkbook()) {
            CellStyle titleStyle = titleStyle(wb);
            CellStyle headerStyle = headerStyle(wb);
            CellStyle bodyStyle = bodyStyle(wb);

            // ── Sheet 1：商品信息 ──
            Sheet productSheet = wb.createSheet("商品信息");
            String[] productHeaders = {"商品ID", "商品名称", "分类", "基础价格", "币种", "规格模式",
                    "上架状态", "首页显示", "销量", "可用库存", "创建时间", "更新时间"};
            int r = writeTitleRow(productSheet, "商品信息", productHeaders.length, titleStyle);
            r = writeHeaderRow(productSheet, r, productHeaders, headerStyle);
            for (Product p : products) {
                Row row = productSheet.createRow(r++);
                int c = 0;
                setCell(row, c++, p.getId().toString(), bodyStyle);
                setCell(row, c++, nvl(p.getTitle()), bodyStyle);
                setCell(row, c++, categoryNames.getOrDefault(p.getCategoryId(), "-"), bodyStyle);
                setCell(row, c++, p.getBasePrice() == null ? "0" : p.getBasePrice().stripTrailingZeros().toPlainString(), bodyStyle);
                setCell(row, c++, nvl(p.getCurrency()), bodyStyle);
                setCell(row, c++, p.isSpecEnabled() ? "多规格" : "单规格", bodyStyle);
                setCell(row, c++, p.isEnabled() ? "已上架" : "已下架", bodyStyle);
                setCell(row, c++, p.isHomepageVisible() ? "是" : "否", bodyStyle);
                setCell(row, c++, String.valueOf(orderItemRepository.sumQuantityByProductId(p.getId())), bodyStyle);
                setCell(row, c++, String.valueOf(availableStockOf(p)), bodyStyle);
                setCell(row, c++, fmtDt(p.getCreatedAt()), bodyStyle);
                setCell(row, c++, fmtDt(p.getUpdatedAt()), bodyStyle);
            }
            finishSheet(productSheet, r, productHeaders.length);

            // ── Sheet 2：卡密库存汇总 ──
            Sheet stockSheet = wb.createSheet("卡密库存汇总");
            String[] stockHeaders = {"商品名称", "规格", "卡密总数", "已售出", "可用", "锁定", "已作废", "库存状态"};
            int sr = writeTitleRow(stockSheet, "卡密库存汇总", stockHeaders.length, titleStyle);
            sr = writeHeaderRow(stockSheet, sr, stockHeaders, headerStyle);
            Map<UUID, Product> productMap = products.stream()
                    .collect(Collectors.toMap(Product::getId, p -> p, (a, b) -> a));
            for (Object item : getStockSummary(productId, null)) {
                @SuppressWarnings("unchecked")
                Map<String, Object> m = (Map<String, Object>) item;
                UUID pid = (UUID) m.get("product_id");
                Product p = productMap.get(pid);
                int threshold = p != null ? p.getLowStockThreshold() : 10;
                long total = ((Number) m.get("total")).longValue();
                long sold = ((Number) m.get("sold")).longValue();
                long available = ((Number) m.get("available")).longValue();
                long locked = ((Number) m.get("locked")).longValue();
                long invalid = ((Number) m.get("invalid")).longValue();
                String specName = m.get("spec_name") != null ? m.get("spec_name").toString() : "默认库存池";
                String stockHealth = available <= 0 ? "缺货" : (available <= threshold ? "低库存" : "充足");

                Row row = stockSheet.createRow(sr++);
                int c = 0;
                setCell(row, c++, m.get("product_title") != null ? m.get("product_title").toString() : "", bodyStyle);
                setCell(row, c++, specName, bodyStyle);
                setCell(row, c++, String.valueOf(total), bodyStyle);
                setCell(row, c++, String.valueOf(sold), bodyStyle);
                setCell(row, c++, String.valueOf(available), bodyStyle);
                setCell(row, c++, String.valueOf(locked), bodyStyle);
                setCell(row, c++, String.valueOf(invalid), bodyStyle);
                setCell(row, c++, stockHealth, bodyStyle);
            }
            finishSheet(stockSheet, sr, stockHeaders.length);

            return toBytes(wb);
        } catch (IOException e) {
            log.error("导出商品卡密汇总失败", e);
            throw new BusinessException(ErrorCode.SERVER_ERROR, "导出失败");
        }
    }

    @Override
    public byte[] exportCardKeyList(UUID productId, UUID specId, String status, String keyword) {
        String kw = keyword == null ? "" : keyword.trim().toLowerCase();
        List<CardKeyStatus> statuses = parseStatuses(status);
        List<CardKey> keys = cardKeyRepository.findAdminListAll(productId, specId, statuses, kw);

        // 批量解析商品名 / 规格名 / 购买用户
        Set<UUID> productIds = keys.stream().map(CardKey::getProductId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, String> productNames = productIds.isEmpty() ? Map.of()
                : productRepository.findAllById(productIds).stream()
                .collect(Collectors.toMap(Product::getId, p -> nvl(p.getTitle()), (a, b) -> a));
        Set<UUID> specIds = keys.stream().map(CardKey::getSpecId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, String> specNames = specIds.isEmpty() ? Map.of()
                : productSpecRepository.findAllById(specIds).stream()
                .collect(Collectors.toMap(s -> s.getId(), s -> nvl(s.getName()), (a, b) -> a));

        Set<UUID> orderIds = keys.stream().map(CardKey::getOrderId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, Order> orderMap = orderIds.isEmpty() ? Map.of()
                : orderRepository.findByIdIn(orderIds.stream().toList()).stream()
                .collect(Collectors.toMap(Order::getId, o -> o));
        Set<UUID> userIds = orderMap.values().stream().map(Order::getUserId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        Map<UUID, User> userMap = userIds.isEmpty() ? Map.of()
                : userRepository.findAllById(userIds).stream()
                .collect(Collectors.toMap(User::getId, u -> u));
        Map<UUID, String> buyerNames = new HashMap<>();
        for (Order o : orderMap.values()) {
            User u = o.getUserId() != null ? userMap.get(o.getUserId()) : null;
            buyerNames.put(o.getId(), u != null ? nvl(u.getUsername(), u.getEmail()) : nvl(o.getEmail()));
        }

        try (XSSFWorkbook wb = new XSSFWorkbook()) {
            CellStyle titleStyle = titleStyle(wb);
            CellStyle headerStyle = headerStyle(wb);
            CellStyle bodyStyle = bodyStyle(wb);
            Map<CardKeyStatus, CellStyle> statusStyles = new EnumMap<>(CardKeyStatus.class);
            for (CardKeyStatus s : CardKeyStatus.values()) {
                statusStyles.put(s, statusStyle(wb, s));
            }

            Sheet sheet = wb.createSheet("卡密明细");
            String[] headers = {"商品名称", "规格", "卡密内容", "状态", "购买用户", "订单号", "创建时间", "售出时间"};
            int r = writeTitleRow(sheet, "卡密明细", headers.length, titleStyle);
            r = writeHeaderRow(sheet, r, headers, headerStyle);
            for (CardKey k : keys) {
                Row row = sheet.createRow(r++);
                int c = 0;
                setCell(row, c++, productNames.getOrDefault(k.getProductId(), ""), bodyStyle);
                setCell(row, c++, k.getSpecId() != null ? specNames.getOrDefault(k.getSpecId(), "") : "默认库存池", bodyStyle);
                setCell(row, c++, nvl(k.getContent()), bodyStyle);
                Cell statusCell = row.createCell(c++);
                statusCell.setCellValue(statusLabel(k.getStatus()));
                statusCell.setCellStyle(statusStyles.getOrDefault(k.getStatus(), bodyStyle));
                setCell(row, c++, k.getOrderId() != null ? buyerNames.getOrDefault(k.getOrderId(), "") : "", bodyStyle);
                setCell(row, c++, k.getOrderId() != null ? k.getOrderId().toString() : "", bodyStyle);
                setCell(row, c++, fmtDt(k.getCreatedAt()), bodyStyle);
                setCell(row, c++, fmtDt(k.getSoldAt()), bodyStyle);
            }
            finishSheet(sheet, r, headers.length);

            return toBytes(wb);
        } catch (IOException e) {
            log.error("导出卡密明细失败", e);
            throw new BusinessException(ErrorCode.SERVER_ERROR, "导出失败");
        }
    }

    /** 商品可用库存：多规格取各规格可用之和，否则取默认库存池 */
    private long availableStockOf(Product p) {
        if (p.isSpecEnabled()) {
            var specs = productSpecRepository.findByProductIdAndIsDeletedOrderBySortOrderAsc(p.getId(), 0);
            if (!specs.isEmpty()) {
                return specs.stream().mapToLong(s -> cardKeyRepository
                        .countByProductIdAndSpecIdAndStatus(p.getId(), s.getId(), CardKeyStatus.AVAILABLE)).sum();
            }
        }
        return cardKeyRepository.countByProductIdAndSpecIdIsNullAndStatus(p.getId(), CardKeyStatus.AVAILABLE);
    }

    private String statusLabel(CardKeyStatus status) {
        return switch (status) {
            case AVAILABLE -> "未售出";
            case LOCKED -> "锁定中";
            case SOLD -> "已售出";
            case INVALID -> "已作废";
        };
    }

    // ── xlsx 排版辅助 ──

    private int writeTitleRow(Sheet sheet, String title, int cols, CellStyle style) {
        Row row = sheet.createRow(0);
        row.setHeightInPoints(30);
        Cell cell = row.createCell(0);
        cell.setCellValue(title + "    导出时间：" + fmtDt(java.time.LocalDateTime.now()));
        cell.setCellStyle(style);
        sheet.addMergedRegion(new CellRangeAddress(0, 0, 0, cols - 1));
        return 1;
    }

    private int writeHeaderRow(Sheet sheet, int rowIdx, String[] headers, CellStyle style) {
        Row row = sheet.createRow(rowIdx);
        row.setHeightInPoints(22);
        for (int i = 0; i < headers.length; i++) {
            Cell cell = row.createCell(i);
            cell.setCellValue(headers[i]);
            cell.setCellStyle(style);
        }
        return rowIdx + 1;
    }

    private void finishSheet(Sheet sheet, int lastRow, int cols) {
        sheet.createFreezePane(0, 2);
        if (lastRow > 2) {
            sheet.setAutoFilter(new CellRangeAddress(1, lastRow - 1, 0, cols - 1));
        }
        for (int i = 0; i < cols; i++) {
            sheet.autoSizeColumn(i);
            int width = Math.min(Math.max(sheet.getColumnWidth(i), 12 * 256), 56 * 256);
            sheet.setColumnWidth(i, width);
        }
    }

    private CellStyle titleStyle(Workbook wb) {
        Font font = wb.createFont();
        font.setBold(true);
        font.setFontHeightInPoints((short) 14);
        font.setColor(IndexedColors.WHITE.getIndex());
        CellStyle style = wb.createCellStyle();
        style.setFont(font);
        style.setAlignment(HorizontalAlignment.LEFT);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setIndention((short) 1);
        style.setFillForegroundColor(IndexedColors.DARK_BLUE.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        return style;
    }

    private CellStyle headerStyle(Workbook wb) {
        Font font = wb.createFont();
        font.setBold(true);
        font.setFontHeightInPoints((short) 11);
        font.setColor(IndexedColors.WHITE.getIndex());
        CellStyle style = wb.createCellStyle();
        style.setFont(font);
        style.setAlignment(HorizontalAlignment.CENTER);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setFillForegroundColor(IndexedColors.BLUE_GREY.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        applyBorder(style);
        return style;
    }

    private CellStyle bodyStyle(Workbook wb) {
        Font font = wb.createFont();
        font.setFontHeightInPoints((short) 10);
        CellStyle style = wb.createCellStyle();
        style.setFont(font);
        style.setAlignment(HorizontalAlignment.LEFT);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setWrapText(true);
        applyBorder(style);
        return style;
    }

    private CellStyle statusStyle(Workbook wb, CardKeyStatus status) {
        CellStyle style = bodyStyle(wb);
        Font font = wb.createFont();
        font.setFontHeightInPoints((short) 10);
        switch (status) {
            case AVAILABLE -> font.setColor(IndexedColors.GREEN.getIndex());
            case SOLD -> font.setColor(IndexedColors.DARK_RED.getIndex());
            case LOCKED -> font.setColor(IndexedColors.BLUE.getIndex());
            case INVALID -> font.setColor(IndexedColors.GREY_50_PERCENT.getIndex());
        }
        style.setFont(font);
        style.setAlignment(HorizontalAlignment.CENTER);
        return style;
    }

    private void applyBorder(CellStyle style) {
        style.setBorderTop(BorderStyle.THIN);
        style.setBorderBottom(BorderStyle.THIN);
        style.setBorderLeft(BorderStyle.THIN);
        style.setBorderRight(BorderStyle.THIN);
        style.setTopBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setBottomBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setLeftBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setRightBorderColor(IndexedColors.GREY_25_PERCENT.getIndex());
    }

    private void setCell(Row row, int col, String value, CellStyle style) {
        Cell cell = row.createCell(col);
        cell.setCellValue(value == null ? "" : value);
        cell.setCellStyle(style);
    }

    private String fmtDt(java.time.LocalDateTime dt) {
        return dt == null ? "" : XLSX_DT.format(dt);
    }

    private String nvl(String value) {
        return value == null ? "" : value;
    }

    private String nvl(String value, String fallback) {
        return value == null || value.isBlank() ? (fallback == null ? "" : fallback) : value;
    }

    private byte[] toBytes(XSSFWorkbook wb) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        wb.write(out);
        return out.toByteArray();
    }

    /** 解析状态参数：null/空=全部；unsold=未售出(AVAILABLE+LOCKED)；sold=已售出(SOLD) */
    private List<CardKeyStatus> parseStatuses(String status) {
        if (status == null || status.isBlank()) return null;
        return switch (status.trim().toLowerCase()) {
            case "unsold" -> List.of(CardKeyStatus.AVAILABLE, CardKeyStatus.LOCKED);
            case "sold" -> List.of(CardKeyStatus.SOLD);
            default -> null;
        };
    }

    /** 依据订单解析购买用户（注册用户显示用户名，匿名显示邮箱） */
    private String resolveBuyer(UUID orderId) {
        if (orderId == null) return null;
        return orderRepository.findById(orderId).map(this::resolveBuyerFromOrder).orElse(null);
    }

    private String resolveBuyerFromOrder(Order o) {
        if (o == null) return null;
        if (o.getUserId() != null) {
            return userRepository.findById(o.getUserId()).map(User::getUsername).orElse(o.getEmail());
        }
        return o.getEmail();
    }

    private String resolveOrderProductTitle(CardKey k, Order o) {
        if (k.getOrderItemId() != null) {
            return orderItemRepository.findById(k.getOrderItemId()).map(OrderItem::getProductTitle).orElse(null);
        }
        if (o != null) {
            return orderItemRepository.findByOrderId(o.getId()).stream().findFirst()
                    .map(OrderItem::getProductTitle).orElse(null);
        }
        return null;
    }

    private String resolvePromoter(Order o, Map<UUID, Distributor> distMap, Map<UUID, User> distUserMap) {
        if (o == null || o.getReferralDistributorId() == null) return null;
        Distributor d = distMap.get(o.getReferralDistributorId());
        if (d == null) return null;
        User u = d.getUserId() != null ? distUserMap.get(d.getUserId()) : null;
        if (u != null) return (u.getUsername() != null ? u.getUsername() : u.getEmail());
        return d.getDistributorCode();
    }

    private Map<String, Object> buildStockEntry(UUID productId, String productTitle, UUID specId, String specName) {
        List<Object[]> counts = cardKeyRepository.countByProductIdAndSpecIdGroupByStatus(productId, specId);
        long total = 0, available = 0, sold = 0, locked = 0, invalid = 0;
        for (Object[] row : counts) {
            CardKeyStatus status = (CardKeyStatus) row[0];
            long cnt = (Long) row[1];
            total += cnt;
            switch (status) {
                case AVAILABLE -> available = cnt;
                case SOLD -> sold = cnt;
                case LOCKED -> locked = cnt;
                case INVALID -> invalid = cnt;
            }
        }
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("product_id", productId);
        map.put("product_title", productTitle);
        map.put("spec_id", specId);
        map.put("spec_name", specName);
        map.put("total", total);
        map.put("available", available);
        map.put("sold", sold);
        map.put("locked", locked);
        map.put("invalid", invalid);
        return map;
    }
}
