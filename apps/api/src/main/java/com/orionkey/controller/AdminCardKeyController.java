package com.orionkey.controller;

import com.orionkey.annotation.LogOperation;
import com.orionkey.common.ApiResponse;
import com.orionkey.context.RequestContext;
import com.orionkey.service.AdminCardKeyService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/admin/card-keys")
@RequiredArgsConstructor
public class AdminCardKeyController {

    private final AdminCardKeyService adminCardKeyService;

    @GetMapping("/list")
    public ApiResponse<?> listCardKeys(
            @RequestParam("product_id") UUID productId,
            @RequestParam(value = "spec_id", required = false) UUID specId,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "keyword", required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(value = "page_size", defaultValue = "20") int pageSize) {
        return ApiResponse.success(adminCardKeyService.listCardKeys(productId, specId, status, keyword, page, pageSize));
    }

    /** 全局已售出卡密记录（商品/金额/卡密/售出时间/用户/推广员） */
    @GetMapping("/sold")
    public ApiResponse<?> listSoldRecords(
            @RequestParam(value = "keyword", required = false) String keyword,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(value = "page_size", defaultValue = "10") int pageSize) {
        return ApiResponse.success(adminCardKeyService.listSoldRecords(keyword, page, pageSize));
    }

    @GetMapping("/stock")
    public ApiResponse<?> getStockSummary(
            @RequestParam(value = "product_id", required = false) UUID productId,
            @RequestParam(value = "spec_id", required = false) UUID specId) {
        return ApiResponse.success(adminCardKeyService.getStockSummary(productId, specId));
    }

    /** 导出商品信息 + 卡密库存汇总（xlsx） */
    @GetMapping("/export")
    public ResponseEntity<byte[]> exportOverview(
            @RequestParam(value = "product_id", required = false) UUID productId) {
        byte[] bytes = adminCardKeyService.exportCardKeyOverview(productId);
        return xlsxResponse(bytes, "商品卡密汇总_" + LocalDate.now());
    }

    /** 导出当前筛选条件下的全部卡密明细（xlsx） */
    @GetMapping("/export-list")
    public ResponseEntity<byte[]> exportCardKeyList(
            @RequestParam("product_id") UUID productId,
            @RequestParam(value = "spec_id", required = false) UUID specId,
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "keyword", required = false) String keyword) {
        byte[] bytes = adminCardKeyService.exportCardKeyList(productId, specId, status, keyword);
        return xlsxResponse(bytes, "卡密明细_" + LocalDate.now());
    }

    private ResponseEntity<byte[]> xlsxResponse(byte[] bytes, String filename) {
        String encoded = URLEncoder.encode(filename, StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encoded + ".xlsx")
                .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .body(bytes);
    }

    @LogOperation(action = "cardkey.import", targetType = "CARD_KEY", detail = "'导入卡密'")
    @PostMapping("/import")
    public ApiResponse<?> importCardKeys(@RequestBody Map<String, Object> request) {
        return ApiResponse.success(adminCardKeyService.importCardKeys(request, RequestContext.getUserId()));
    }

    @GetMapping("/import-batches")
    public ApiResponse<?> getImportBatches(
            @RequestParam(value = "product_id", required = false) UUID productId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(value = "page_size", defaultValue = "20") int pageSize) {
        return ApiResponse.success(adminCardKeyService.getImportBatches(productId, page, pageSize));
    }

    @LogOperation(action = "cardkey.invalidate", targetType = "CARD_KEY", targetId = "#id", detail = "'作废卡密'")
    @PostMapping("/{id}/invalidate")
    public ApiResponse<Void> invalidateCardKey(@PathVariable UUID id) {
        adminCardKeyService.invalidateCardKey(id);
        return ApiResponse.success();
    }

    @LogOperation(action = "cardkey.invalidate", targetType = "CARD_KEY", detail = "'批量作废'")
    @PostMapping("/batch-invalidate")
    public ApiResponse<?> batchInvalidateCardKeys(
            @RequestParam("product_id") UUID productId,
            @RequestParam(value = "spec_id", required = false) UUID specId) {
        int count = adminCardKeyService.batchInvalidateCardKeys(productId, specId);
        return ApiResponse.success(Map.of("invalidated_count", count));
    }

    @GetMapping("/by-order/{orderId}")
    public ApiResponse<?> getCardKeysByOrder(@PathVariable UUID orderId) {
        return ApiResponse.success(adminCardKeyService.getCardKeysByOrder(orderId));
    }
}
