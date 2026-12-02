package com.orionkey.controller;

import com.orionkey.common.ApiResponse;
import com.orionkey.constant.ErrorCode;
import com.orionkey.exception.BusinessException;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.Map;
import java.util.UUID;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;

@Slf4j
@RestController
@RequestMapping("/upload")
public class UploadController {

    /**
     * 文件真实类型检测（Magic Bytes）。
     * 不再信任用户扩展名/Content-Type，一律按文件内容识别，防止伪造文件，
     * 同时识别 iPhone 默认的 HEIC/HEIF 格式并给出友好提示。
     */
    private static String detectImageType(byte[] h) {
        if (h.length >= 3 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8 && (h[2] & 0xFF) == 0xFF) {
            return "jpeg";
        }
        if (h.length >= 4 && (h[0] & 0xFF) == 0x89 && h[1] == 0x50 && h[2] == 0x4E && h[3] == 0x47) {
            return "png";
        }
        if (h.length >= 4 && h[0] == 0x47 && h[1] == 0x49 && h[2] == 0x46 && h[3] == 0x38) {
            return "gif";
        }
        if (h.length >= 12 && h[0] == 0x52 && h[1] == 0x49 && h[2] == 0x46 && h[3] == 0x46
                && h[8] == 0x57 && h[9] == 0x45 && h[10] == 0x42 && h[11] == 0x50) {
            return "webp";
        }
        if (h.length >= 2 && h[0] == 0x42 && h[1] == 0x4D) {
            return "bmp";
        }
        // ISO-BMFF 容器（HEIC/HEIF/AVIF）：第 5-8 字节为 "ftyp"，第 9-12 字节为品牌
        if (h.length >= 12 && h[4] == 0x66 && h[5] == 0x74 && h[6] == 0x79 && h[7] == 0x70) {
            String brand = new String(h, 8, 4, StandardCharsets.US_ASCII);
            if (brand.equals("heic") || brand.equals("heix") || brand.equals("hevc")
                    || brand.equals("heif") || brand.equals("mif1") || brand.equals("msf1")
                    || brand.equals("avif") || brand.equals("avis")) {
                return "heic";
            }
        }
        return "unknown";
    }

    @Value("${upload.path:./uploads}")
    private String uploadPath;

    @Value("${upload.url-prefix:/uploads}")
    private String urlPrefix;

    private Path resolvedUploadDir;

    /** 列表缩略图目录（uploads/thumbs），原图保持不动 */
    private Path thumbsDir;

    /**
     * 支付证书存储目录：位于 upload.path 的同级 payment-certs 目录，
     * 不在 /uploads/** 静态映射范围内，防止私钥文件被 HTTP 公开访问。
     */
    private Path resolvedCertDir;

    @PostConstruct
    public void init() throws IOException {
        Path dir = Paths.get(uploadPath);
        if (!dir.isAbsolute()) {
            dir = Paths.get(System.getProperty("user.dir")).resolve(uploadPath).normalize();
        }
        this.resolvedUploadDir = dir;
        if (!Files.exists(this.resolvedUploadDir)) {
            Files.createDirectories(this.resolvedUploadDir);
        }
        this.thumbsDir = this.resolvedUploadDir.resolve("thumbs");
        Files.createDirectories(this.thumbsDir);
        // 证书目录 = upload.path 的父目录下 payment-certs（如 /www/wwwroot/nova-key/payment-certs）
        Path parent = this.resolvedUploadDir.getParent();
        this.resolvedCertDir = parent != null
                ? parent.resolve("payment-certs")
                : this.resolvedUploadDir.resolveSibling("payment-certs");
        Files.createDirectories(this.resolvedCertDir);
        log.info("Upload directory resolved to: {}", this.resolvedUploadDir);
        log.info("Payment cert directory resolved to: {}", this.resolvedCertDir);
    }

