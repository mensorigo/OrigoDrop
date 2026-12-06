# OrigoDrop 开发路线图 (Roadmap)

## 已完成（`v1.2.8`+）

- **文件级流式 SHA-256 完整性校验**：发送端在分片泵送时以零内存放大方式流式计算 SHA-256 并在 `FileComplete` 携带；接收端按分片序流式校验，不匹配即中止落盘并标红失败。
- **浏览器存储配额预检**：非 FSA 接收路径在建 Sink 前通过 `navigator.storage.estimate()` 预检剩余可用空间，避免中途 OOM/写满失败。
- **`FileAccept.resumeOffset` 续传协议支持**：发送端支持按 `resumeOffset` 从指定字节偏移续传，失败后保留待发句柄允许重试。
- **可选人工 6 位 SAS 核对模式**：支持通过服务端 `.env` 的 `ENABLE_MANUAL_SAS=true`（或前端 `VITE_ENABLE_MANUAL_SAS=true`）运行时开启，开启后需双方点击确认 6 位校验码一致才解锁进入房间。
- **ServiceWorker 流式下载 `iframe` 生命周期修复**：移除固定 60s 清理定时器，改为在 `close()` 后延迟 2s 清理、`abort()` 立即清理，不再截断慢速大文件下载。

---

## 后续规划（`v2.x`）

1. **多人房间支持**
   - **3~6 人小群模式**：基于两两 Mesh ECDH（复用现有 `EcdhHandshake + SessionCipher`）与 `Map<peerId, PeerLink>`。
   - **几十人以上大群模式**：采用 WSS 群聊 + 端到端加密临时对象存储（S3/R2 自动过期）+ Sender Keys / MLS 群组密钥轮换。
2. **断点续传位图与跨会话恢复**
   - 在 `v2` 线协议中扩展分片级已落盘位图与持久化临时句柄，支持大文件跨断连无缝续传。
3. **依赖与测试覆盖率持续加固**
   - 升级 Go 工具链至 `>= 1.26.11` / `1.27.4+`（修复 GO-2026-6859），升级前端开发依赖（`vitest`/`postcss`/`vite`），补齐协议黄金向量测试与后端 handler/ws 分支覆盖率。