    @PostMapping("/image")
    public ApiResponse<?> uploadImage(@RequestParam("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "文件不能为空");
        }

        // Content-Type 仅做粗校验（允许 image/*），最终以文件内容识别为准
        String contentType = file.getContentType();
        if (contentType != null && !contentType.toLowerCase().startsWith("image/")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持的图片格式，仅支持 JPG/PNG/GIF/WebP/BMP");
        }

        // 按文件内容识别真实类型（不信任扩展名与 Content-Type，防止伪造文件）
        byte[] header;
        try (InputStream is = file.getInputStream()) {
            header = is.readNBytes(16);
        } catch (IOException e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "读取文件失败");
        }
        String realType = detectImageType(header);
        if ("unknown".equals(realType)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "文件内容不是有效的图片格式，请上传 JPG/PNG/GIF/WebP/BMP 图片");
        }
        if ("heic".equals(realType)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST,
                    "图片为 HEIC/HEIF 格式（iPhone 默认拍摄格式），当前不支持直接上传，"
                            + "请先将图片转换为 JPG/PNG 后再上传（iPhone 设置 → 相机 → 格式 → 兼容性最佳可改为 JPEG）");
        }

        // 以真实类型扩展名保存，避免内容与扩展名不一致导致展示异常
        String filename = UUID.randomUUID() + "." + realType;

        try {
            Path target = resolvedUploadDir.resolve(filename);
            file.transferTo(target.toFile());
            createThumbnail(target, filename, realType);
            log.info("File uploaded: {} ({} bytes)", target, file.getSize());

            String url = urlPrefix + "/" + filename;
            return ApiResponse.success(Map.of("url", url));
        } catch (IOException e) {
            log.error("File upload failed", e);
            throw new BusinessException(ErrorCode.SERVER_ERROR, "文件上传失败");
        }
    }

    /** 列表缩略图：最长边 800px；详情页仍使用原始大图，保证高清 */
    private static final int THUMB_MAX_EDGE = 800;

    /**
     * 原图不做任何压缩（详情页高清展示），额外在 thumbs/ 下生成缩略图供列表/卡片使用。
     * 仅处理 JPEG/PNG；GIF/WebP/SVG 不生成缩略图，前端自动回退原图。
     */
    private void createThumbnail(Path target, String filename, String type) {
        if (!"jpeg".equals(type) && !"png".equals(type)) {
            return;
        }
        try {
            Path thumb = thumbsDir.resolve(filename);
            BufferedImage src = ImageIO.read(target.toFile());
            if (src == null) {
                return;
            }
            int w = src.getWidth();
            int h = src.getHeight();
            double scale = Math.min(1.0, (double) THUMB_MAX_EDGE / Math.max(w, h));
            if (scale >= 1.0) {
                // 原图本身足够小，直接复用，避免列表缩略图 404
                Files.copy(target, thumb, StandardCopyOption.REPLACE_EXISTING);
                return;
            }

            int nw = Math.max(1, (int) Math.round(w * scale));
            int nh = Math.max(1, (int) Math.round(h * scale));
            BufferedImage scaled = new BufferedImage(nw, nh,
                    "png".equals(type) ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB);
            Graphics2D g = scaled.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.drawImage(src, 0, 0, nw, nh, null);
            g.dispose();

            if ("jpeg".equals(type)) {
                writeJpeg(scaled, thumb, 0.85f);
            } else {
                ImageIO.write(scaled, "png", thumb.toFile());
            }
        } catch (Exception e) {
            log.warn("Thumbnail skipped: {} ({})", filename, e.getMessage());
        }
    }

    private void writeJpeg(BufferedImage image, Path out, float quality) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (ImageOutputStream ios = ImageIO.createImageOutputStream(out.toFile())) {
            writer.setOutput(ios);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(quality);
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
    }

    /**
     * 上传视频文件（商品展示视频，支持 MP4/WebM/MOV/AVI 等）。
     */
    @PostMapping("/video")
    public ApiResponse<?> uploadVideo(@RequestParam("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "文件不能为空");
        }

        String contentType = file.getContentType();
        if (contentType != null && !contentType.toLowerCase().startsWith("video/")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "不支持的格式，仅支持视频文件（MP4/WebM/MOV 等）");
        }

        // 限制视频大小 100MB
        long maxVideoSize = 100L * 1024 * 1024;
        if (file.getSize() > maxVideoSize) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "视频文件不能超过 100MB");
        }

        // 从原始文件名提取扩展名，默认 mp4
        String original = file.getOriginalFilename();
        String ext = "mp4";
        if (original != null) {
            int dotIdx = original.lastIndexOf('.');
            if (dotIdx > 0) {
                String origExt = original.substring(dotIdx + 1).toLowerCase();
                if (origExt.matches("mp4|webm|mov|avi|mkv|flv|wmv|m4v")) {
                    ext = origExt;
                }
            }
        }

        String filename = UUID.randomUUID() + "." + ext;
        try {
            Path target = resolvedUploadDir.resolve(filename);
            file.transferTo(target.toFile());
            log.info("Video uploaded: {} ({} bytes)", target, file.getSize());

            String url = urlPrefix + "/" + filename;
            return ApiResponse.success(Map.of("url", url));
        } catch (IOException e) {
            log.error("Video upload failed", e);
            throw new BusinessException(ErrorCode.SERVER_ERROR, "视频上传失败");
        }
    }

    /**
     * 上传微信支付证书文件（apiclient_cert.pem / apiclient_key.pem）。
     *
     * 存储位置：{upload.path 父目录}/payment-certs/（如 /www/wwwroot/nova-key/payment-certs），
     * 该目录不在 /uploads/** 静态映射内，私钥文件不会被 HTTP 公开下载。
     *
     * @return { path: 服务器绝对路径, filename: 原文件名 }
     */
    @PostMapping("/cert")
    public ApiResponse<?> uploadCert(@RequestParam("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "文件不能为空");
        }
        String original = file.getOriginalFilename();
        String filename = original != null ? original.replaceAll(".*[/\\\\]", "") : "";
        String lower = filename.toLowerCase();
        if (!(lower.endsWith(".pem") || lower.endsWith(".key"))) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "仅支持 .pem / .key 格式的证书文件");
        }
        if (!filename.matches("[A-Za-z0-9._-]+")) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "文件名不合法");
        }
        // 校验 PEM 格式头，防止上传任意类型文件
        try (InputStream is = file.getInputStream()) {
            byte[] head = is.readNBytes(64);
            String headStr = new String(head, StandardCharsets.US_ASCII);
            if (!headStr.contains("-----BEGIN")) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "文件内容不是 PEM 格式（缺少 -----BEGIN 头）");
            }
        } catch (BusinessException e) {
            throw e;
        } catch (IOException e) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "读取文件失败");
        }

        try {
            Path target = resolvedCertDir.resolve(filename);
            // 重复上传同名证书时覆盖旧文件（如重新下载证书后更新）
            file.transferTo(target.toFile());
            restrictCertPermissions(target);
            log.info("Cert uploaded: {}", target);
            return ApiResponse.success(Map.of(
                    "path", target.toString(),
                    "filename", filename));
        } catch (IOException e) {
            log.error("Cert upload failed", e);
            throw new BusinessException(ErrorCode.SERVER_ERROR, "证书上传失败");
        }
    }

    /** 私钥文件权限收紧为仅 owner 可读写（Linux 下生效，防止同机其他用户读取） */
    private void restrictCertPermissions(Path target) {
        try {
            Files.setPosixFilePermissions(target,
                    java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException | IOException e) {
            log.warn("Unable to restrict permissions for {}: {}", target, e.getMessage());
        }
    }
}
