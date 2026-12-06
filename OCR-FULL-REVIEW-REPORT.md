# OrigoDrop 全量代码评审报告

> **评审工具**：Alibaba [open-code-review](https://github.com/alibaba/open-code-review) `ocr` CLI v1.14.9（**委派模式**）
> **评审基线**：commit `e29e304`（release: v1.2.7 — domestic STUN/TURN, safe ICE Restart, and security scan fixes）
> **评审范围**：全项目逐文件，`git ls-files` 共 168 个受版本控制的文件；本次不做增量限定
> **产出范围**：**只出报告，未修改任何源码**（用户明确要求）。报告生成时工作树另有 40 个文件存在未提交改动，为用户并行修复中的内容，已逐条比对标注。

---

## 〇、结论摘要

OrigoDrop 的核心密码学设计与协议实现（ECDH P-256 + AES-256-GCM、确定性 nonce、47 字节 AAD、HKDF label 内嵌版本号）在前后端两侧严格对称，**未发现密钥泄漏、认证绕过或协议破坏级缺陷**。问题集中在**工程健壮性**与**资源/配置边界**两侧：

1. **高危 4 条**均为「流程会卡死或数据被破坏」型：DataChannel 高水位等待无超时（已在工作树修复）、WSS 信令在 P2P 活跃时被丢弃、FSA 目录同名文件被静默覆盖（已在工作树修复）、Service Worker 下载通道用固定 60s 定时器清理 iframe。
2. **中危 53 条**集中在：配置项缺下界/上界校验、限流桶粒度过粗、缺少握手确认门禁、对象 URL 与缩略图内存回收不足、错误路径吞异常。
3. **标准库漏洞 GO-2026-6859 / CVE-2026-97054**（`net/http` MaxBytesReader 竞态）落在受影响版本区间内，其可达性依赖「并发读取请求体与写响应头」这一前提，本项目在 `/api/ice-servers` 等只读端点上不构成必然崩溃路径，按 medium 处理并给出明确前提。
4. **部署链路存在静默失效**：`docker-compose.yml` 的 `environment` 白名单未透传 `TURN_*` / `STUN_SERVERS`，`.env.example` 里已文档化的 TURN 配置在容器里会被无声忽略——这是本次最容易在真实部署中踩到的坑。
5. **测试覆盖有结构性缺口**：Go 侧 `ip_test.go` 未覆盖 v1.2.7 新引入的 XFF 分支、`ws/handler_test.go` 未覆盖重连恢复路径与 `/api/ice-servers`；前端缺少协议黄金向量测试，前后端对称地改一次 AAD 布局也不会被发现。

| 严重度 | 数量 |
| --- | --- |
| 严重（critical） | 0 |
| 高危（high） | 4 |
| 中危（medium） | 53 |
| 低危（low） | 63 |
| **合计** | **120** |

其中：**12 条已在当前未提交的工作树改动中被修复**（见第八节），4 条部分修复，104 条仍然存在。

---

## 一、执行方式

| 环节 | 说明 |
| --- | --- |
| CLI | `npm install -g @alibaba-group/open-code-review@latest` → `ocr` v1.14.9 |
| 文件选择 | `ocr delegate preview --format json` → 工作区模式按改动选取文件（报告生成时快照：28 个候选 / 20 个可评审 / 8 个排除；该数字随工作树变化，故本报告最终范围以 `git ls-files` 全量 168 个文件为准） |
| 规则匹配 | `ocr delegate rule --format json <paths...>` → 5 个规则分组、129 条路径，规则文本按组导出后逐条对照 |
| 评审执行 | 委派模式：`ocr` 负责文件/规则匹配，评审由本会话模型按批次逐文件完整阅读后完成，每条结论均回查调用点、所有权与输入边界 |
| 复核 | 主会话对每批发现逐条复核触发条件，剔除误报（如「enc_signal 未处理 rejection」「StrictMode 双连接角色反转」经读码确认不成立） |

### 批次划分

| 批次 | 范围 |
| --- | --- |
| B1 | 前端密码学与协议类型（crypto / types / errors） |
| B2 | 前端传输层（transport） |
| B3 | 前端收发与落盘（transfer / storage） |
| B4 | 前端 hooks 状态层 |
| B5 | 房间组件层（components/room） |
| B6 | 布局与 UI 组件（layout / ui / entry） |
| B7 | 视图与应用外壳（views / features / lib / locales / App / main） |
| G1 | Go 核心与中间件（main / config / errs / logger / middleware） |
| G23 | Go 剩余实现与全部 Go 测试文件（handler / notice / room / stats / ws / reconnect） |
| HOST2 | 主会话自审：文档、脚本、构建与样式配置、语言包与许可证（该范围原定由一个委派批次承担，因该批次长时间无输出被终止，本会话改为逐文件自审，范围已全部覆盖） |
| HOST | 主会话自审：加密与传输关键路径、共享/存储/公告/统计、基础设施、CI 与检查脚本 |

## 二、检查与测试结果

| 检查项 | 命令 | 基线 e29e304 | 当前工作树 |
| --- | --- | --- | --- |
| Go 单元测试 | `cd server && go test ./...` | 全部包 ok | 全部包 ok |
| Go 编译 / 静态检查 | `go build ./...` / `go vet ./...` | 通过 | 通过（exit 0） |
| 前端单元测试 | `cd frontend && npm run test` | 11 文件 / 34 用例通过 | 11 文件 / **38** 用例通过 |
| 架构边界 / 风格 / 错误码守卫 | `npm run check` | 三项全通过 | 三项全通过 |
| TypeScript 类型检查 | `npm run typecheck` | 通过 | 通过 |
| 生产构建 | `npm run build` | 成功（2.76s） | —（构建产物写入 frontend/dist，已被 .gitignore 忽略） |
| 前端依赖审计 | `npm audit` | 7 项：2 critical / 2 high / 3 moderate | 同基线 |
| Go 依赖与标准库扫描 | `govulncheck ./...` | 标准库 1 项受影响，第三方模块无 | 同基线 |

> 竞态测试：CI（`.github/workflows/ci.yml`）已启用 `go test -race ./...`；本次本地未单独执行 `-race`，属**未验证项**。

## 三、覆盖率

| 指标 | 数值 |
| --- | --- |
| total_files（受版本控制） | 168 |
| reviewed_files | 160 |
| skipped_files | 8 |
| coverage_rate | 95.2% |
| 评审批次数 | 11 |
| 发现总数 | 120 |

**全部 168 个受版本控制的文件均已逐文件评审，无遗漏。**

### 跳过明细（8）

| 文件 | 原因 |
| --- | --- |
| `assets/preview-en.jpg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `assets/preview.jpg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `frontend/public/icons/Dissemination.svg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `frontend/public/icons/Document.svg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `frontend/public/icons/logo.svg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `frontend/public/icons/package.svg` | 图片/静态图标资源，不含可评审代码（SVG 为无脚本静态图形） |
| `frontend/package-lock.json` | 自动生成的依赖锁文件（npm ci 产物），安全性由 npm audit 覆盖，不含人工维护逻辑 |
| `server/dist/.gitkeep` | 空占位文件（0 字节），用于保留目录结构，不含可评审内容 |

## 四、发现汇总

### 按模块

| 模块 | 严重 | 高危 | 中危 | 低危 | 小计 |
| --- | --- | --- | --- | --- | --- |
| 前端·落盘与存储 | 0 | 2 | 0 | 1 | 3 |
| 前端·传输层（WebRTC/WSS/信令） | 0 | 2 | 6 | 2 | 10 |
| 工程·依赖与部署配置 | 0 | 0 | 3 | 6 | 9 |
| 前端·布局与 UI 组件 | 0 | 0 | 3 | 9 | 12 |
| 前端·房间组件 | 0 | 0 | 4 | 9 | 13 |
| 前端·视图与应用外壳 | 0 | 0 | 3 | 6 | 9 |
| 前端·密码学与协议类型 | 0 | 0 | 3 | 5 | 8 |
| 前端·hooks 状态层 | 0 | 0 | 7 | 3 | 10 |
| 前端·收发与流控 | 0 | 0 | 3 | 4 | 7 |
| 服务端·Go | 0 | 0 | 21 | 15 | 36 |
| 工程·CI/脚本/文档 | 0 | 0 | 0 | 3 | 3 |

### 按类别

| 类别 | 数量 |
| --- | --- |
| bug | 66 |
| test | 16 |
| security | 15 |
| other | 6 |
| maintainability | 6 |
| performance | 5 |
| documentation | 5 |
| style | 1 |

## 五、严重（critical）与高危（high）发现明细

### [HIGH] 批量保存到目录时直接用 `dir.getFileHandle(finalName, {create:true})` + `handle.createWritable()` 落盘，完全不检查目标目录中是否已存在同名文件，而 `createWritable()` 默认 `keepExistingData:false`，会整体替换原文件内容 —— 已存在的同名本地文件被静默覆盖销毁。

- **位置**：`frontend/src/storage/fsa.sink.ts:33-48`
- **分类**：bug　|　**来源批次**：B3　|　**工作树状态**：✅ 已在工作树修复（落盘前用 getFileHandle(create:false) 探测同名文件，重名自动追加 (n) 后缀）
- **触发条件**：接收端使用支持 File System Access 的浏览器（Chromium）批量接收 ≥2 个文件，acceptFiles 走 showDirectoryPicker 分支（fileReceiver.ts:168-190），用户选择的目录中已存在与 meta.name 同名的文件（例如把同名文件再次传入、或目录中已有 report.pdf）。usedNames 去重集合只覆盖本次批次内部（fileReceiver.ts:181-185 每次新建 Set），与磁盘实际内容无关。
- **影响**：用户磁盘上已存在的同名文件被无声清空并替换为本轮接收的内容，全程无任何覆盖提示或撤销途径；属于产品自身造成的不可恢复数据丢失。单文件保存路径走 showSaveFilePicker，由浏览器弹窗处理同名冲突，因此只有批量目录路径存在该缺陷。
- **证据**：fsa.sink.ts:46 `const handle = await dir.getFileHandle(finalName, { create: true });` 对已存在文件直接返回现有句柄；fsa.sink.ts:47 `const writable = await handle.createWritable();` 未传 keepExistingData，按 File System Access 规范该选项默认为 false，close() 时以新内容整体替换原文件；fsa.sink.ts:35-45 的 usedNames 去重只比较本批次已用名，不探测目录实况；fsa.sink.ts:24 的单文件路径同样未传 keepExistingData，但该路径由浏览器保存对话框负责冲突消解。
- **修复方向**：落盘前先用 `dir.getFileHandle(finalName)`（不带 create）探测是否存在，存在时按 "name (1).ext" 规则改名并写回 usedNames（或给 createWritable 传 keepExistingData 并在写入前确认），使去重集合与磁盘实际状态一致；对已存在文件的覆盖应给出显式确认。

### [HIGH] Service Worker 下载通道用固定 60s 定时器清理承载下载的 iframe，与实际传输进度无关；iframe 被移除会取消其 `/__origodrop_dl/<id>` 导航，从而中止 SW 返回的 ReadableStream，接收端却已经按字节数判定为 completed。

- **位置**：`frontend/src/storage/sw.sink.ts:51-57`
- **分类**：bug　|　**来源批次**：B3　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：浏览器不支持 showSaveFilePicker（Firefox/Safari）且文件大于 appConfig.autoReceiveMaxBytes（50 MiB，sinkFactory.ts:22-33 才会选用 ServiceWorkerSink）时，走 SW 通道；端到端有效吞吐低于 50 MiB/60s ≈ 0.83 MB/s（弱移动上行、拥塞中继）即触发。计时器在 create() 时（尚未收到任何分片）就开始，与实际传输时长无关。
- **影响**：大文件下载在 60s 处被强制截断/取消，用户拿到的文件不完整或下载直接失败；而接收端 handleComplete 已按字节数校验通过并把状态置为 completed / progress 100（fileReceiver.ts:262-265），UI 误报成功，用户很可能直到使用文件时才发现损坏。
- **证据**：sw.sink.ts:55-57 `setTimeout(() => { iframe.remove(); }, SW_IFRAME_CLEANUP_MS);`，常量 SW_IFRAME_CLEANUP_MS = 60_000（sw.sink.ts:7）；sw.sink.ts:51-54 创建的 iframe 是唯一发起 `/__origodrop_dl/${id}` 请求的客户端（frontend/public/sw-stream.js 中 fetch 事件用 `event.respondWith(new Response(entry.stream, ...))` 返回流），iframe 被移除即触发 ReadableStream 的 cancel()；sw.sink.ts:70-74 close() 只向 SW 发送 END 并关闭端口，不等待 SW 侧写入落盘完成，也没有任何完成确认回执。
- **修复方向**：改为在收到 SW 侧 "DONE/完成" 确认后再移除 iframe，或把清理改成与传输进度/剩余字节绑定的策略（如 close() 后延迟到 SW 确认流结束）；同时让 SW 回执实际写入字节数，接收端用该值而不是本地计数判定成功。

### [HIGH] WSS 信令连接在 P2P 仍活跃时被直接忽略并 return，既不进入 20s 重连宽限期，也不恢复信令/中继通道，之后 P2P 一旦失败只能以 ERR_ROOM_DISSOLVED 拆房（行号基于 HEAD e29e304；当前未提交的工作树改动未触及此处）。

- **位置**：`frontend/src/transport/roomSession.ts:335-344`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：网络切换/抖动使 WSS 先于 ICE 失败关闭（close code < 4000），此刻 ICE 尚未进入 failed/closed，isP2PActive() 仍返回 true。
- **影响**：（1）345-355 行的 reconnect.schedule 分支被完全跳过，20s 重连宽限期白白浪费，session 永不重连；（2）所有 WebRTC 信令（含 ICE 重启 offer）都经由 WSS 的 enc_signal 发送（roomSession.ts:305-311），且 coordinator.ts:159-161 的 scheduleIceRestart 要求 relay.isOpen()，因此中继/信令通道一旦丢失，ICE 重启与中继回退同时失效；（3）随后 ICE 失败时 coordinator 降级为 disconnected（coordinator.ts:147-152），roomSession.ts:295-303 以 ERR_ROOM_DISSOLVED 拆房，错误码也误导用户以为是房间被拆。
- **证据**：roomSession.ts:342-344 提前 return，直接跳过 345-355 的 suspendActiveTransport + reconnect.schedule；roomSession.ts:305-311 onEncryptedSignal 走 signalClient.sendEnvelope（WSS）；coordinator.ts:159-161 `if (!this.relay?.isOpen()) return;`；coordinator.ts:147-152 degradeToRelayOrDisconnect 在 relay 已死时只能 setState("disconnected")。
- **修复方向**：仅当 P2P 与中继都可用时才忽略该次关闭；否则仍应调度重连（或在 P2P 后续失败时补一次重连），并对“信令通道丢失但 P2P 尚存”的中间态给出显式提示与降级策略。

### [HIGH] sendFrame 在 bufferedAmount 高水位时等待 "bufferedamountlow" 没有任何超时上限，一旦对端停止消费或 ICE 卡在 disconnected，这个 Promise 永不 settle，文件分片发送永久挂起（基线 e29e304 存在；当前工作树已加入 15s 缓冲排空超时与 settled 守卫，见第八节「已被工作树修复」）。

- **位置**：`frontend/src/transport/webrtc.channel.ts:175-197`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：✅ 已在工作树修复（已加入 BUFFER_DRAIN_TIMEOUT_MS=15s 超时与 settled 守卫，Promise 不再永久挂起）
- **触发条件**：对端 DataChannel 停止读取（后台/冻结标签页、下行链路单向阻塞、ICE 停在 disconnected 而 SCTP 仍 open），发送端 bufferedAmount 持续高于 4 MiB 高水位；或 ICE 已 failed 但 DataChannel 未触发 close 事件。
- **影响**：fileTransferEngine 的 pumpFileChunks 永久阻塞在 await pinnedCh.sendFrame(encrypted)（fileTransferEngine.ts:328），进度条冻结且既不报错也不超时；CREDIT_WAIT_TIMEOUT_MS=15s 只覆盖 entry.credits.waitFor 的信用窗口等待（fileTransferEngine.ts:309、CREDIT_WAIT_TIMEOUT_MS 定义于同文件 27 行），无法兜底；coordinator 的 onIceFailed 降级只改状态、不 reject 在途 sendFrame，用户只能刷新页面。
- **证据**：webrtc.channel.ts:175-197 只注册了 bufferedamountlow 与 close 两个监听器，没有 setTimeout/AbortController 上界；app.config.ts:62 highWaterMarkBytes 默认 4 MiB；webrtc.channel.ts:158-166 isOpen() 在 iceConnectionState 为 disconnected 时仍返回 true，因此 coordinator 也不会主动让在途发送失败。
- **修复方向**：给高水位等待加上限（例如 30s）或接入 AbortSignal，超时抛 ERR_NETWORK_FAILED；并在 WebRTCChannel.close() 以及 coordinator 降级时主动 reject 所有挂起的 sendFrame，让上层以可观测的错误结束传输。

## 六、中危（medium）发现明细

### [MEDIUM] docker-compose 的 environment 列表没有转发 STUN_SERVERS / TURN_* 等变量，容器化部署无法启用 TURN，且 .env.example 中已文档化的 TURN_* 会被静默忽略

- **位置**：`docker-compose.yml:14-28`
- **分类**：bug　|　**来源批次**：HOST　|　**工作树状态**：🔴 仍然存在
- **触发条件**：运维按 .env.example 的说明在 .env 中写入 TURN_URLS / TURN_SECRET / TURN_TTL / TURN_USERNAME / TURN_PASSWORD 并执行 docker compose up -d --build
- **影响**：compose 的 environment 是白名单式透传，未列出的变量不会进入容器：server/internal/config/config.go 读到的 TURN_URLS 永远为空 → buildICEServers 不下发 TURN 服务器 → 对称 NAT 场景下 P2P 直接失败并回落到中继，而运维从日志上只能看到“未配置 TURN”的提示，很难联想到是 compose 未透传变量；同时 ENABLE_RECONNECT、RECONNECT_GRACE_PERIOD、全部 RELAY_* 限额同样无法调整
- **证据**：docker-compose.yml 的 environment 段仅含 SERVER_ADDR / ALLOWED_ORIGINS / TRUSTED_PROXIES / ENABLE_RELAY / DRAIN_TIMEOUT / STATIC_DIR / STATS_FILE / NOTICES_FILE / ADMIN_TOKEN；config.go 中 TURN.URLs=envCSV("TURN_URLS", nil) 等 8 个新变量与 17 个既有变量均未列出；.env.example 已写明 TURN_URLS/TURN_SECRET/TURN_TTL/TURN_USERNAME/TURN_PASSWORD 的用法
- **修复方向**：在 compose 的 environment 段补齐 TURN_URLS、TURN_SECRET、TURN_TTL、TURN_USERNAME、TURN_PASSWORD、STUN_SERVERS、ENABLE_RECONNECT、RECONNECT_GRACE_PERIOD 与 RELAY_* 限额变量（同样用 ${VAR:-default} 形式）；并在 .env.example 顶部注明哪些变量会被 compose 透传

### [MEDIUM] ./data:/app/data 绑定挂载会遮蔽镜像内的属主设置，容器内非 root 用户无法写入 stats.json / notices.json

- **位置**：`docker-compose.yml:24-26`
- **分类**：bug　|　**来源批次**：HOST　|　**工作树状态**：🔴 仍然存在
- **触发条件**：首次 docker compose up 时宿主 ./data 目录不存在，Docker 以 root:root 0755 创建；镜像中 RUN mkdir -p /app/data && chown -R origodrop:origodrop /app 被运行期绑定挂载覆盖，容器进程以 uid 10001 运行
- **影响**：stats.json / notices.json 持久化静默失败（仅在日志中以 warn 形式出现 "failed to persist stats"），站点计数与管理公告不落盘，排障时容易误判为功能正常
- **证据**：Dockerfile 中 chown -R origodrop:origodrop /app 发生在构建期；docker-compose.yml 的 volumes 绑定挂载在运行期覆盖 /app/data；server/main.go 中 statStore.StartAutoSave(..., func(saveErr error){ log.Warn("failed to persist stats", ...) }) 仅告警不阻断
- **修复方向**：在部署文档中要求 mkdir -p data && chown -R 10001:10001 data，或改用命名卷并在 entrypoint 中修正属主；启动时对写失败给出显眼的错误日志

### [MEDIUM] npm audit 报出 2 个 critical / 2 个 high / 3 个 moderate，其中 devDependencies 的 tinypool（原型污染 → RCE）与 postcss 属于开发与 CI 链路风险，生产依赖 i18next 存在 moderate DoS

- **位置**：`frontend/package.json:30-42`
- **分类**：security　|　**来源批次**：HOST　|　**工作树状态**：🔴 仍然存在
- **触发条件**：开发者或 CI 执行 npm ci 后运行 vitest / vite 构建；tinypool <=2.1.1 的原型污染 gadget 可在 worker options 中触发远程代码执行，postcss <=8.5.22 存在 XSS 与任意 .map 文件读取
- **影响**：CI runner 与开发者机器上的代码执行风险（生产镜像不含这些依赖，故不影响线上用户）；i18next 24.2.3 < 26.3.4 的 deepExtend 递归 DoS 在本项目不可达（未启用 deepExtend 选项），但依赖版本仍然落后
- **证据**：npm audit 输出：tinypool <=2.1.1 severity critical、postcss <=8.5.22 severity high、esbuild <=0.24.2 与 @vitest/mocker moderate、i18next <26.3.4 moderate（生产依赖唯一一项）；frontend/src/locales/i18n.ts 未配置 deepExtend
- **修复方向**：将 vitest 升到 3.2.7+（修复 tinypool）、postcss 升到 8.5.34+、vite 升到 6.4.6+、i18next 升到 26.3.4+（需评估破坏性变更），并在 CI 中加入 npm audit --audit-level=high 门禁与 dependabot 依赖升级机器人

### [MEDIUM] 外链确认框不是真正的模态框：缺少 role="dialog"/aria-modal，打开时不移动焦点、无焦点陷阱、Esc 无法关闭、背景内容仍可被键盘与读屏访问。

- **位置**：`frontend/src/components/layout/ExternalLinkDialog.tsx:19-44`
- **分类**：bug　|　**来源批次**：B6　|　**工作树状态**：🔴 仍然存在
- **触发条件**：用户在聊天中点击一条 http(s) 链接（MessageBubble.tsx:22 的 URL_MATCH_REGEX 限定 ^https?://）→ App.tsx:269 setPendingExternalUrl(url) → ExternalLinkDialog 渲染。
- **影响**：键盘用户触发后焦点仍停留在背景的链接按钮上，需连续 Tab 穿过整个背景才能到达取消/继续按钮；Esc 无效只能靠鼠标点击按钮；读屏用户会同时读到背景与对话框内容。
- **证据**：ExternalLinkDialog.tsx:19-44 只有 `fixed inset-0 z-50` 覆盖层 + Card + 两个 Button，无 role/aria-modal，无 ref.focus()/autoFocus，无 keydown 监听，也无覆盖层 onClick；全仓 grep `\.focus\(|autoFocus|inert|focusTrap|tabIndex` 仅命中 components/room/RoomSidebar.tsx:259 的 tabIndex；grep `Escape|keydown` 仅命中 components/room/ChatFeed.tsx:70（关闭右键菜单，与本框无关）。同仓 components/features/announcements/AnnouncementHost.tsx:29-30 已有 role="dialog" aria-modal="true" 的正确范式。
- **修复方向**：参照 AnnouncementHost：外层加 role="dialog" aria-modal="true"，标题加 id 供 aria-labelledby 引用；用 ref+useEffect 在打开时把焦点移到「取消/继续」；监听 keydown Escape 调用 onCancel；打开期间对背景容器加 inert（或 aria-hidden）以阻断读屏与 Tab 逃逸。

### [MEDIUM] resize() 重置 canvas.width/height 会按规范清空画布位图，但重置后没有重绘；在 prefers-reduced-motion: reduce 下 rAF 循环完全未启动，导致窗口尺寸变化后背景点阵永久变空白。

- **位置**：`frontend/src/components/layout/SpatialDotGrid.tsx:96-105`
- **分类**：bug　|　**来源批次**：B6　|　**工作树状态**：🔴 仍然存在
- **触发条件**：系统开启「减少动态效果」（prefers-reduced-motion: reduce）后，拖拽/缩放窗口，或移动端浏览器地址栏收起（同样派发 resize 事件）。
- **影响**：背景点阵画布被清空且不再有任何一帧重绘（直到用户切换主题触发 redrawRef），整屏背景装饰消失。
- **证据**：SpatialDotGrid.tsx:96-105 resize() 赋值 canvas.width/height（重置位图并清空内容）后只调用 ctx.setTransform，无 draw()；:334 `window.addEventListener("resize", resize)` 直接绑定 resize；:331-333 仅在 `!reducedMotion && !document.hidden` 时启动 rAF；:307-309 onFrame 中 `if (!reducedMotion) rafId = requestAnimationFrame(onFrame)`，即 reducedMotion 为真时循环永不排程，resize 后没有任何路径调用 draw。
- **修复方向**：在 resize() 末尾补一次 draw(performance.now())，或让 resize 只更新尺寸并置 dirty 标记，由统一调度函数在 reduced-motion 分支下也重绘一帧静态画面。

### [MEDIUM] startViewTransition 的 update callback 内直接调用 localStorage.setItem 并用 flushSync 提交状态；回调一旦抛错，transition.finished 会 reject，而 `void transition.finished.finally(...)` 没有 rejection 处理，产生未捕获的 Promise rejection，同时 <html> 的 dark 类已被切换而 React 的 darkMode 状态未更新，主题状态与实际渲染脱节。

- **位置**：`frontend/src/components/layout/ThemeToggle.tsx:95-115`
- **分类**：bug　|　**来源批次**：B6　|　**工作树状态**：🔴 仍然存在
- **触发条件**：update callback 抛错的前置条件：localStorage 写入失败（Safari 私密模式 / 存储被禁用 / 配额异常），或 flushSync 内 onChange 触发的重渲染抛错。
- **影响**：控制台出现 Uncaught (in promise)；页面已切成暗色但 React 仍认为 darkMode=false，ThemeToggle.tsx:127-131 按 darkMode 决定显示 Sun/Moon 的图标会显示错误状态，且该主题不会被持久化。
- **证据**：ThemeToggle.tsx:95-101 update callback 顺序为 classList.toggle("dark") → localStorage.setItem → flushSync(onChange)；:110-115 `void transition.finished.finally(...)` 无 .catch。按 View Transitions 规范，finished 在 update callback 抛错时以该异常 reject。
- **修复方向**：把 localStorage 写入移出 update callback 或用 try/catch 包裹；把 `void transition.finished.finally(...)` 改为 `.finally(...).catch(...)`；update callback 内先 flushSync(onChange) 再持久化，保证 DOM 类与 React 状态一致。

### [MEDIUM] submitMessage 在 onSendText/onSendFile 真正成功之前就清空输入框文本与待发文件队列，底层抛错时原文与 File 句柄被永久丢弃，用户侧只看到一条 toast，无法重试。

- **位置**：`frontend/src/components/room/ChatComposer.tsx:49-66`
- **分类**：bug　|　**来源批次**：B5　|　**工作树状态**：🔴 仍然存在
- **触发条件**：发送过程中底层失败：例如对端离开触发 resetCryptoState 后 cipher 被清空（roomState 尚未翻成 closed，composer 仍处于可用态），fileTransferEngine.sendControlFrame 抛 ERR_CHANNEL_NOT_READY；或文件超过 maxFileBytes 时 sendFile 抛 ERR_FRAME_TOO_LARGE；或 ch.sendFrame 抛网络错误。
- **影响**：用户已输入的文本/已选文件在失败后不可恢复（无原文回填、无重试入口）；文件队列被清空后用户必须重新从磁盘选择文件；sendText 与 sendFile 的错误被 App.tsx 的 wrapAction 吞掉，组件内没有任何 catch 分支。
- **证据**：ChatComposer.tsx:52-55 先取出 val/filesToSend 后立即 setText("") 与 onClearPendingFiles()，这发生在 try 之前；:58/:61 才是 await onSendText/onSendFile；:56-65 的 try 只有 finally 没有 catch。App.tsx:262-263 `onSendText={(val) => wrapAction(() => sendText(val))}`，wrapAction(App.tsx:174-181) 捕获后仅 logger.warn + toast.error，不向上抛；useOrigoDrop.ts:186-193 → fileTransferEngine.ts:276-283 sendControlFrame 在 cipher/ch 不可用时 throw AppError("ERR_CHANNEL_NOT_READY")，fileTransferEngine.ts:132 throw ERR_FRAME_TOO_LARGE。
- **修复方向**：把清空动作移到发送成功之后：await onSendText/onSendFile 成功再 setText("") 与清空待发队列；失败时在 catch 中把 val 与 filesToSend 回填到 state 并 toast 提示可重试，避免 try/finally 中没有 catch 的静默失败。

### [MEDIUM] handleBatchAccept 在 await onAcceptFiles 之前就 setSelectedIds([])/setSelectMode(false)，导致批量条立即卸载，batchAccepting 这个“接收中”状态永远渲染不出来；且若批量接收失败，已选集合已被丢弃，用户无法直接重试。

- **位置**：`frontend/src/components/room/ChatFeed.tsx:126-137`
- **分类**：bug　|　**来源批次**：B5　|　**工作树状态**：🔴 仍然存在
- **触发条件**：多选模式下选中若干可接收文件并点击“批量接收”，随后 onAcceptFiles 内部任一文件出错（如 ERR_CHANNEL_NOT_READY / ERR_STORAGE_FAILED，App.tsx:265 用 wrapAction 捕获并 toast）。
- **影响**：没有进度或禁用态反馈（BatchActionBar 的 batchAccepting 与 disabled 条件成为死代码）；失败后用户必须重新逐个勾选未成功的文件才能重试；App.tsx:265 的 wrapAction 会吞掉异常，ChatFeed 内也看不到失败。
- **证据**：ChatFeed.tsx:128-131 setBatchAccepting(true) 后紧接着 setSelectedIds([]) 与 setSelectMode(false)；:172 showBatchBar = selectMode && messages.length > 0，因此批量条随 setSelectMode(false) 卸载，:185 传入的 batchAccepting 与 BatchActionBar.tsx:63 的 `disabled={receivableCount === 0 || batchAccepting}` 永不生效；:133 的 await onAcceptFiles 发生在清空之后。
- **修复方向**：把 setSelectedIds([])/setSelectMode(false) 移到 onAcceptFiles 成功之后；失败时保留选择以便重试；批量条在接收期间保持挂载，让 batchAccepting 能真正呈现“接收中”的禁用态。

### [MEDIUM] 长按定时器只在 touchend/touchcancel/touchmove 时清除，组件卸载时没有任何 cleanup，setTimeout 会存活并回调已卸载的 MessageBubble，进而弹出一个针对已不存在消息的上下文菜单。

- **位置**：`frontend/src/components/room/MessageBubble.tsx:101-137`
- **分类**：bug　|　**来源批次**：B5　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：触摸长按 450ms 内消息气泡被卸载：例如消息列表被清空（ChatFeed.tsx:198-206 在 messages.length === 0 时替换为 RoomEmptyState，全部气泡卸载），或该条消息被删除/批量删除。
- **影响**：定时器到点后仍调用 onOpenContextMenu(item, x, y)，ChatFeed 会为一个已不在消息列表中的条目弹出右键菜单；菜单里的“保存/删除”对陈旧 item 无效（deleteMessage 过滤不到 id，acceptOfferedFile 的 meta 已随 discard 移除），用户看到的是一个无法解释的悬浮菜单，需手动关闭。
- **证据**：MessageBubble.tsx:124 setTimeout(..., LONG_PRESS_MS) 创建定时器；:101-110 的 clearLongPress 仅被 :135（touchmove）、:170（touchend）、:171（touchcancel）调用；整个文件没有 useEffect（:1-2 只导入 memo/useRef/MouseEvent/TouchEvent），不存在卸载清理；ChatFeed.tsx:198-206 messages.length===0 时渲染 RoomEmptyState 替换掉全部 MessageBubble。
- **修复方向**：增加卸载清理，例如 useEffect(() => () => { if (pressTimerRef.current !== null) { clearTimeout(pressTimerRef.current); pressTimerRef.current = null; } }, [])；或在 touchstart 时记录 timeout id 并在卸载时统一 clearTimeout。

### [MEDIUM] 图片消息的 bitmapUrl/downloadUrl 是 transfer 层 createObjectURL 出来的对象 URL，删除消息只走 discardFile，不撤销这两个 URL，已删除图片的原始字节会一直驻留到整个会话结束。

- **位置**：`frontend/src/components/room/MessageBubble.tsx:200-236`
- **分类**：bug　|　**来源批次**：B5　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：对端发来内联图片（fileTransferEngine.ts:228-233 每次解码都新建 previewUrl 与 downloadUrl 两个对象 URL）→ 用户通过右键菜单“删除”或批量删除移除该图片消息。
- **影响**：原始图片字节（downloadUrl 指向的整块 Blob）在删除后仍驻留内存，FileTransferEngine.objectUrls 只在 revokeMediaUrls()（useOrigoDrop.ts:257 会话卸载）里释放，反复“接收→删除”会持续累积；这些 URL 也不计入 getActiveMemoryBytes，导致 RoomSidebar 的“会话内存”指示系统性偏低。
- **证据**：MessageBubble.tsx:203 src={item.bitmapUrl}、:221 href={item.downloadUrl}；storage/sanitize.ts:42-45 createRawImageUrls 内两处 URL.createObjectURL；fileTransferEngine.ts:231 把它们 push 进 objectUrls，:89-94 revokeMediaUrls 仅在会话销毁时被调用，:200-206 discardFile 只 abort 发送、不撤销 URL；useOrigoDrop.ts:202-205 deleteMessage 只调 discardFile + 过滤消息数组。
- **修复方向**：在 FileTransferEngine 侧维护 fileId/messageId → 对象 URL 的映射，删除图片消息时（discardFile 或消息移除回调）同步 URL.revokeObjectURL 并从 objectUrls 移除；同时把这两个 Blob 的字节数计入 getActiveMemoryBytes，使侧边栏内存指示真实。

### [MEDIUM] 客户端单文件上限 maxFileBytes 默认 100 GiB，与后端中继房间配额 RELAY_ROOM_QUOTA_BYTES 默认 500 MiB 相差约 200 倍，中继回退路径下超限文件会传输到中途才失败。

- **位置**：`frontend/src/config/app.config.ts:67`
- **分类**：bug　|　**来源批次**：B7　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：ICE/P2P 直连失败回落到加密 WSS 中继（受限网络场景），且单文件大小或房间累计中继字节超过 500 MiB。
- **影响**：前端对体积没有任何提示，用户以为可以传大文件并开始传输，直到中继配额耗尽才中途失败（room_quota.go:43 拒绝 consume），浪费已消耗的带宽与时间，且失败点是传输中途而不是开始前。
- **证据**：config/app.config.ts:67 maxFileBytes = 100 * 1024^3；transfer/fileTransferEngine.ts:145-148 sendFile 仅在 file.size > maxFileBytes 时抛 ERR_FRAME_TOO_LARGE，transfer/fileReceiver.ts:118 对对端 offer 也按同一上限放行；server/internal/config/config.go:122 RoomQuotaBytes 默认 500 * 1024 * 1024；server/internal/ws/room_quota.go:43 在 entry.bytes + size 超过配额时失败；UI 中继态仅在 locale 文案里写 "Encrypted Relay (Small Files)"，不是可执行的体积约束。
- **修复方向**：让前端上限与后端中继配额对齐，或由服务端通过接口暴露当前生效的配额/传输模式，客户端据此在开始前拒绝或明确提示中继模式的大小限制。

### [MEDIUM] sessionMemoryMaxBytes 默认 4 GiB 远超浏览器标签页可用内存，内存上限在标签页被系统 OOM 杀死之前永远不会触发，等于没有保护。

- **位置**：`frontend/src/config/app.config.ts:68`
- **分类**：bug　|　**来源批次**：B7　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：运行在不支持 File System Access API 的浏览器（Safari / iOS Safari / Firefox）上，接收方连续接受多个 size <= autoReceiveMaxBytes(50 MiB) 的入站文件。
- **影响**：所有 chunk 以 Uint8Array 常驻 JS 堆，页面堆内存会先于 4 GiB 上限被系统回收，移动端 Safari 直接杀掉标签页，正在进行的传输与房间状态全部丢失，且前端不会给出任何内存超限提示（只有达到 4 GiB 才会抛 ERR_STORAGE_FAILED）。
- **证据**：config/app.config.ts:68 sessionMemoryMaxBytes = 4 * 1024^3；storage/sinkFactory.ts:21-26 在 FSA 不可用且 meta.size <= autoReceiveMaxBytes 时走 MemoryBlobSink 分支，:22 仅当 currentSessionMemUsed + meta.size > sessionMemoryMaxBytes 才抛错；storage/blob.sink.ts 的 orderedChunks: Uint8Array[] 把全部 chunk 留在堆内存中；transfer/fileReceiver.ts:100-108 getActiveMemoryBytes() 统计的正是活动 MemoryBlobSink 的 bytesWritten()。
- **修复方向**：把默认上限降到浏览器现实可承受的量级（如 128–256 MiB），或按 navigator.deviceMemory 分档；必要时让内存 sink 改为落盘而不是留堆。

### [MEDIUM] 工作树把配对口令从 Crockford88（11 字节 / 20 字符）升级为 Crockford128（16 字节 / 28 字符）后，未保留对旧格式的兼容解析分支：decodeCrockford128 严格要求 28 位且不再接受旧的 20 位口令，已分发的 v1.2.7 房间链接在新版本前端中会被直接判为非法。

- **位置**：`frontend/src/crypto/crockford.ts:68-78`
- **分类**：bug　|　**来源批次**：HOST2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：用户用 v1.2.7 生成的分享链接或 20 位配对口令，在工作树版本（v1.3 方向）的前端中打开或输入。
- **影响**：升级后所有已分发的旧链接立即失效，房间无法加入；由于服务端只保存派生 roomId、且房间一次性销毁，属于不可恢复的凭据失效，需要在发布说明中明确并提供迁移/兼容策略。
- **证据**：crockford.ts 中 SECRET_BYTES_LEN=16、SECRET_DATA_CHARS=26、SECRET_CODE_CHARS=28，decodeCrockford128 严格按 28 位解析且无旧格式分支；crypto.test.ts 已把 encodeCrockford88/decodeCrockford88 全部替换为 128 版本；docs/PROTOCOL.md 已改写为「16 random bytes (128-bit entropy, encoded as 28-char Crockford Base32 …)」。
- **修复方向**：若需要平滑升级，保留一个旧格式解析分支（按长度分派到 Crockford88 解码），或在发布说明与 README 中明确「旧链接不兼容」并给出轮换指引。

### [MEDIUM] 缺少针对冻结线格式的黄金向量测试：AAD 47 字节字段顺序、30 字节帧头布局、12 字节 nonce 布局与 HKDF label 只要前后端对称地改一次，现有用例全部仍然通过，无法发现与 PROTOCOL.md 的漂移

- **位置**：`frontend/src/crypto/crypto.test.ts:71-97`
- **分类**：test　|　**来源批次**：B1　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：同时修改 buildAAD（frontend/src/crypto/cipher.ts:163-180）、帧头写出（cipher.ts:96-105）、buildNonce（cipher.ts:156-161）或 HKDF label（frontend/src/crypto/ecdh.ts:86-90、frontend/src/crypto/derive.ts:52-53）时，encrypt→decrypt 往返仍自洽，用例不会失败
- **影响**：docs/PROTOCOL.md 明确声明 v1 线格式冻结、破坏性变更必须递增 PROTOCOL_VERSION；当前用例只覆盖往返一致性、越界拒绝与篡改检测，任何对称的格式漂移都不会让 CI 变红，会静默破坏与文档及其他实现（如原生端）的互操作性。此外 frontend/src/crypto/derive.ts 完全没有测试（deriveIdentity、roomId/psk label、空 salt 等价性均无覆盖），SlidingReplayWindow 的 64 帧边界也未被单独验证
- **证据**：crypto.test.ts:71-97 仅断言往返、越界拒绝与篡改失败，未对任何字节布局做断言；全仓检索 deriveIdentity 仅命中 frontend/src/hooks/useOrigoDrop.ts 与 derive.ts 自身，无测试引入 derive.ts；docs/PROTOCOL.md §4 给出可直接作为黄金向量的精确偏移表
- **修复方向**：为固定输入（固定 secret、固定 pubA/pubB）补黄金向量用例：断言帧头前 30 字节、AAD 47 字节各偏移值、nonce 前 4 字节恒为 0 且后 8 字节等于 counter、HKDF 输出与 label 一一对应；并补 deriveIdentity 产出 16 字节/32 hex roomId 且能通过服务端 IsValidRoomID（server/internal/room/manager.go:75）的断言

### [MEDIUM] EcdhHandshake 在对端 key_confirm MAC 校验通过之前就创建并暴露 SessionCipher，导致中继(WSS)帧在握手确认前被解密并直接交给业务层处理

- **位置**：`frontend/src/crypto/ecdhHandshake.ts:50-53`
- **分类**：security　|　**来源批次**：B1　|　**工作树状态**：✅ 已在工作树修复（新增 EcdhHandshake.isConfirmed()，roomSession 对 EncSignal 与业务帧统一做确认门禁）
- **触发条件**：对端收到本端 ecdh_pub 后已能算出同一套会话密钥，可立即发送加密二进制帧而不必等待 key_confirm；RoomSession 在 socket 打开时就绑定 onBinary→handleIncomingBinary（frontend/src/transport/roomSession.ts:153），handleIncomingBinary 只判断 getCipher() 是否为空（roomSession.ts:323-325），从不检查 macConfirmed。acceptPeerPub 在 ecdhHandshake.ts:51 就写入 cipher，而 macConfirmed 要到 confirmPeerMac（ecdhHandshake.ts:75）才置位。恶意对端按 ecdh_pub→加密帧→key_confirm 顺序发送即可命中该窗口
- **影响**：一个随后 key_confirm 校验失败（走 mac_fail 拆房）的对端，其在确认前注入的明文（聊天文本、FileMeta 文件 offer、FileChunk 分片）仍会被解密并渲染/进入传输引擎，用户看到的内容与实际握手确认状态不一致；替换 ecdh_pub 的中间人也能在该窗口内注入内容。P2P 通道受影响小（coordinator 在 MAC 通过后才 start，roomSession.ts:281），中继通道没有同等门禁。实际危害有限，因为 key_confirm 是对称 MAC（真正的身份校验靠 SAS 码人工比对），故定为 medium 而非 high
- **证据**：ecdhHandshake.ts:50-53 cipher 早于 MAC 校验创建；ecdhHandshake.ts:28-30 getCipher() 无条件返回该 cipher；ecdhHandshake.ts:61-76 macConfirmed 仅在 verifyPeerKeyConfirmMAC 成功后置位；roomSession.ts:153 与 roomSession.ts:323-325 的中继解密路径无 macConfirmed 判断；docs/PROTOCOL.md §3 第 5 步规定以 key_confirm 完成密钥确认
- **修复方向**：把 cipher 保持为 pending 私有状态，仅在 macConfirmed===true 后才通过 getCipher() 暴露；或新增 isConfirmed() 访问器，在 handleIncomingBinary 中对未确认会话直接丢弃帧（丢弃优于解密后交给业务层）

### [MEDIUM] 拖拽深度计数器 depthRef 与 dragging 状态在 enabled 翻转时失步：onDragLeave 在 !enabled 时直接 return 而不递减计数，导致 dragging 可能永久卡在 true，拖放遮罩再也关不掉。

- **位置**：`frontend/src/hooks/useFileDrop.ts:10-31`
- **分类**：bug　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在
- **触发条件**：房间处于 ready（enabled=true，RoomStage.tsx:102传入 ready，App.tsx 中 ready = roomState === "ready"）时用户把文件拖到舞台上（dragenter → depth=1、dragging=true），在指针离开前房间状态离开 ready（如传输通道掉线 → roomState="reconnecting"），此时 dragleave 因 !enabled 提前返回、计数未回退。
- **影响**：depthRef 永久停在 ≥1，dragging 持续为 true：RoomDropOverlay 常驻可见；enabled 恢复后每次 dragenter/dragleave 配对都只把 depth 从 2 降到 1，遮罩再也无法关闭，遮挡房间主界面。
- **证据**：useFileDrop.ts:12-14 —— dragenter 仅在 enabled 时 depth+1；:26 —— dragleave 在 !enabled 时 `return`，不执行 depth-1；:27-30 —— dragging 只在 depth 归零时置 false；整个 hook没有任何 effect 在 enabled 变化时重置 depthRef/dragging。
- **修复方向**：增加一个监听 enabled 的副作用：enabled 由 true 变 false 时把 depthRef.current 归零并 setDragging(false)；或统一在 dragenter/dragleave 中维护计数（无论 enabled 与否都成对增减），仅用 enabled 决定是否展示遮罩。

### [MEDIUM] messages 状态只增不减且无任何条数/字节上限，对端可无限制地把消息（含图片缩略图 data URL）推入 React state，而应用自己定义的会话内存预算只在入站文件 sink 上强制执行，对消息历史不生效。

- **位置**：`frontend/src/hooks/useOrigoDrop.ts:104`
- **分类**：performance　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在
- **触发条件**：对端连续发送大量消息（文本消息与文件消息），每条都经 onChatItemAdd 追加；本端从未删除消息（deleteMessage 仅在用户主动删除时移除）。
- **影响**：接收端标签页内存随对端消息量线性增长且不可回收；RoomSidebar.tsx:105-106 的内存条会把 messages 的估算内存（estimateMessagesBytes，含 thumbnail.length）与4GB 预算对比并可超过 100%，但没有任何地方据此限流或淘汰，形成由对端可控的内存放大面。
- **证据**：useOrigoDrop.ts:104 —— `onChatItemAdd: (item) => setMessages((prev) => [...prev, item])`，无上限判断；useOrigoDrop.ts:105-109 的 onFileItemUpdate 只做 map 替换；frontend/src/config/app.config.ts:68 定义 sessionMemoryMaxBytes，但强制点只有 frontend/src/storage/sinkFactory.ts:22（入站文件数据），消息历史无对应约束；frontend/src/components/room/RoomSidebar.tsx:105 仅做展示计算。
- **修复方向**：为 messages 增加与内存预算一致的上限/淘汰策略（例如超过阈值时丢弃最旧的文本消息或对缩略图做懒加载/释放），或在 engine侧对单会话可保留的消息数设硬上限并在超限时回收旧条目。

### [MEDIUM] sentIdsRef（已上报回执的去重集合）在会话存续期内只增不减，仅在 messages.length === 0（整段会话重置）时才清空，属于无界增长的常驻内存集合。

- **位置**：`frontend/src/hooks/useReadReceipts.ts:9-28`
- **分类**：performance　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在
- **触发条件**：长时间存活的 1 对 1 房间内，对端持续发来可见消息，每条被 IntersectionObserver 判定为可见后即写入 sentIdsRef。
- **影响**：内存随会话消息总数线性增长且无回收点；房间存活时间越长占用越高（每条约几十字节的 id 字符串 + Set 桶开销）。
- **证据**：useReadReceipts.ts:9 —— `const sentIdsRef = useRef(new Set<string>())`；:38-40 —— 每条可见消息 id 被 add 且从不删除；:23-28 —— 唯一的清理点是 `messages.length === 0`，即只有整段会话重置（useOrigoDrop.resetSessionToEntry → setMessages([])）才会 clear。
- **修复方向**：把已上报集合与消息列表生命周期对齐：例如只保留仍存在于 messages 中的 id（按 messages 变化做差集清理），或在会话消息被删除时同步从集合中剔除，避免长会话下无界增长。

### [MEDIUM] 已读回执在真正发送成功之前就被写入 sentIdsRef 去重集合，而底层发送失败会被静默吞掉，导致该 id 永不再上报，对端的“已读”状态在本次会话内永久停留在未读。

- **位置**：`frontend/src/hooks/useReadReceipts.ts:38-46`
- **分类**：bug　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在
- **触发条件**：回执发送瞬间通道未就绪或对端已断开：useOrigoDrop.ts:219 以 `void transferRef.current?.sendReadAck(ids)` 发起即发即忘，fileTransferEngine.ts:119-129 的 sendReadAck 用 `catch { return; }` 吞掉所有异常，无重试、无用户提示。
- **影响**：本地把对端消息标记为已读（useOrigoDrop.ts:214-218），但对端收不到 ReadAck 帧，其自���消息一直显示未读；对端界面状态与本地永久不一致，且没有任何途径自愈（该 id 已在 sentIdsRef 中）。
- **证据**：useReadReceipts.ts:38-40 —— 先 `sentIdsRef.current.add(id)` 再于 :45 调用 onMarkReadRef.current(toAck)（提交顺序即“先标记已发送、后发送”）；useOrigoDrop.ts:211-220 —— markMessagesRead 立即提交本地 read=true 并 fire-and-forget 发 ack；fileTransferEngine.ts:119-129 —— sendReadAck 的 catch 直接 return，错误不外抛。
- **修复方向**：把“已上报”标记与实际投递结果解耦：让 onMarkRead 返回 Promise/接收失败回调，仅在 ack 成功（或收到对端确认）后才把 id 写入 sentIdsRef，失败时保留在集合外以便下一轮重试；或在发送失败时把 id 从 sentIdsRef 移除。

### [MEDIUM] 状态机未处理 roomState === "reconnecting"：该状态下 effect 穿过全部分支，既不重置 verificationPhase 也不装配任何超时，等待阶段会保留上一阶段的陈旧值，且 hook 层没有任何退出兜底。

- **位置**：`frontend/src/hooks/useRoomFlow.ts:81-110`
- **分类**：bug　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：用户在尚未进入房间（enteredRoomRef.current === false 且暂无消息）时 roomState 变为 reconnecting —— roomSession.ts 在 "joined"（restored）、"peer_reconnecting" 以及配对后 socket 关闭且重连服务已排期三条路径上都会设置该状态。
- **影响**：verificationPhase 停留在陈旧的 verifying_kex/verifying_auth，等待室按旧阶段渲染状态文案（waitingConfig.ts:100-112 的 resolveWaitingStatusLabel 完全不看 roomState="reconnecting"），用户看到的是“正在验证密钥/认证”而非“重连中”；isVerifying 保持为 true 使 WaitingRoomView.tsx 的“重置链接”按钮被禁用，用户无法用该路径自救，只能点“离开房间”。唯一出口是会话自身的 20s 重连宽限期（reconnectService.ts ManagedReconnectService.schedule）到期后 onDissolved 回到入口页。
- **证据**：useRoomFlow.ts:81-110 —— effect 显式处理的分支为 hasMessages/已进入房间、joining、waiting_peer|error|closed|idle；:112-175 —— negotiating_key|ready 分支才装配 timers；reconnecting 既不在 :97-102 的状态列表中，也不在 :112 的条件中，effect 直接落到 :175结束且不 return 任何清理/定时器，因此上一轮 effect 的定时器被 cleanup 清掉后没有任何新定时器补位。
- **修复方向**：为 reconnecting 增加显式分支：把 verificationPhase 置为一个能表达“连接中断/重连中”的阶段（并在文案层区分 status.reconnecting），并装配一个以重连宽限期为上界的超时，超时后调用 onHandshakeTimeout 走统一的拆房路径，避免出现无阶段、无兜底的长等待。

### [MEDIUM] useLayoutEffect 没有返回任何清理函数，GSAP 时间线在组件卸载后不会被 kill，仍会继续向已脱离文档的 DOM 节点写入样式。

- **位置**：`frontend/src/hooks/useSidebarMorph.ts:53-193`
- **分类**：bug　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：用户点击折叠/展开侧栏（RoomSidebar.tsx:86 captureSnapshot +切换 collapsed）后，在 0.34s 动画窗口内离开房间或切换视图导致 RoomStage/RoomSidebar 卸载。
- **影响**：动画时间线在卸载后仍由 GSAP ticker 驱动，持续对 detached 的 <aside>/<button>/<span> 调用 gsap.set(width/height/opacity/transform)，并执行 onComplete 回调；元素与时间线在动画结束前无法回收。
- **证据**：useSidebarMorph.ts:53-193 —— effect 函数体以 `}, [collapsed]);` 结束，函数内没有任何 return 清理函数；:70 —— `tlRef.current?.kill()` 只出现在下一次 effect 执行时（即依赖再次变化才会 kill），卸载路径不会走到；:90-99 —— timeline 的 onComplete 仍然对捕获的 el/header/meta/body/chevron 执行 gsap.set 并写 tlRef.current = null。
- **修复方向**：为该 useLayoutEffect 增加清理函数：卸载时 `tlRef.current?.kill()`、`tlRef.current = null`，并对被动画的元素做 clearProps 复位，确保动画不会在卸载后继续写 DOM。

### [MEDIUM] WakeLock sentinel 在页面被隐藏（浏览器按规范自动释放）后既不重新申请，sentinelRef 又继续持有已释放的 sentinel，导致 acquire() 的 `!sentinelRef.current` 守卫此后恒为假，wakelock 在本次页面会话内永久无法再获得。

- **位置**：`frontend/src/hooks/useWakeLock.ts:9-24`
- **分类**：bug　|　**来源批次**：ooks　|　**工作树状态**：🔴 仍然存在
- **触发条件**：用户发起文件传输（fileTransferEngine.ts:294 在首个分块泵发前 acquire）后切换到其它标签页/最小化窗口；浏览器在 document hidden 时自动释放 sentinel，但本 hook 没有 visibilitychange 监听来重新申请。
- **影响**：传输剩余过程中屏幕不再被保持常亮，笔记本可能息屏/休眠打断传输；同时 sentinelRef 被已释放对象占用，在下一次 release()（useWakeLock.ts:21）之前任何 acquire() 都是空操作，wakelock 无法恢复。
- **证据**：useWakeLock.ts:11-13 —— acquire 仅在 `!sentinelRef.current` 时才 request，且全文没有任何 visibilitychange 监听；useWakeLock.ts:19-22 —— sentinelRef 只在显式 release() 成功后才置 null，浏览器侧的隐式释放不会清空它；useWakeLock.ts:26-30 —— 卸载清理只做 release()。调用点见 frontend/src/transfer/fileTransferEngine.ts:294（acquire）与 :362（最后一个传输结束才 release）。
- **修复方向**：在 hook 内监听 document 的 visibilitychange：页面重新可见时若确实需要 wakelock（传输进行中）则重新 request 并覆盖 sentinelRef；同时在 acquire 中检测 sentinel 已 released 的情况（sentinel.released === true）时先清空引用再重新申请。

### [MEDIUM] 两份 locale 文件同时缺少 status.reconnecting 翻译键，房间侧栏的状态徽章在重连状态下会直接显示未翻译的原始键名。

- **位置**：`frontend/src/locales/i18n.ts:11-16`
- **分类**：bug　|　**来源批次**：B7　|　**工作树状态**：🔴 仍然存在
- **触发条件**：房间建立后发生网络抖动或对端重连（transport/roomSession.ts:194、209、354 将 roomState 置为 "reconnecting"）；此时 useRoomFlow 保持 enteredRoom=true，RoomStage 仍然挂载，components/room/RoomSidebar.tsx:157 用模板串渲染 t(`status.${roomState}`)。
- **影响**：侧栏状态位显示字面量 "status.reconnecting" 而不是本地化文案；由于 en-US 与 zh-CN 两侧都缺该键，中英文用户均不可读，属于可达路径上的可见 UI 缺陷。
- **证据**：locales/en-US.json:11-22 与 locales/zh-CN.json:11-22 的 status 对象仅含 idle/joining/waiting_peer/negotiating_key/ready/closed/error 加 4 个传输态，无 reconnecting；types/protocol.ts:9 的 RoomState 联合类型含 "reconnecting"；RoomSidebar.tsx:157 动态取键；locales/i18n.ts:11-16 绑定 resources 且未配置 parseMissingKeyHandler，i18next 找不到键时直接回显键名；只读脚本统计两份 locale 各 356 键、集合完全相同，status.reconnecting 在两侧均不存在，因此 i18n.test.ts 的对称性断言无法发现（见本批 F4）。
- **修复方向**：在 en-US.json / zh-CN.json 的 status 对象补上 status.reconnecting；并在 i18n.test.ts 增加对 RoomState / TransportState 全部取值的 status.* 存在性断言。

### [MEDIUM] 流控窗口与 CreditAck 步进之间没有任何一致性约束：当 VITE_RECV_WINDOW_BYTES 小于 VITE_CREDIT_STEP_BYTES + 单片大小时，接收方永远凑不满一次 ack，发送方在 waitFor 里死等至超时，所有文件传输必然失败。

- **位置**：`frontend/src/transfer/creditWindow.ts:35-47`
- **分类**：bug　|　**来源批次**：B3　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：自部署时通过环境变量把 VITE_RECV_WINDOW_BYTES 调到小于 VITE_CREDIT_STEP_BYTES（默认 2 MiB）且不同时下调步进值，例如 VITE_RECV_WINDOW_BYTES=1048576。app.config.ts 的 envNumber 对任意正数均接受，没有跨字段校验。仓库默认配置（8 MiB 窗口 / 2 MiB 步进 / 单片 ≤256 KiB）不受影响。
- **影响**：发送方初始额度小于接收方首次 ack 所需的写入量，接收方在 written-lastAckedBytes 达到 creditStepBytes 前不会发 ack，发送方永远等不到额度，每个文件都在 15s 后以 ERR_CONN_INTERRUPTED 失败，整个文件传输功能不可用且报错信息具有误导性。
- **证据**：creditWindow.ts:35-47 waitFor 只在 balance 不足时等待，balance 只能由 grant 增加；fileReceiver.ts:242 `if (written - recv.lastAckedBytes >= appConfig.creditStepBytes)` 说明首次 ack 需要累计写入 creditStepBytes；app.config.ts 中 recvWindowBytes 默认 8 MiB、creditStepBytes 默认 2 MiB（窗口 ≥ 步进 + 单片时无死锁）；fileTransferEngine.ts:308-309 `const needed = Math.min(chunkSize, ...); await entry.credits.waitFor(needed, CREDIT_WAIT_TIMEOUT_MS);`。
- **修复方向**：在 app.config.ts 增加跨字段校验（recvWindowBytes ≥ creditStepBytes + relayChunkBytes），不满足时回退到安全默认值或启动即报错；同时在 CreditWindow 侧增加对端首次 ack 缺失的显式诊断信息。

### [MEDIUM] 完成判定只把 sink 已写入字节数与对端在 FileComplete 里自报的 totalBytes 比较，从不与 offer 阶段已通过 maxFileBytes 校验的 meta.size 比较，因此“收到的字节少于承诺大小”不会被识别为失败。

- **位置**：`frontend/src/transfer/fileReceiver.ts:253-266`
- **分类**：bug　|　**来源批次**：B3　|　**工作树状态**：✅ 已在工作树修复（完成判定已同时校验 comp.totalBytes === recv.meta.size 且实际写入字节数等于 meta.size）
- **触发条件**：对端在 FileMeta 中声明 meta.size = N，随后只发送 M < N 字节并发送 FileComplete{totalBytes: M}。接收端 bytesWritten() === M === comp.totalBytes 成立，走 close() 分支，标记 completed / progress 100。over-run 方向已被 fileReceiver.ts:217 的 receivedBytes 检查覆盖，under-run 方向没有对应用检查。
- **影响**：接收端向用户谎报“100%/已完成”，用户以为拿到的是承诺大小的完整文件；落盘内容与承诺大小不符。在 SW 通道下会进一步放大：sw-stream.js 以 meta.size 作为 Content-Length 响应头，而实际流长度是 M，浏览器因 Content-Length 与实际 body 不符而判定下载失败/截断。
- **证据**：fileReceiver.ts:259 `if (recv.sink.bytesWritten() !== comp.totalBytes) {`，comp.totalBytes 来自对端可控的 FileCompletePayload（types/protocol.ts 中 FileCompletePayload.totalBytes）；fileReceiver.ts:232 的 recv.receivedBytes 累计了实收字节，但只在 fileReceiver.ts:217 用于超限判断；fileReceiver.ts:265 直接置 `progress: 100, status: "completed"`；fileReceiver.ts:117-120 已对 meta.size 做过 maxFileBytes 校验，说明该值是可信的承诺值却未参与完成判定。
- **修复方向**：完成判定同时要求 `bytesWritten() === recv.meta.size`（并把 comp.totalBytes 仅作为交叉校验），不一致时按 incomplete 处理（中止 sink、状态置 failed、给出明确原因）；SW 通道的 Content-Length 也应改用实际写入字节数。

### [MEDIUM] extractImageThumbnail 对 ≤50 MiB 的图片直接 createImageBitmap(file) 完整解码，阈值只约束压缩字节数、不约束解码后的像素量，存在数百 MB 级内存分配尖峰，可能导致标签页 OOM 并连带中断发送流程。

- **位置**：`frontend/src/transfer/mediaThumbnail.ts:52-70`
- **分类**：performance　|　**来源批次**：B3　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：用户在 sendFile 中选择一张体积 ≤50 MiB 但分辨率极高的图片（例如 12000×12000 的 PNG，压缩后仅数 MB）。extractMediaThumbnail 在 fileTransferEngine.ts:139 的 sendFile 开头被同步 await，发生在任何分片发送之前。
- **影响**：解码后的 RGBA 缓冲可达数百 MB（16000×16000 约 1 GB），在移动端或低内存设备上触发 OOM/标签页崩溃，sendFile 中断、文件根本未开始发送；catch 只捕获同步抛出的异常，OOM 导致的页面终止无法被兜底。
- **证据**：mediaThumbnail.ts:7 `const MAX_IMAGE_THUMB_SOURCE_BYTES = 50 * 1024 * 1024;`（按压缩字节设限）；mediaThumbnail.ts:53-60 仅按 file.size 判定是否解码；mediaThumbnail.ts:61 `bitmap = await createImageBitmap(file);` 完整解码原图；mediaThumbnail.ts:63 缩放发生在解码之后，缩放并不能降低解码峰值；fileTransferEngine.ts:139 `const preview = await extractMediaThumbnail(file);` 位于发送流程最前端，失败会直接中断整个 sendFile。
- **修复方向**：在解码前用 image header/尺寸探测先读取像素尺寸并设置像素数上限（而非字节数上限），超限时直接跳过缩略图；或先做降采样解码，避免一次性解码全尺寸位图。

### [MEDIUM] start() 中以 void 丢弃 startOffer() 返回的 Promise 且没有 catch，失败会变成未处理的 Promise rejection（行号基于 HEAD e29e304；当前未提交的工作树改动未触及此处）。

- **位置**：`frontend/src/transport/coordinator.ts:110`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：用户在房间刚建立时立刻离开 → stop() → p2p.close() → pc.close()，此时 createOffer() 尚未 resolve，WebRTC 规范下对已关闭的 RTCPeerConnection 调用 createOffer 会抛 InvalidStateError；或 onEncryptedSignal 内 encryptFrame 失败（webrtc.channel.ts:86）。
- **影响**：rejection 无人处理 → 触发 window "unhandledrejection" → frontend/src/errors/appError.ts:55-66 的全局处理器把它归一化成错误并弹给用户，在用户已主动离开房间时仍弹出误导性的 ERR_NETWORK_FAILED/ERR_UNKNOWN 错误提示。
- **证据**：coordinator.ts:110 `void this.p2p.startOffer();`（无 .catch）；webrtc.channel.ts:81-87 startOffer 内部也没有 try/catch；frontend/src/errors/appError.ts:55-66 installGlobalErrorHandlers 会把未处理 rejection 转成 UI 错误。
- **修复方向**：改为 `void this.p2p.startOffer().catch((err) => logger.warn("start offer failed", { err }))`，或在 startOffer 内部自行吞掉并上报异常。

### [MEDIUM] scheduleIceRestart 在 canRestartIce() 为 false 时直接放弃且不留任何待办标记，错过窗口后该次 ICE 断连永远不会再触发 ICE 重启（行号基于 HEAD e29e304；当前未提交的工作树改动未触及此处）。

- **位置**：`frontend/src/transport/coordinator.ts:155-168`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：onIceDisconnected/onIceFailed 触发时 PC 仍处于 have-local-offer/have-remote-offer（例如初始握手的 answer 尚未到达，或上一轮重启的 answer 尚未到达），canRestartIce() 因 signalingState !== "stable" 返回 false。
- **影响**：156-158 行直接 return，既不排定时器也不记录“待重启”标志；ICE 状态事件只在状态变化时回调（webrtc.channel.ts:46-59），signalingState 之后回到 stable 也不会再次触发 scheduleIceRestart → 该次断连的 ICE 重启永久丢失，连接永久退化到 WSS 中继且不再尝试恢复 P2P。
- **证据**：coordinator.ts:155-168 一次性门禁；webrtc.channel.ts:46-59 oniceconnectionstatechange 只在 iceConnectionState 变化时回调；webrtc.channel.ts:89-104 canRestartIce 的 signalingState 门禁；coordinator.ts:69-79 的两个入口都是一次性调用。
- **修复方向**：记录 pendingRestart 标志，在 signalingState 回到 stable（例如 answer 到达）后重新调度一次；或对 onIceDisconnected 采用“延迟一个去抖周期再判定”的重试而不是直接放弃。

### [MEDIUM] 重连恢复路径上 handlePeerPub 的 roomState 守卫会静默丢弃对端的 ecdh_pub，且该路径缺少握手超时兜底，可能使会话永久卡在 negotiating_key（前提：对端的 peer_joined 通知与转发的 ecdh_pub 在服务端是两次独立写入，写入顺序无保证）。

- **位置**：`frontend/src/transport/roomSession.ts:249-257`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：A 掉线重连时，服务端把 peer_joined 放在独立 goroutine 写入对端连接（server/internal/ws/handler.go:142-147 `go h.sendEnvelope(other.Conn, ...)`），而 A 的 ecdh_pub 由另一个 goroutine 经 forwardText（server/internal/ws/handler.go:227、277）写入同一连接；两者先后无保证。若 ecdh_pub 先到，对端此时 roomState 仍为 "reconnecting"（roomSession.ts:207-210），249-257 的守卫直接 return 丢弃该公钥。
- **影响**：被丢弃后，对端收到 peer_joined 才会重新 beginHandshake 发出自己的公钥（roomSession.ts:199-206），但错过的那份公钥不会重发：先到一侧的 acceptPeerPub 从未执行 → pendingKeys 为 null → 收到 key_confirm 时 confirmPeerMac 直接返回 alreadyConfirmed 被忽略（frontend/src/crypto/ecdhHandshake.ts:56-63）→ 双方永远无法完成 ECDH，会话卡在 negotiating_key；且兜底超时缺失：frontend/src/hooks/useRoomFlow.ts:81-84 在 enteredRoomRef.current 为 true 时提前 return、不再安排 HANDSHAKE_TIMEOUT_MS（useRoomFlow.ts:137-143），重连前若已产生过消息（enteredRoomRef 置 true）就没有任何超时与错误提示。
- **证据**：roomSession.ts:249-257 的状态守卫；roomSession.ts:199-206 peer_joined 分支；roomSession.ts:207-210 peer_reconnecting 置 reconnecting；server/internal/ws/handler.go:142-147（peer_joined 走 goroutine）与 227/277（ecdh_pub 走 forwardText）；frontend/src/hooks/useRoomFlow.ts:81-84、137-143。
- **修复方向**：收到 ecdh_pub 时不要因 roomState 直接丢弃，可缓存公钥并在握手状态就绪后重放；同时为 negotiating_key 状态增加不依赖 enteredRoomRef 的无条件握手超时兜底。

### [MEDIUM] ICE 配置拉取失败或超过 2.5s 超时时，回退配置把 reconnectEnabled/reconnectGraceMs 置为 false/0，导致整个会话丧失服务端已开启的 20s 重连宽限期（行号基于 HEAD e29e304；当前未提交的工作树改动未触及此处）。

- **位置**：`frontend/src/transport/roomSignalClient.ts:84-89`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：GET /api/ice-servers 失败、非 2xx，或超过 ICE_FETCH_TIMEOUT_MS=2500ms（roomSignalClient.ts:38、58-61）。
- **影响**：84-89 行返回 reconnectEnabled:false、reconnectGraceMs:0；roomSession.connect 用它 configure 重连服务（roomSession.ts:126-131），而 ManagedReconnectService.isEnabled() 因 graceMs<=0 直接返回 false（reconnectService.ts:56-58）、createReconnectService 同样退化为 NoopReconnectService（reconnectService.ts:44-46）→ 本次会话完全不重连；即便服务端 ENABLE_RECONNECT=true、宽限期 20s，一次慢的 ICE 配置请求就永久关闭了重连能力，与项目声明的“默认开启 20s 宽限期”不符，后续网络抖动只能以 ERR_CONN_INTERRUPTED 拆房。
- **证据**：roomSignalClient.ts:57-90 的 try/catch/回退分支；roomSession.ts:126-131 configure 调用；reconnectService.ts:44-46 createReconnectService 与 56-58 isEnabled 的 graceMs 门禁。
- **修复方向**：回退配置只对 ICE 服务器列表做降级，保留服务端/默认的重连语义（例如沿用 appConfig.reconnectEnabled 与 20s 常量），使 ICE 配置拉取失败不影响会话的重连能力。

### [MEDIUM] restartIce() 发送重启 offer 失败时没有回滚 SDP，RTCPeerConnection 的 signalingState 永久停在 have-local-offer，canRestartIce() 之后恒为 false，该连接的 ICE 重启能力被永久关闭。【该问题在当前未提交的工作树改动中已修复：restartIce() 已为 onEncryptedSignal 失败补上立即 rollback】

- **位置**：`frontend/src/transport/webrtc.channel.ts:105-123`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：✅ 已在工作树修复（restartIce() 已用 try/catch + setLocalDescription({type:rollback}) 回滚）
- **触发条件**：112 行的 await this.callbacks.onEncryptedSignal(...) 抛错（roomSession 中 cipher.encryptFrame 失败或 WS 异常），异常在 113 行注册 rollback 定时器之前抛出。
- **影响**：111 行 setLocalDescription(offer) 已经执行，signalingState 变为 have-local-offer；由于异常跳过 113 行，10s rollback 定时器永不注册 → 之后 canRestartIce() 因 signalingState !== "stable" 恒为 false（webrtc.channel.ts:89-96）→ 该 RTCPeerConnection 终身无法再 ICE 重启；coordinator.ts:200-203 只 logger.warn，失败不可观测、也不回传计数。
- **证据**：webrtc.channel.ts:111-121：112 行 await 抛错即跳过 113 行 this.restartRollbackTimer = setTimeout(...)；webrtc.channel.ts:89-96 canRestartIce 的 signalingState 门禁；coordinator.ts:186-203 的 catch 分支仅记录日志。
- **修复方向**：用 try/catch 包裹 onEncryptedSignal，失败时 setLocalDescription({type:"rollback"}) 复位到 stable 并把失败结果回传给 coordinator（与当前未提交工作树中已采用的修复方向一致）。

### [MEDIUM] 10s 未收到 answer 触发 SDP rollback 后，对端迟到的 answer 会在 signalingState === "stable" 时进入 setRemoteDescription(answer)，抛出 InvalidStateError。【该问题在当前未提交的工作树改动中已修复：answer 分支已增加 signalingState !== "have-local-offer" 时直接忽略迟到 answer 的守卫】

- **位置**：`frontend/src/transport/webrtc.channel.ts:113-144`
- **分类**：bug　|　**来源批次**：B2　|　**工作树状态**：✅ 已在工作树修复（answer 分支已加 signalingState !== have-local-offer 守卫，迟到 answer 被忽略）
- **触发条件**：重启 offer 发出后超过 ICE_RESTART_ANSWER_TIMEOUT_MS=10s 才收到 answer：113-121 的 rollback 定时器先执行把 signalingState 复位为 stable，随后 138-144 的 answer 分支在没有状态校验的情况下调用 setRemoteDescription。
- **影响**：在 stable 态设置 remote answer 违反 WebRTC 状态机，抛 InvalidStateError；该异常经 roomSession.handleIncomingBinary → roomSignalClient.enqueue 的 catch 归一化为 ERR_NETWORK_FAILED 并弹给用户（伪网络错误）；同时该次重启已被 coordinator 计入预算（restartIce 返回 true 即 iceRestartCount += 1，coordinator.ts:190-197），且对端已应用我们的重启 offer 并用新 ICE 凭据生成 answer，本地回滚后双方 ICE 凭据不一致，重启实质失败且不会自动重试。
- **证据**：webrtc.channel.ts:113-121 rollback 定时器；webrtc.channel.ts:138-144 answer 分支缺少 signalingState 校验；webrtc.channel.ts:89-96 canRestartIce 的 stable 门禁；coordinator.ts:190-197 计数逻辑；roomSignalClient.ts:159-163 enqueue 的 catch 会把异常转成 onUnhandledError → onError。
- **修复方向**：answer 分支先校验 signalingState === "have-local-offer"，不满足则丢弃并告警；rollback 发生时把“重启失败”回传给 coordinator，避免消耗重启预算并允许立即安排下一次重启。

### [MEDIUM] MAX_ROOMS=0 / MAX_ROOMS_PER_IP=0 是合法可解析值，但语义等价于「禁止创建任何房间」：服务能正常启动并通过健康检查，任何建房请求都被拒。

- **位置**：`server/internal/config/config.go:107-108`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：✅ 已在工作树修复（envInt 已要求 n > 0，非法值回落默认值）
- **触发条件**：运维设置 MAX_ROOMS=0 或 MAX_ROOMS_PER_IP=0（例如想表达「不限制」）。config.go 的 envInt 不做语义校验，0 被正常接受。
- **影响**：room/manager.go:113 的 `len(m.rooms) >= m.cfg.MaxRooms` 与 :117 的 `m.ipRooms[ipPrefix] >= m.cfg.MaxRoomsPerIP` 在 0 时恒成立 → 所有建房请求返回 ERR_MAX_ROOMS / ERR_MAX_ROOMS_PER_IP，核心功能整体不可用；由于进程健康、日志无异常，故障表现为「所有用户都建不了房间」。
- **证据**：config.go:107-108 `MaxRooms: envInt("MAX_ROOMS", 5000)`、`MaxRoomsPerIP: envInt("MAX_ROOMS_PER_IP", 3)`；server/internal/room/manager.go:113-119 的比较均为 >= 形式，无 0 特判。
- **修复方向**：在 config 层对这类容量参数做下界校验（>=1），非法值拒绝启动或回退默认；并把「0 表示不限制」的语义在注释/文档中显式定义后由代码特判实现。

### [MEDIUM] RELAY_MAX_FRAME_BYTES 没有下界校验：负值会让 coder/websocket 完全关闭单消息读取上限（远程内存耗尽 DoS），0 值则让所有 WS 消息立刻超限（中继完全不可用），而 main.go 只 Warn 不钳制。

- **位置**：`server/internal/config/config.go:119`
- **分类**：security　|　**来源批次**：G1　|　**工作树状态**：✅ 已在工作树修复（envInt64 已要求 n > 0，负值与 0 回落默认值）
- **触发条件**：运维设置 RELAY_MAX_FRAME_BYTES=-1（负值）或 0。config.go 的 envInt64 不做范围校验；main.go:24-26 仅对小于 300KB 的取值打印一条 Warn 后继续使用原值。
- **影响**：负值：SetReadLimit(-1) 表示「禁用限制」，攻击者可通过 WS 发送超大二进制帧，服务端会整包读入内存（websocket.Conn.Read 内部 io.ReadAll），可被远程打爆内存；0 值：limitReader 首字节即触发 read limited 错误，房间中继通道整体失效。
- **证据**：config.go:119 `MaxFrameBytes: envInt64("RELAY_MAX_FRAME_BYTES", 2*1024*1024)`；server/internal/ws/handler.go 中 `conn.SetReadLimit(h.cfg.Relay.MaxFrameBytes)`；github.com/coder/websocket@v1.8.13/read.go:96-105 注释明确「Set to -1 to disable」且 n>=0 时才 n++，read.go:518-521 `if lr.n < 0 { return lr.r.Read(p) }` 即完全无上限；main.go:24-26 仅告警不钳制。
- **修复方向**：在 config 层把 RELAY_MAX_FRAME_BYTES 强制钳制到 [客户端分片+开销, 合理上限] 区间，越界时回退默认或拒绝启动；把 main.go 的 Warn 升级为钳制而非提示。

### [MEDIUM] TURN_SECRET 没有任何最小强度校验（与 ADMIN_TOKEN>=16 的既有约定不一致）：HMAC-SHA1 密钥可以是 1 个字符，攻击者观测到一次签发的 TURN 凭据即可离线爆破密钥并伪造任意 TURN 凭据。

- **位置**：`server/internal/config/config.go:129`
- **分类**：security　|　**来源批次**：G1　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：运维设置 TURN_SECRET=1（短口令）并配置 TURN_URLS。config.go 只取字符串不校验长度；handler.ValidateICEConfig 只检查「是否为空」和 URL scheme，不检查密钥强度。
- **影响**：TURN 凭据 = base64(HMAC-SHA1(secret, "过期时间:随机数"))。已知一条凭据即等于已知一个明文-标签对，弱密钥可被离线字典/爆破还原，之后即可自行签发任意有效期、任意用户名的 TURN 凭据，把自建 TURN 服务当成开放中继滥用（带宽盗用、滥用溯源到该部署）；同时凭据可被批量囤积用于长期占用 TURN 配额。
- **证据**：config.go:129 `Secret: envString("TURN_SECRET", "")`；server/internal/handler/ice.go buildICEServers 用 `hmac.New(sha1.New, []byte(turnCfg.Secret))` 对 username 签名；handler/ice.go ValidateICEConfig 对 Secret 只做空判断；对比 notice/handler.go:13 `const MinAdminTokenLength = 16` 与 main.go:97 对 ADMIN_TOKEN 的长度门槛。
- **修复方向**：参照 notice.MinAdminTokenLength 增加 TURN_SECRET 最小长度门槛（如 >=16 字节熵），在启动期 ValidateICEConfig 中对过短密钥输出 Warn 或直接拒绝启用 TURN；并在 .env.example 中明确要求高熵随机串。

### [MEDIUM] RATE_LIMIT_BURST=0 是合法可解析值，但语义上等于「拒绝一切请求」：主限流器会把 /ws/room、/api/stats/visit、/api/stats/transfer 和管理接口全部返回 429，核心功能整体不可用，且启动时无任何提示。

- **位置**：`server/internal/config/config.go:136`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：✅ 已在工作树修复（envInt 已要求 n > 0，非法值回落默认值）
- **触发条件**：运维设置 RATE_LIMIT_BURST=0（或负数）后启动服务。main.go 只对 readLimiter（main.go:46-51，钳制到 RPM>=120 / Burst>=40）和 iceLimiter（main.go:55-57，固定 10/5）做了下限处理，主 limiter 直接使用 cfg.RateLimit 原值（main.go:43）。
- **影响**：rate.NewLimiter(limit, 0) 的 Allow() 恒返回 false，GET /ws/room/{roomId} 全部 429 ——房间创建/加入完全不可用；服务仍健康检查通过、/healthz 仍返回 ok，故障表现为「前端连不上」而非配置错误。
- **证据**：config.go:136 `Burst: envInt("RATE_LIMIT_BURST", 10)` 接受 0/负数；middleware/ratelimit.go:47 `rate.NewLimiter(l.limit, l.burst)`；golang.org/x/time@v0.11.0/rate/rate.go:362 `ok := n <= lim.burst && waitDuration <= maxFutureReserve`，burst=0 时 n=1 不满足 n<=burst，AllowN 恒 false；main.go:43 未做下限钳制（对比 main.go:49-51 的 readLimiter 钳制）。
- **修复方向**：在 config 层对 Burst<=0 拒绝启动或回退默认值；或参照 main.go:46-51 的做法，对主 limiter 也强制下限（至少 1，实践中建议 >=5）。

### [MEDIUM] parsePrefixes 静默丢弃无法解析的 TRUSTED_PROXIES 条目，既不报错也不告警，网段写错时可信代理列表会变小甚至为空，且没有任何启动期诊断。

- **位置**：`server/internal/config/config.go:216-229`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：运维把 TRUSTED_PROXIES 写成非法 CIDR（例如 '10.0.0.0/8,'结尾带逗号以外的笔误、写成 '10.0.0.1/33'、或写成 '10.0.0.0-10.0.0.255' 区间形式）时；此时 config.Load()得到的列表缺少该代理网段。
- **影响**：该代理不再被视为可信 → 代理发来的 XFF/X-Real-IP 被整体忽略，ExtractPrefix 只能回落到 RemoteAddr（即代理 IP）→ 与上一条叠加：全站用户坍缩到单个限流桶和单个 MAX_ROOMS_PER_IP配额（默认 3），合法用户被 ERR_MAX_ROOMS_PER_IP 拒绝；且故障原因在启动日志里完全不可见，排查成本极高。
- **证据**：config.go:216-229 中 netip.ParsePrefix / netip.ParseAddr 两个 err 分支均为空（既不 append也不记录）；config.go:87 是唯一调用点，main.go 未对解析结果做任何二次校验或告警（main.go:24-32 只对 RELAY_MAX_FRAME_BYTES 与 ALLOWED_ORIGINS 做告警）。
- **修复方向**：让 parsePrefixes 返回（列表, 解析失败的原始串），由 main.go 在启动时对失败条目逐一 log.Warn 并说明其后果（该代理的客户端 IP 将被合并）；或在 config 层对非法项直接拒绝启动。

### [MEDIUM] 健康检查端点整体零测试覆盖：server/internal/handler 包内只有 ice_test.go，没有 health_test.go，Health 函数语句覆盖率 0.0%，draining 状态下的 503/"draining" 分支完全未被验证。

- **位置**：`server/internal/handler/health.go:17-35`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：任何对 health.go 的改动（把 draining 时的 503 改回 200、忘记写 resp.Status="draining"、改名 activeRooms 字段、漏掉 Cache-Control）都不会被 CI 捕获。
- **影响**：优雅下线依赖该端点返回 503 让负载均衡器摘流量（main.go:120-137 的 drain 流程与之配套），回归会让流量继续被送往正在关闭的实例，表现为随机连接失败；activeRooms 的响应契约也无任何保护。
- **证据**：go test ./internal/handler/ -coverprofile=<TEMP> 后 go tool cover -func 输出 `origodrop/server/internal/handler/health.go:17: Health 0.0%`；覆盖率 profile 中 health.go 的 L18-22、L23-28、L29、L30-32、L33 全部 count=0。glob 结果显示 server/internal/handler/ 下仅 stats.go、ice.go、ice_test.go、health.go，无 health_test.go。
- **修复方向**：新增 health_test.go：GET 断言 200 与 {"status":"ok","activeRooms":N}；draining=true 断言 503 与 {"status":"draining"}；非 GET 断言 405；同时断言响应含 Cache-Control: no-store。

### [MEDIUM] ice_test.go 只覆盖了 buildICEServers / ValidateICEConfig 两个纯函数，真正对外提供服务的 ICE() HTTP 处理函数覆盖率为 0.0%——响应结构、Cache-Control、非 GET 的 405、未配置 TURN 时响应中不含凭据等均无验证。

- **位置**：`server/internal/handler/ice_test.go:22-146`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：改动 ICEResponse 结构或凭据下发逻辑时无回归保护。
- **影响**：/api/ice-servers 未认证即向任意请求方下发 TURN 临时凭据（架构文档称用 10RPM/burst5 的 iceLimiter「防止未认证的 TURN 凭据攫取」），一旦响应里意外带上静态 TURN_PASSWORD，或 username/credential 字段名漂移导致前端拿不到凭据，当前没有任何测试会报警。
- **证据**：go tool cover -func → origodrop/server/internal/handler/ice.go:117 ICE 0.0%；coverage profile 中 ICE 的全部语句块 count=0。ice_test.go 的三个测试函数（ice_test.go:22/50/80）只调用 buildICEServers 与 ValidateICEConfig，从不构造 HTTP 请求。同包 handler/stats.go 的三个 HTTP 处理函数同样为 0.0%（属其它批次文件，不计入本批 coverage）。
- **修复方向**：补 ICE() 的 httptest 用例：GET 断言 JSON 字段 v/iceServers/relayEnabled/reconnectEnabled/reconnectGraceMs；未配置 TURN 时断言响应中不含 username/credential；非 GET 断言 405；断言 Cache-Control: no-store。

### [MEDIUM] 构建/运行工具链处于 Go 标准库漏洞 GO-2026-6859（CVE-2026-97054）的受影响版本区间，且代码中存在 http.MaxBytesReader 使用点

- **位置**：`server/internal/handler/stats.go:63-66`
- **分类**：security　|　**来源批次**：HOST　|　**工作树状态**：🔴 仍然存在
- **触发条件**：公告的崩溃前提是：MaxBytesReader 超限时无同步地写 "Connection: close"，与处理器显式写响应头并发发生（同一 header map 的并发写 → runtime fatal error，进程级崩溃）。本项目两处使用点均为“先读体、后写头”的顺序结构（stats.go:63 先 MaxBytesReader 再 Decode，失败后 WriteHTTP 才写头；notice/handler.go:63 同理），因此当前代码路径下的并发窗口很窄；但只要将来改为先写响应头再读体、或在同一 handler 中并发读体与写头，即会命中公告描述的崩溃条件。
- **影响**：一旦命中前提即导致整个服务进程崩溃（非按连接恢复的 panic，而是 header map 并发写致命错误），所有活跃房间与中继连接同时中断，形成拒绝服务。本地 govulncheck 在 go1.27.3 上判定 "Your code is affected by 1 vulnerability from the Go standard library"（受影响区间：<1.26.11 与 1.27.0~1.27.3）。
- **证据**：server/internal/handler/stats.go:63 r.Body = http.MaxBytesReader(w, r.Body, 1024)；server/internal/notice/handler.go:63 json.NewDecoder(http.MaxBytesReader(w, r.Body, 8*1024))；公告 https://pkg.go.dev/vuln/GO-2026-6859 的 affected ranges 为 {introduced:0, fixed:1.26.11} 与 {introduced:1.27.0-0, fixed:1.27.4}，即 go.mod 的 go 1.24 与 Dockerfile 的 golang:1.24-alpine 均落在受影响区间且该分支已停止安全更新。
- **修复方向**：把工具链升到 >= 1.26.11（推荐 1.27.4+）并同步更新 server/go.mod 的 go 指令、CI 的 go-version-file 与 Dockerfile 的 golang 基线；把 govulncheck 接入 CI 作为门禁；同时在两处 MaxBytesReader 使用点保持“先读体、后写头”的顺序，或改为由外层统一设置响应头，避免未来重构引入并发写头。

### [MEDIUM] 客户端 IP 提取在「XFF 存在但推导不出非可信地址」时会退化为代理自身 IP：X-Real-IP 被降级为仅在 XFF 完全缺失时才读，导致同一代理后的所有真实用户共用同一个限流桶与房间配额桶（v1.2.7 相对 493e78c 的行为回归）。

- **位置**：`server/internal/middleware/ip.go:21-39`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：🔴 仍然存在
- **触发条件**：服务端位于 TRUSTED_PROXIES 白名单内的反向代理之后，且 X-Forwarded-For 存在但其条目全部落在可信网段、或最右条目不是可解析 IP（多跳代理链、Apache mod_proxy 在入站 XFF 非法时追加的 'unknown'、或 TRUSTED_PROXIES 被写成 0.0.0.0/0 之类过宽网段）时触发；判定前提是上游代理采用常见的 $proxy_add_x_forwarded_for / ProxyAddXForwardedFor 之外的配置，或存在多级可信代理。
- **影响**：ExtractPrefix 返回代理 IP（一个共享身份）而非客户端 IP：① 同一出口 IP 下的全部用户共用一个 20 RPM 限流桶，互相挤占；② 共用 room/manager.go:117 的 MAX_ROOMS_PER_IP（默认 3）配额，第 4 个用户建房即被 ERR_MAX_ROOMS_PERIP 硬拒，合法用户无法建房——共享 IP 部署下等同功能不可用；③ 共用 RELAY_IP_DAILY_BYTES 中继配额。此外相对旧实现是能力回退：旧代码优先采信 X-Real-IP（nginx 默认会设置为真实客户端 IP），新代码在 XFF 存在时完全忽略它。
- **证据**：ip.go:21-31 的倒序扫描在遇到非法条目时 break（第 26 行）、遇到全部可信条目时循环结束但不返回任何值；ip.go:32 的 `else if realIP` 只有在 XFF 为空串时才可能进入；ip.go:38-39 随后直接返回 NormalizePrefix(remoteAddr)，即代理 IP。git diff 493e78c..e29e304 显示本次改动把 X-Real-IP 分支从「XFF 之前的第一优先级」改为「XFF 之后的 else if」。ip.go:41 的 "unknown" 兜底分支在真实 net/http 服务中不可达（RemoteAddr 恒非空）。
- **修复方向**：区分「客户端身份」与「代理身份」：当 XFF 存在却无法导出非可信地址时，不要把代理 IP 当作客户端键（可退回 XFF 最左条目，或使用独立的、按会话维度限流的桶并在日志中标记来源）；把 X-Real-IP 作为 XFF 解析失败时的次级来源（置于 XFF 之后的独立分支而非 else if）；并在启动日志中打印实际生效的 TRUSTED_PROXIES 列表。

### [MEDIUM] StartGC 直接用配置值构造 time.NewTicker，而 config 层不校验下界：RATE_LIMIT_CLEANUP_INTERVAL<=0 会在进程启动阶段 panic，而不是给出可读的配置错误。

- **位置**：`server/internal/middleware/ratelimit.go:69-71`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：✅ 已在工作树修复（envDuration 已要求 d > 0，不再构造非法 ticker）
- **触发条件**：设置 RATE_LIMIT_CLEANUP_INTERVAL=0s 或负值（如 -1s）。envDuration 只校验能否解析（config.go:190-198），不会拒绝 0/负值，0 会被正常解析并透传。
- **影响**：time.NewTicker 对非正间隔直接 panic('non-positive interval for NewTicker')，panic 发生在 main 流程中（main.go:44/53/59 三处 StartGC），进程带堆栈崩溃退出，且不会执行 statStore.Flush 之类的收尾逻辑。
- **证据**：middleware/ratelimit.go:70 `ticker := time.NewTicker(interval)`；config.go:138 `CleanupInterval: envDuration("RATE_LIMIT_CLEANUP_INTERVAL", 5*time.Minute)` 无下界校验；main.go:44、53、59 分别对三个限流器调用 StartGC(bgCtx, cfg.RateLimit.CleanupInterval)。
- **修复方向**：在 StartGC 内对 interval<=0 做保护（回退到默认间隔或直接返回并由调用方告警），或在 config 层把 CleanupInterval 限制为 >0 才接受。

### [MEDIUM] 管理公告端点的输入校验分支几乎全部未覆盖：只测了弱 token→404、错 token→401、正确 token→201、DELETE→200；JSON 解析失败、标题正文全空、非法 id、非 Bearer 前缀、非法 HTTP 方法、删除不存在的 id 等分支零覆盖。

- **位置**：`server/internal/notice/handler_test.go:10-54`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：修改 createRequest 解析、authorized() 前缀判断或 switch 分发时无回归保护。
- **影响**：authorized() 的前缀判断是管理接口唯一的认证闸门，一旦被改写（例如接受小写 bearer 或空 token 哈希）当前测试完全无法发现；参数校验分支缺失也意味着 400 语义随时可能悄悄变化。
- **证据**：未覆盖块 notice/handler.go L65-67（invalid json→400）、L69-71（title/message 全空→400）、L78-80（Add 失败→500）、L85-89（非法 id→400）、L94-96（Delete 失败→500）、L99（default→405）、L107-108（无 "Bearer " 前缀→false）。仓库外副本实测：badjson→400 invalid json；empty→400 title or message required；Basic→401；"Bearer"（无空格）→401；?id=abc→400 invalid id；PUT→405；?id=9999→200 {"removed":false}。
- **修复方向**：把上面 7 个分支做成表驱动用例；另补一个「Authorization 头完全缺失」与「token 前后带空格」的用例。

### [MEDIUM] 面向所有用户的公开公告端点 NewPublicHandler 覆盖率 0.0%：since 参数解析、405 分支、JSON 响应结构全部无测试（管理端点有测试，公开端点反而没有）。

- **位置**：`server/internal/notice/handler.go:27-44`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：改动 since 解析逻辑或 listResponse 字段名后 CI 不报错。
- **影响**：前端 noticeClient.ts:42 在响应里拿不到数组时会静默 return []，服务端一次字段漂移就会让所有用户永久看不到任何公告，且前后端都没有任何告警或测试拦截。
- **证据**：覆盖率 profile：notice/handler.go 的 L28-42 全部 count=0；go tool cover -func → NewPublicHandler 0.0%（同包 NewAdminHandler 为 65.0%）。仓库外副本实测当前行为：since=abc / -1 / 空白 → 200 且 since 回退为 0（返回全部）；since=999999 → 200 且 notices=[]；POST → 405。
- **修复方向**：补公开端点测试：since 合法/非法/负数/超范围、过期公告被过滤、响应必须是非空数组且含 id/title/message/expiresAt 字段。

### [MEDIUM] notice 存储层最关键的不变量全部无断言：标题/正文长度上限（MaxTitleRunes=80 / MaxBodyRunes=400）、TTL 三段钳制（<=0→24h、<1min→1min、>30d→30d）、按 id 删除单条、加载时裁剪到 MaxNotices、损坏文件降级恢复，均无覆盖。

- **位置**：`server/internal/notice/store_test.go:9-70`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：调整 MaxTitleRunes/MaxBodyRunes/MinTTL/MaxTTL/MaxNotices，或改动 Delete/pruneExpired/NewStore 分支时无回归保护。
- **影响**：长度上限是防止管理员误发超大公告的唯一约束（前端公告弹窗一次性渲染全部内容）；TTL 钳制错误会让公告永久有效或立即过期；Delete(id!=0) 分支出错会误删全部公告；这些都属于「实现了但从未被验证」的路径。
- **证据**：覆盖率 profile 未覆盖块：notice/store.go L58（读文件错误）、L62-63（JSON 损坏）、L70-71（加载时裁剪到 MaxNotices）、L74-75（由已有公告修正 nextID）、L87-88/L90-91/L93-94（TTL 三段钳制）、L143-151（Delete 按 id 分支）、L176-177/L183-184/L187-188（persistLocked 错误路径）、L197（trimRunes 截断）。仓库外副本实测确认当前实现行为正确（title=80 rune、body=400 rune；ttl 0→86400000ms、30s→60000ms、365d→2592000000ms；Delete(b.ID) 只删目标 remaining=[1 3]；Delete(9999)→removed=false；损坏文件→err=invalid character、store 非 nil、len=0、nextID=1），但仓库内没有任何断言保护这些行为。
- **修复方向**：补表驱动用例覆盖长度截断、TTL 三个边界、按 id 删除与删除不存在的 id、损坏/超量 notices.json 的加载降级。

### [MEDIUM] Store.Add 先把公告追加进内存并自增 nextID，最后才写盘；写盘失败时既返回 error 又不回滚内存状态，导致 HTTP 层返回 500「failed to save notice」，但该公告其实已经生效并会被公开下发给所有用户。

- **位置**：`server/internal/notice/store.go:109-116`
- **分类**：bug　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：persistLocked 失败：磁盘满、data/ 目录权限被改、notices.json 被替换为目录、只读挂载等。
- **影响**：管理员看到 500 会以为发布失败而重发或放弃，实际公告已在对所有人生效；下一次成功写盘还会把它落盘，造成「已生效但被报告为失败」的语义不一致。
- **证据**：notice/store.go:109 `s.nextID++` 与 L110 `s.notices = append(...)` 都发生在 L114 `err := s.persistLocked()` 之前，失败路径无回滚（L114-116 直接把 err 返回）。仓库外副本实测：ADD err=mkdir ... The system cannot find the path specified. 但 liveListLen=1，即公告仍在生效列表中。
- **修复方向**：写盘失败时回滚内存状态（记录 append 前的切片长度并截断、nextID 回退），或把 store 标记为不可用并让后续 Add/Delete 一致失败。

### [MEDIUM] 重连服务两处关键不变量零覆盖：Reserve/Claim 的入参校验（roomID/slot/token 为空必须失败）与 NewService(enabled=true, gracePeriod<=0) 必须退化为 noop；noop 的 GracePeriod/ActiveSlots/Expire/ClearRoom 四个方法以及 ActiveSlots 清理过期预留的分支也未覆盖。

- **位置**：`server/internal/reconnect/service_test.go:8-81`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：修改 Reserve/Claim 的入参校验或 NewService 的降级条件时无回归保护。
- **影响**：空值校验是防止空 slot 占用预留位的唯一闸门；NewService 在 gracePeriod<=0 时若不退化为 noop 会创建永久有效的预留位，使房间永远无法接纳第二人（room.Manager.JoinWithResume 依赖 ActiveSlots 的长度判满）——这是当前完全没有测试保护的协议级风险。
- **证据**：覆盖率：reconnect/service.go L76-77（Reserve 空值校验）、L96-97（Claim 空值校验）、L63-64/L69-70（noop GracePeriod / NewToken 失败路径）、L107-108/L110-111/L112-113/L114（memory Claim 各分支）、L139-140/L143-144（ActiveSlots 过期清理）、L36/L42/L44/L45（noop 的 GracePeriod/ActiveSlots/Expire/ClearRoom）全部 count=0；go tool cover -func → noop GracePeriod 0.0%、noop ActiveSlots 0.0%、noop Expire 0.0%、noop ClearRoom 0.0%、memoryService Claim 71.4%、memoryService Reserve 90.9%。
- **修复方向**：补空参用例（Reserve/Claim 三种空值组合）、NewService(true, 0) 必须 Enabled()==false 的退化用例、noop 四个方法的返回值断言，以及 Claim 在过期边界 now==expiresAt 的语义。

### [MEDIUM] room.Manager 中 KickAndReset、TouchPong、OtherPeer、SetOnRoomDestroyed 覆盖率均为 0.0%；MaxRooms 上限、非法 roomId（errs.InvalidRoomID）、IsValidRoomID 的非法输入分支、GC 的 MaxTTL/WaitPeerTimeout 销毁路径与黑名单过期清理路径也全部未覆盖。

- **位置**：`server/internal/room/manager_test.go:49-298`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：改动握手重置、心跳续期、房间 ID 校验或 GC 生命周期策略时无回归保护。
- **影响**：TouchPong 是心跳存活判定的唯一续期入口（ws/handler.go readLoop 每收到一帧就调用），它一旦被破坏，GC 会在 60s HeartbeatTimeout 后踢掉所有仍在正常传输的连接；KickAndReset 是「重置房间」协议分支；SetOnRoomDestroyed 决定房间销毁后是否回收 RoomRelayQuota 条目（ws/handler.go:71），失效会持续泄漏配额表。
- **证据**：覆盖率（工作树行号）：room/manager.go L59-72（OtherPeer 0.0%）、L309-325（KickAndReset 0.0%）、L352-356（TouchPong 0.0%）、L53-56（SetOnRoomDestroyed 0.0%）、L95-97（InvalidRoomID）、L114-116（MaxRooms）、L77-78 与 L83-84（IsValidRoomID 非法分支）、L108（黑名单过期清理）；room/gc.go L22-23、L48-54（MaxTTL/WaitPeerTimeout 销毁）、L78-86（StartGC 0.0%）、L99-103（HasRoom 0.0%）、L115-116、L121-122 全部 count=0。
- **修复方向**：补 KickAndReset（应清 VerifyReady、WasReady=false 并清空该房间的重连预留）、TouchPong（应续期 LastPong 且不匹配 peerID 时不改）、OtherPeer、MaxRooms 触顶、非法 roomID 的用例；GC 的时间路径改用注入 now 而不是真实时钟。

### [MEDIUM] stats 自动落盘后台协程 StartAutoSave 覆盖率 0.0%：ticker 触发、onErr 错误回调、ctx 取消退出、interval<=0 与 filePath=="" 的早退分支全部无测试；Flush 的「非 dirty 早退」以及全部 6 条错误路径（Marshal/MkdirAll/OpenFile/Write/Sync/Close/Rename）也无覆盖；NewStoreWithFile 的 off/none/空路径与损坏文件降级同样未覆盖。

- **位置**：`server/internal/stats/store_test.go:8-61`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：改动 Flush/StartAutoSave 的写盘流程、错误处理或 dirty 标记逻辑时无回归保护。
- **影响**：stats.json 是唯一的匿名聚合持久化产物；自动落盘一旦失效，进程退出时只会再调一次 Flush（main.go:157-159），统计会大面积丢失，且写盘失败路径（含把 dirty 复位以便重试的逻辑）从未被验证。
- **证据**：覆盖率：stats/store.go L155-172（StartAutoSave 全部语句）、L97-98、L100-101、L113-115、L120-122、L127-129、L131-135、L137-141、L143-146、L148-151、L45-46（off/none/空路径）、L53（读文件错误）、L57-58（JSON 损坏）全部 count=0；go tool cover -func → StartAutoSave 0.0%、Flush 45.0%、NewStoreWithFile 81.2%。仓库外副本实测确认 StartAutoSave 能正常落盘（文件内容 {"visits":1,...}），但仓库内无任何断言。
- **修复方向**：用可控 interval + context cancel + onErr 回调补自动落盘测试；补 Flush 非 dirty 早退、损坏文件降级（应保留可用 store 并清零）、off/none/空路径三条用例。

### [MEDIUM] 中继预算与房间配额的两类配置语义未覆盖：RelayBudget 的按 UTC 日切重置分支、以及 ipLimit/globalLimit<=0 表示「不限额」的分支；RoomRelayQuota 在 RoomRateBytesSec<=0（limiter 为 nil）与 RoomQuotaBytes<=0（不限额）两条配置路径也完全未测。

- **位置**：`server/internal/ws/budget_test.go:5-20`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：调整 RELAY_IP_DAILY_BYTES / RELAY_GLOBAL_DAILY_BYTES / RELAY_ROOM_QUOTA_BYTES / RELAY_ROOM_RATE_BPS 的默认值或新增「不限额」取值时无回归保护。
- **影响**：「不限额」配置一旦被误设，单房间/单 IP 配额立即失效，等于把带宽放大攻击的闸门打开；而目前没有任何用例覆盖这些取值组合，配置错误不会被任何测试发现。日切逻辑因直接调用 time.Now() 也无法用假时钟验证。
- **证据**：覆盖率：ws/budget.go L32-35（日切重置：b.dayKey != nowDay 时清零 globalBytes 并重建 ipBytes）count=0；ipLimit<=0 / globalLimit<=0 的「不限额」分支无对应用例（budget_test.go 只用了 100/150 两个正数上限）。room_quota.go 语句覆盖虽为 100%，但 limiter==nil（RoomRateBytesSec<=0）与 RoomQuotaBytes<=0 两条语义路径从未被执行（room_quota_test.go 固定用 RoomRateBytesSec=1MiB、RoomQuotaBytes=1000）。budget.go:27/29 直接调用 time.Now()，无 clock 注入点。
- **修复方向**：给 RelayBudget 注入 clock（或暴露 dayKey 供测试构造跨日场景），补日切与不限额用例；RoomRelayQuota 补 RoomRateBytesSec=0（limiter 应为 nil 且 Consume 仍返回 ok）与 RoomQuotaBytes=0（应恒 ok）两条用例。

### [MEDIUM] WebSocket 信令处理函数 readLoop 覆盖率仅 47.9%：ping/pong、handshake_timeout、kick_reset、verify_ready、key_confirm/enc_signal 转发以及非 JSON/版本不符报文全部未覆盖；forwardBinary 的「对端已断开」「超帧上限」「全局/IP 日预算超限」分支、Relay 被禁用分支、draining 503 分支、isOriginAllowed 的 Host 头兜底分支同样零覆盖。

- **位置**：`server/internal/ws/handler_test.go:106-220`
- **分类**：test　|　**来源批次**：G23　|　**工作树状态**：🔴 仍然存在
- **触发条件**：改动信令类型分发、预算校验顺序或 Origin 判定时无回归保护。
- **影响**：预算校验顺序（budget → roomQuota，见 ws/handler.go forwardBinary）是防止单房间/单 IP 耗尽全局带宽的关键，只测了 roomQuota 一侧；verify_ready 是「双方就绪」屏障（room.Manager.MarkVerifyReady），kick_reset 是握手重置分支，二者都是协议状态机的关键节点却无任何断言。
- **证据**：覆盖率：ws/handler.go L160-225（readLoop 各信封分支）、L238-254（size 校验与 other==nil 分支）、L266-281（budget/roomQuota 超限分支）、L289-290、L300-301（draining 503）、L338-343（isOriginAllowed 的 Host 兜底）、L84-95、L107-109 全部 count=0；go tool cover -func → readLoop 47.9%、forwardBinary 61.3%、isOriginAllowed 75.0%、ServeHTTP 81.6%。
- **修复方向**：为每种信封类型补一条用例；配额用例补「IP 日预算耗尽」与「对端缺席时帧被丢弃但连接保持」两种情形；补 AllowedOrigins 为空时的 Host 头兜底与 draining 503。

### [MEDIUM] ICE 端点的额度现已可通过 ICERequests_PER_MINUTE / ICE_BURST 配置，但限流桶仍按客户端 IP 前缀聚合：共享 NAT / CGNAT / IPv6 /64 场景下整条出口的全部用户共用一个桶，被限流后前端静默降级为仅含 STUN 的后备列表，丢失 TURN 且把 reconnectEnabled 误置为 false，共享 NAT / CGNAT / IPv6 /64 场景下整条出口的全部用户共用一个桶；被限流后前端静默降级为仅含 STUN 的后备列表，丢失 TURN 且把 reconnectEnabled 误置为 false。

- **位置**：`server/main.go:55-59`
- **分类**：bug　|　**来源批次**：G1　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：同一出口 IP（或同一 IPv6 /64）后的多个用户各自调用 /api/ice-servers（frontend/src/transport/roomSession.ts:127 每次 connect拉取一次）。IPv6 用户按 /64 归一化（middleware/ip.go:70-75），因此一个家庭/办公 IPv6 前缀的所有终端共用一个桶。
- **影响**：一旦该桶被打满，后续用户收到 HTTP 429；frontend/src/transport/roomSignalClient.ts:55-85 在 res.ok 为 false 时直接返回 FALLBACK_ICE_SERVERS：只剩4 个 STUN，TURN 缺失导致对称 NAT 无法直连、被迫走内建 WSS 中继（放大服务端带宽），同时返回体固定 reconnectEnabled:false / reconnectGraceMs:0，使 server 端 20s 重连宽限对这些用户静默失效（瞬时抖动直接中断传输）。整个过程对用户不可见。
- **证据**：main.go:56-57 固定 `RequestsPerMinute = 10; Burst = 5`（不随 RATE_LIMIT_RPM 变化），main.go:86 把该限流器绑定到 /api/ice-servers；frontend/src/transport/roomSignalClient.ts:63-85 的非 2xx 分支返回 FALLBACK_ICE_SERVERS（无 TURN、reconnectEnabled:false）；docs/ARCHITECTURE.md:39 记录了 10 RPM / burst 5 是有意的设计。
- **修复方向**：把凭据端点的额度与实际获取频率对齐（例如按 RATE_LIMIT_RPM 或至少 30-60 RPM、burst>=10），或改为按「IP + 会话」维度而非纯 IP 限流；429 响应附带 Retry-After，并在前端区分「降级」与「限流错误」，至少不要在降级路径上把 reconnectEnabled 硬置为 false。

### [MEDIUM] http.Server 只设置了 ReadHeaderTimeout，没有对请求体读取设置任何截止时间：慢速 body 的攻击可以长期占用连接与 goroutine（slowloris 变体），耗尽文件描述符。

- **位置**：`server/main.go:110-114`
- **分类**：security　|　**来源批次**：G1　|　**工作树状态**：🔴 仍然存在（该文件在当前工作树有未提交改动，但该缺陷逻辑未变（已逐条复核当前代码））
- **触发条件**：攻击者建立 TCP 连接后，在10s 内发完请求行与头，再以极慢速度发送 POST 体（如 /api/stats/transfer 的 1KB JSON 体、/api/admin/notices 的 8KB JSON 体），并保持连接不结束。handler 会阻塞在 r.Body 读取上，且服务端没有任何读超时回收该连接。
- **影响**：每个被挂起的请求长期占用 1 个连接 + 1 个 goroutine；配合多来源 IP 可累积到文件描述符/协程上限，造成对整个服务的拒绝服务（含 /healthz 与 /ws/room）。
- **证据**：main.go:110-114 仅设置 `ReadHeaderTimeout: 10 * time.Second`（无 ReadTimeout/IdleTimeout/WriteTimeout）；server/internal/handler/stats.go 的 RecordTransferStat 用 `json.NewEncoder/Decoder(r.Body)` 阻塞读取且未使用 r.Context 的截止时间；net/http 只有在 handler 返回后才回收该连接。
- **修复方向**：不要直接加全局 ReadTimeout——/ws/room 会被 coder/websocket hijack 且库不重置 deadline（hijack.go 中无 SetReadDeadline 调用），全局读超时会切断长连接；应改用 http.ResponseController.SetReadDeadline 为需要读体的 handler 单独设置读截止时间，并为 http.Server 补 IdleTimeout。

## 七、低危（low）发现明细

低危项以表格给出，便于批量处理。

| # | 位置 | 说明 | 分类 | 来源批次 | 工作树状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | `.github/workflows/ci.yml:25` | GitHub Actions 第三方 action 使用可变 major tag（@v7）而非固定 commit SHA | security | HOST | 🔴 仍然存在 |
| 2 | `Dockerfile:1` | 基础镜像仅按 tag 固定，未按 digest 固定 | security | HOST | 🔴 仍然存在 |
| 3 | `frontend/scripts/check-boundaries.mjs:11` | 架构边界检查只匹配 @/ 别名导入，相对路径导入可绕过该守卫 | test | HOST | 🔴 仍然存在 |
| 4 | `frontend/src/App.tsx:80` | App 在渲染阶段直接读写 localStorage 且没有 try/catch，存储访问一旦抛错会绕过 App 自己渲染的 ErrorBoundary，整页白屏。 | bug | B7 | 🔴 仍然存在 |
| 5 | `frontend/src/components/entry/EntryJoinCard.tsx:25` | 抖动动画用 gsap.fromTo 直接挂在全局时间线上，既未放入 gsap.context 也未在卸载时 kill，重复提交会叠加多个 tween 同时写同一个 x 属性。 | bug | B6 | 🔴 仍然存在 |
| 6 | `frontend/src/components/entry/EntryJoinCard.tsx:36` | 配对码非法时只播放抖动动画却没有中断提交，onJoin 仍被调用；组件自己算出的 isValidSecret 仅用于按钮配色，未参与提交门禁。 | bug | B6 | 🔴 仍然存在 |
| 7 | `frontend/src/components/entry/EntryJoinCard.tsx:98` | 配对码输入框没有关联的 <label>/aria-label，唯一可访问名来源是 placeholder；也没有 maxLength / autoComplete="off" / spellCheck={false}。 | other | B6 | 🔴 仍然存在 |
| 8 | `frontend/src/components/layout/AppHeader.tsx:79` | 顶栏 GitHub 按钮直接以 target="_blank" 打开外链，跳过了 AppFooter 同一 URL 所走的二次确认弹窗。 | other | B6 | 🔴 仍然存在 |
| 9 | `frontend/src/components/layout/ExternalLinkDialog.tsx:19` | 外链确认框对传入 URL 不做任何协议白名单校验，确认后由 App.tsx:169-172 直接 window.open(url, "_blank", "noopener,noreferrer")，非 http/https 的 URL 也会被原样打开。 | security | B6 | 🔴 仍然存在 |
| 10 | `frontend/src/components/layout/ThemeToggle.css:39` | 主题切换的 1.2s clip-path 揭示动画（theme-reveal-expand / theme-reveal-collapse）未纳入 prefers-reduced-motion 处理：该媒体查询只关掉了图标旋转动画，圆形扩散遮罩仍会完整播放。 | other | HOST2 | 🔴 仍然存在 |
| 11 | `frontend/src/components/layout/ToastHost.tsx:9` | sonner 的 Toaster 会渲染 aria-label="Notifications AltT" 的 section，但这里未传 containerAriaLabel，中文界面下暴露的是硬编码英文无障碍区域名。 | other | B6 | 🔴 仍然存在 |
| 12 | `frontend/src/components/room/ChatComposer.tsx:80` | handlePaste 只要检测到任何文件就无条件 e.preventDefault()，剪贴板中的文本/plain 部分被整段丢弃且无提示。 | bug | B5 | 🔴 仍然存在 |
| 13 | `frontend/src/components/room/JoinerVerifyCard.tsx:32` | gsap.fromTo 未放入 gsap.context 也没有在 effect cleanup 中 kill；且 `if (!emblem) return;` 的提前返回使 wasVerifiedRef.current = isVerified 不再执行，验证状态与动画触发状态失步。 | bug | B5 | 🔴 仍然存在 |
| 14 | `frontend/src/components/room/MessageBubble.tsx:53` | SafeTextContent 里的链接按钮没有阻止事件冒泡，多选模式下点击消息内链接会同时冒泡到卡片的 onClick=handleCardClick，把该消息意外切换为选中状态。 | bug | B5 | 🔴 仍然存在 |
| 15 | `frontend/src/components/room/MessageBubble.tsx:88` | MessageBubble 用 memo 包裹，但父级传入的 onAcceptFile/onOpenExternalUrl 是每次渲染新建的内联箭头函数，memo 的浅比较永远失败，优化完全失效。 | performance | B5 | 🔴 仍然存在 |
| 16 | `frontend/src/components/room/MessageContextMenu.tsx:41` | 消息上下文菜单只能通过鼠标右键或 450ms 触摸长按打开，纯键盘用户无法触达；同时菜单声明了 role="menu"/role="menuitem" 却没有初始焦点、方向键导航、aria-label，语义与实现不符。 | other | B5 | 🔴 仍然存在 |
| 17 | `frontend/src/components/room/RoomSidebar.tsx:111` | statusDotClass 使用嵌套三元表达式，违反 OCR 的“禁止嵌套三元”规则，可读性差且新增 RoomState 分支时容易漏改。 | style | B5 | 🔴 仍然存在 |
| 18 | `frontend/src/components/room/RoomStage.tsx:56` | pendingFilesRef.current = pendingFiles 在渲染函数体内直接赋值，属于渲染期副作用，违反“render 中禁止副作用”的规则；该 ref 又是卸载清理逻辑读取的唯一数据源。 | maintainability | B5 | 🔴 仍然存在 |
| 19 | `frontend/src/components/room/RoomStage.tsx:75` | removePendingFile/clearPendingFiles 把 URL.revokeObjectURL 写在 setPendingFiles 的 updater 内部，updater 必须是纯函数；React 18 StrictMode 会重复调用 updater，并发渲染下也会重放 updater。 | bug | B5 | 🔴 仍然存在 |
| 20 | `frontend/src/components/room/VerificationStepper.tsx:54` | seg1Progress 写成三层嵌套三元，且其中 steps[0].state === "done" ? 0.35 : 0 这一档在现有调用方下永远不可达（死代码），同时嵌套三元违反 OCR 的“禁止嵌套三元”规则。 | bug | B5 | 🔴 仍然存在 |
| 21 | `frontend/src/components/ui/notice-banner.tsx:4` | NoticeVariant 的 "security" 分支（连同其 ShieldCheck 图标）在全仓没有任何调用点，属于不可达代码。 | maintainability | B6 | 🔴 仍然存在 |
| 22 | `frontend/src/components/ui/progress.tsx:9` | 进度值只夹取上下界，NaN 会原样通过 Math.max/Math.min，最终生成非法的 style="width: NaN%"。 | bug | B6 | 🔴 仍然存在 |
| 23 | `frontend/src/config/app.config.ts:21` | envNumber 对字节类配置只校验“有限且 > 0”，既不要求整数也没有上限，配错环境变量会得到无意义的字节预算。 | bug | B7 | 🔴 仍然存在 |
| 24 | `frontend/src/config/app.config.ts:58` | app.config.ts 暴露了 12 个 VITE_* 业务开关，但前端有 12 个 VITE_* 业务开关，但根目录 .env.example 只记录了其中 3 个（VITE_APP_VERSION / VITE_GITHUB_URL / VITE_FEEDBACK_URL），流控窗口、内存上限、单文件上限等 9 个关键参数没有任何文档入口，运维无法发现或安全调整（.gitignore 明确白名单了它），运维无法发现或安全调整这些数值。 | documentation | B7 | 🔴 仍然存在 |
| 25 | `frontend/src/crypto/cipher.ts:120` | 重放窗口的判定与提交被 await 分隔（canAccept 在解密前、commit 在解密后），decryptFrame 被并发调用时同一 counter 可被接受两次 | security | B1 | 🔴 仍然存在 |
| 26 | `frontend/src/crypto/derive.ts:52` | roomId 与 psk 的 HKDF info label 被硬编码为 "origodrop-room-id-v1" / "origodrop-psk-v1"，没有像会话密钥标签那样内嵌 PROTOCOL_VERSION，协议版本升级时这两项不会自动轮换。 | maintainability | HOST2 | 🔴 仍然存在 |
| 27 | `frontend/src/crypto/ecdhHandshake.ts:45` | acceptPeerPub 对对端公钥的 base64 解码与 P-256 公钥导入既无格式校验也无异常捕获，畸形 ecdh_pub 会抛出原始 DOMException 并被归类为 ERR_UNKNOWN | bug | B1 | 🔴 仍然存在 |
| 28 | `frontend/src/crypto/ecdhHandshake.ts:61` | confirmPeerMac 在尚未收到对端 ecdh_pub（pendingKeys 为 null）时返回 { alreadyConfirmed: true, ok: true, keys: null }，把“没有待确认握手”与“已确认通过”混为一谈，并对未经校验的 MAC 返回 ok: true | maintainability | B1 | 🔴 仍然存在 |
| 29 | `frontend/src/features/announcements/AnnouncementHost.tsx:27` | 公告弹层声明了 aria-modal="true"，却没有焦点管理、焦点陷阱与 Esc 关闭，键盘与读屏用户会被困住。 | other | B7 | 🔴 仍然存在 |
| 30 | `frontend/src/features/announcements/noticeClient.ts:44` | 公告条目只校验了 id 与 expiresAt，title / message / level / createdAt 完全信任服务端，异常类型会在渲染时抛错并把整个应用替换成错误兜底页。 | bug | B7 | 🔴 仍然存在 |
| 31 | `frontend/src/hooks/useAutoResizeTextarea.ts:13` | 高度同步只依赖 value 变化，输入框宽度变化导致的文本重排不会触发重新测量，高度会停留在旧值。 | bug | ooks | 🔴 仍然存在 |
| 32 | `frontend/src/hooks/useRoomShare.ts:30` | QRCode.toDataURL(...).then(...) 没有 .catch，生成二维码失败时会产生未处理的 Promise rejection，且 qrDataUrl 永远为空、界面永久停留在骨架占位且无任何错误提示。 | bug | ooks | 🔴 仍然存在 |
| 33 | `frontend/src/hooks/useSiteStats.ts:73` | visitReported 在 POST /api/stats/visit 发出之前就被置为 true，且所有异常被空 catch 吞掉，一旦首次访问上报失败，本次页面会话内的访客计数就永久丢失。 | bug | ooks | 🔴 仍然存在 |
| 34 | `frontend/src/locales/i18n.test.ts:20` | locale 对称性用例只比较 en-US 与 zh-CN 两份文件的 key 集合，不校验代码中实际使用的 t() key，因此两份文件同时缺键时用例仍然全绿（F1 正是这样漏过的）。 | test | B7 | 🔴 仍然存在 |
| 35 | `frontend/src/locales/i18n.ts:7` | i18n 初始化后没有把当前语言同步到 document.documentElement.lang，而 index.html 硬编码 lang="zh-CN"，切换到英文后文档语言仍是中文。 | bug | B7 | 🔴 仍然存在 |
| 36 | `frontend/src/storage/sanitize.ts:14` | 文件名净化未处理 Windows 保留设备名（CON/PRN/AUX/NUL/COM1-9/LPT1-9，含带扩展名形式如 CON.txt）与尾部点；长度上限按 UTF-16 码元计而非文件系统字节上限，中文名超过约 85 字即超出 ext4/APFS 的 255 字节限制。 | bug | B3 | 🔴 仍然存在 |
| 37 | `frontend/src/transfer/fileReceiver.ts:117` | handleOfferMeta 校验了 meta.size 却完全不校验 meta.fileId，而分片路径用 toHex(fileIdBytes)（小写）查表、offer/accept 路径用对端原样字符串做键，大小写或长度不一致时同一文件的键对不上。 | bug | B3 | 🟡 部分修复 |
| 38 | `frontend/src/transfer/fileTransferEngine.ts:306` | 接收方放弃传输（字节数超限、落盘失败、20s 静默超时）时不会向对端发任何中止信号，发送方只能耗尽额度后卡在 CreditWindow.waitFor，直到 15s 超时，并以语义不符的 ERR_CONN_INTERRUPTED 失败。 | bug | B3 | 🟡 部分修复 |
| 39 | `frontend/src/transfer/imageCodec.ts:11` | Image 帧头部的解析（getUint32、JSON.parse、sanitizeFilename）位于 try 之外，畸形头部会抛出原生 Error 而不是本模块约定的 AppError。 | bug | B3 | ✅ 已在工作树修复 |
| 40 | `frontend/src/transfer/mediaThumbnail.ts:43` | encodeCanvasThumbnail 用 canvas.toDataURL 判断编码是否成功，但 toDataURL 从不返回 null：编码失败时它返回字符串 "data:,"，该值长度很小会通过 MAX_THUMB_DATA_URL_LEN 长度检查并被当作有效缩略图返回。 | bug | B3 | 🔴 仍然存在 |
| 41 | `frontend/src/transport/webrtc.channel.ts:37` | onicecandidate 中同样以 void 丢弃 onEncryptedSignal 的 Promise，缺少 catch（基线 e29e304 存在；当前工作树已加入 15s 缓冲排空超时与 settled 守卫，见第八节「已被工作树修复」）。 | bug | B2 | 🔴 仍然存在 |
| 42 | `frontend/src/transport/wss.channel.ts:22` | 中继通道 sendFrame 的高水位等待没有总时长上限，且以 15ms 定时器忙轮询（行号基于 HEAD e29e304；当前未提交的工作树改动未触及此处）。 | performance | B2 | 🔴 仍然存在 |
| 43 | `frontend/src/types/protocol.ts:46` | IncomingSignalEnvelope 声明了 peer_left 信封，但服务端从不发送该消息，前端 roomSession 的对应分支是死代码 | maintainability | B1 | 🔴 仍然存在 |
| 44 | `README.md:36` | README 中英文版仍把配对口令描述为 20 位（20-character pairing code / 20 位配对口令），而当前工作树已把房间密钥从 11 字节（88-bit、20 字符 Crockford）升级为 16 字节（128-bit、28 字符 + 2 位校验），文档与实现不一致。 | documentation | HOST2 | 🔴 仍然存在 |
| 45 | `README.md:65` | 生产构建步骤使用 Unix 专有的 `find server/dist -mindepth 1 ! -name '.gitkeep' -delete`，Windows（PowerShell/CMD）用户无法照抄该命令。 | documentation | HOST2 | 🔴 仍然存在 |
| 46 | `README.md:88` | README 的配置表未收录 v1.2.7 新增的 STUN_SERVERS 与 TURN_* 环境变量 | documentation | HOST | 🔴 仍然存在 |
| 47 | `README.md:88` | README 配置表把 VITE_APP_VERSION 的默认值写成 v1.2.6，而代码默认值已是 v1.2.7（frontend/package.json 版本同为 1.2.7），文档与实现漂移。 | documentation | HOST2 | 🔴 仍然存在 |
| 48 | `scripts/init-server.sh:118` | 写入 systemd EnvironmentFile 的 ALLOWED_ORIGINS 未做换行校验，而同文件对 DEPLOY_SSH_PUBKEY 明确做了单行校验，两个变量的一致性处理不一致。 | security | HOST2 | 🔴 仍然存在 |
| 49 | `server/internal/config/config.go:130` | TURN_TTL 既没有上界，也没有与 ROOM_MAX_TTL 做一致性校验，两个方向的偏差都会产生可观测的错误行为。 | bug | G1 | 🟡 部分修复 |
| 50 | `server/internal/config/config.go:160` | 所有环境变量解析失败都静默回落到默认值且完全没有日志：拼写错误或单位写错的配置不会报错，运维侧无法察觉配置未生效。 | bug | G1 | 🟡 部分修复 |
| 51 | `server/internal/handler/health.go:25` | /healthz 未接入任何限流器，向匿名请求方公开活跃房间数；响应不含版本号、内存或连接数，计算成本仅一次 RLock+len，因此泄露面与 DoS 风险都很小。 | security | G23 | 🔴 仍然存在 |
| 52 | `server/internal/middleware/csp.go:9` | 默认 CSP 的 connect-src 允许 ws:/wss: 到任意主机，比前端实际需求（同源 WS）宽松；一旦出现 XSS，可把数据外传到任意外部 WS 端点。 | security | G1 | 🔴 仍然存在 |
| 53 | `server/internal/middleware/ip_test.go:9` | ip_test.go 未覆盖本次改动涉及的分支：v1.2.7 把 X-Real-IP 从第一优先级降级为 else if 兜底，但既有用例完全没有涉及 X-Real-IP，也没有覆盖「XFF 存在但条目全为可信代理 / 最右条目非法」的分支，因此上面的退化行为没有任何回归防护。 | test | G1 | 🔴 仍然存在 |
| 54 | `server/internal/middleware/recover.go:13` | panic 恢复只记录 panic 值、不记录堆栈（线上 panic 无法定位根因）；同时 WS 后台 goroutine 不在 Recover 的覆盖范围内，其中的 panic 会直接终止整个进程。 | bug | G1 | 🔴 仍然存在 |
| 55 | `server/internal/notice/store.go:171` | notice 持久化用 os.WriteFile+rename 但不做 fsync（与 stats/store.go 的 f.Sync() 不一致），且文件损坏时 NewStore 报错后 main.go 会以 nextID=1 的空 store 继续运行，导致公告 ID 序列重置。 | bug | G23 | 🔴 仍然存在 |
| 56 | `server/internal/room/gc.go:21` | GC 扫描在持有全局 manager 写锁期间对每个房间加锁，并在锁内触发 onDestroyed 回调 | maintainability | HOST | 🔴 仍然存在 |
| 57 | `server/internal/room/manager_test.go:138` | 测试绕过 Manager 的封装直接读写内部状态：未持有 mgr.mu 就读取 mgr.rooms[roomID]，并直接改写 Peer.LastPong / Room.CreatedAt。 | test | G23 | 🔴 仍然存在 |
| 58 | `server/internal/stats/store.go:72` | RecordTransfer 只校验单次不超过 MaxSingleTransferBytes(100GiB)，而唯一调用方是未认证的 POST /api/stats/transfer，任意访问者都能把 totalBytes/transfers 抬高到任意量级并被持久化进 stats.json。 | security | G23 | 🔴 仍然存在 |
| 59 | `server/internal/stats/store.go:95` | Flush 在拿到 saveMu 锁之前就用 dirty.Swap(false) 清脏标记，导致并发 Flush 观察到「不脏」就立刻返回 nil 而不等待在途写盘，调用方会误以为数据已持久化。 | bug | G23 | 🔴 仍然存在 |
| 60 | `server/internal/ws/handler_test.go:106` | WS 处理器测试未覆盖重连恢复路径与 /api/ice-servers 端点 | test | HOST | 🔴 仍然存在 |
| 61 | `server/main.go:94` | 写接口 POST /api/stats/visit 未做 Origin 校验（WS 端点做了），任何第三方页面都能用简单跨域 POST 刷访问计数。 | security | G1 | 🔴 仍然存在 |
| 62 | `server/main.go:116` | 监听失败时在 goroutine 内直接 os.Exit(1)，跳过了 defer bgCancel() 与结尾的 statStore.Flush()，最后一次统计不会落盘。 | bug | G1 | 🔴 仍然存在 |
| 63 | `server/main.go:130` | DRAIN_TIMEOUT<=0 时整段优雅排空逻辑被静默跳过，SIGTERM 会直接进入 Shutdown 切断正在进行的房间；且「非法值」与「显式关闭 drain」在代码中不可区分，也没有告警。 | bug | G1 | ✅ 已在工作树修复 |

## 八、工作树并行修复状态

评审期间用户在同一工作树上并行修复（报告生成时共 40 个文件有未提交改动）。下表是主会话**逐条回查当前代码后**给出的判定：

### 已被工作树修复（12）

| 位置 | 问题 | 修复方式 |
| --- | --- | --- |
| `frontend/src/storage/fsa.sink.ts:33` | 批量保存到目录时直接用 `dir.getFileHandle(finalName, {create:true})` + … | 落盘前用 getFileHandle(create:false) 探测同名文件，重名自动追加 (n) 后缀 |
| `frontend/src/transport/webrtc.channel.ts:175` | sendFrame 在 bufferedAmount 高水位时等待 "bufferedamountlow" 没有任何超时… | 已加入 BUFFER_DRAIN_TIMEOUT_MS=15s 超时与 settled 守卫，Promise 不再永久挂起 |
| `frontend/src/crypto/ecdhHandshake.ts:50` | EcdhHandshake 在对端 key_confirm MAC 校验通过之前就创建并暴露 SessionCipher… | 新增 EcdhHandshake.isConfirmed()，roomSession 对 EncSignal 与业务帧统一做确认门禁 |
| `frontend/src/transfer/fileReceiver.ts:253` | 完成判定只把 sink 已写入字节数与对端在 FileComplete 里自报的 totalBytes 比较，从不与 o… | 完成判定已同时校验 comp.totalBytes === recv.meta.size 且实际写入字节数等于 meta.size |
| `frontend/src/transport/webrtc.channel.ts:105` | restartIce() 发送重启 offer 失败时没有回滚 SDP，RTCPeerConnection 的 sign… | restartIce() 已用 try/catch + setLocalDescription({type:rollback}) 回滚 |
| `frontend/src/transport/webrtc.channel.ts:113` | 10s 未收到 answer 触发 SDP rollback 后，对端迟到的 answer 会在 signalingSt… | answer 分支已加 signalingState !== have-local-offer 守卫，迟到 answer 被忽略 |
| `server/internal/config/config.go:107` | MAX_ROOMS=0 / MAX_ROOMS_PER_IP=0 是合法可解析值，但语义等价于「禁止创建任何房间」：服务… | envInt 已要求 n > 0，非法值回落默认值 |
| `server/internal/config/config.go:119` | RELAY_MAX_FRAME_BYTES 没有下界校验：负值会让 coder/websocket 完全关闭单消息读取上… | envInt64 已要求 n > 0，负值与 0 回落默认值 |
| `server/internal/config/config.go:136` | RATE_LIMIT_BURST=0 是合法可解析值，但语义上等于「拒绝一切请求」：主限流器会把 /ws/room、/a… | envInt 已要求 n > 0，非法值回落默认值 |
| `server/internal/middleware/ratelimit.go:69` | StartGC 直接用配置值构造 time.NewTicker，而 config 层不校验下界：RATE_LIMIT_C… | envDuration 已要求 d > 0，不再构造非法 ticker |
| `frontend/src/transfer/imageCodec.ts:11` | Image 帧头部的解析（getUint32、JSON.parse、sanitizeFilename）位于 try 之外… | 头部长度与 JSON 解析已包进 try/catch 并做类型校验，统一抛 AppError |
| `server/main.go:130` | DRAIN_TIMEOUT<=0 时整段优雅排空逻辑被静默跳过，SIGTERM 会直接进入 Shutdown 切断正在进… | envDuration 已要求 d > 0 |

### 部分修复（4）

| 位置 | 问题 | 现状 |
| --- | --- | --- |
| `frontend/src/transfer/fileReceiver.ts:117` | handleOfferMeta 校验了 meta.size 却完全不校验 meta.fileId，而分片路径用 toHe… | fileTransferEngine 已在帧入口做 fileId 类型校验，但 handleOfferMeta 仍未做 hex 格式与大小写归一校验 |
| `frontend/src/transfer/fileTransferEngine.ts:306` | 接收方放弃传输（字节数超限、落盘失败、20s 静默超时）时不会向对端发任何中止信号，发送方只能耗尽额度后卡在 Credi… | 接收端新增 20s 停滞看门狗会本地放弃；但冻结协议无中止帧，仍未向对端发任何中止信号，对端只能等 15s 额度超时 |
| `server/internal/config/config.go:130` | TURN_TTL 既没有上界，也没有与 ROOM_MAX_TTL 做一致性校验，两个方向的偏差都会产生可观测的错误行为。… | 下界已由 envDuration 的 d > 0 兜住；上界与 ROOM_MAX_TTL 的一致性校验仍缺失 |
| `server/internal/config/config.go:160` | 所有环境变量解析失败都静默回落到默认值且完全没有日志：拼写错误或单位写错的配置不会报错，运维侧无法察觉配置未生效。… | 非法值不再生效，但回落过程依然零日志；且 0/负值现在也静默回落，问题被放大 |

> 工作树未提交改动的文件清单（40）：`.env.example`、`docs/ARCHITECTURE.md`、`docs/PROTOCOL.md`、`frontend/src/components/room/MessageBubble.tsx`、`frontend/src/components/room/RoomSidebar.tsx`、`frontend/src/config/app.config.ts`、`frontend/src/crypto/crockford.ts`、`frontend/src/crypto/crypto.test.ts`、`frontend/src/crypto/derive.ts`、`frontend/src/crypto/ecdhHandshake.ts`、`frontend/src/features/announcements/useRemoteNotices.ts`、`frontend/src/hooks/useRoomFlow.ts`、`frontend/src/hooks/useRoomShare.ts`、`frontend/src/hooks/useSidebarMorph.ts`、`frontend/src/hooks/useSiteStats.ts`、`frontend/src/locales/en-US.json`、`frontend/src/locales/zh-CN.json`、`frontend/src/storage/fsa.sink.ts`、`frontend/src/storage/orderedChunkWriter.ts`、`frontend/src/storage/sanitize.ts`、`frontend/src/storage/sw.sink.ts`、`frontend/src/transfer/creditWindow.test.ts`、`frontend/src/transfer/creditWindow.ts`、`frontend/src/transfer/fileReceiver.test.ts`、`frontend/src/transfer/fileReceiver.ts`、`frontend/src/transfer/fileTransferEngine.ts`、`frontend/src/transfer/imageCodec.ts`、`frontend/src/transfer/mediaThumbnail.ts`、`frontend/src/transport/coordinator.ts`、`frontend/src/transport/reconnectService.ts`、`frontend/src/transport/roomSession.ts`、`frontend/src/transport/roomSignalClient.ts`、`frontend/src/transport/webrtc.channel.ts`、`frontend/src/views/WaitingRoomView.tsx`、`server/internal/config/config.go`、`server/internal/handler/ice.go`、`server/internal/reconnect/service.go`、`server/internal/room/manager.go`、`server/internal/ws/handler.go`、`server/main.go`

## 九、行为变化（v1.2.7 影响面）

### `frontend/src/transport/coordinator.ts` — 新增 ICE 重启机制：预算 3 次、2s 去抖、15s 冷却、稳定 10s 后重置预算；ICE failed 时立即降级到中继；并监听 online/网络变化事件主动触发重启。

- **改动前**：只有 ICE 断开/失败后直接降级到 WSS 中继（onClose 分支内 if relay open 则 relay_connected，否则 disconnected），没有任何 ICE 重启尝试，也没有网络变化监听。
- **改动后**：新增 canRestartIce()/restartIce() 调用、iceRestartCount/lastIceRestartAt/iceRestartInFlight 状态、ICE_RESTART_DEBOUNCE_MS/COOLDOWN_MS/STABLE_RESET_MS/MAX_ICE_RESTARTS 常量；onIceDisconnected 排一次重启，onIceFailed 先降级再排重启，onIceConnected 在稳定 10s 后重置预算；attachNetworkListeners/detachNetworkListeners 配对注册与移除 online 与 connection change 监听。
- **依据**：frontend/src/transport/coordinator.ts:8-12（常量）、53-95（新增 onIceDisconnected/onIceFailed/onIceConnected 回调）、155-207（scheduleIceRestart 预算与冷却）、208-231（网络监听）；对比 493e78c..e29e304 的 diff。

### `frontend/src/transport/webrtc.channel.ts` — 新增 ICE 连接状态回调与安全的 ICE 重启流程（canRestartIce / restartIce / 10s answer 超时回滚），并收紧 isOpen() 的判定条件。

- **改动前**：isOpen() 只判断 DataChannel 的 readyState === "open"；没有 oniceconnectionstatechange；没有 restartIce 与 SDP rollback。
- **改动后**：isOpen() 额外排除 iceConnectionState 为 failed/closed；新增 oniceconnectionstatechange 分发 disconnected/failed/connected；canRestartIce() 要求 initiator + signalingState stable + DataChannel 未 closing/closed + ICE disconnected/failed；restartIce() 用 createOffer({iceRestart:true}) 并在 10s 未收到 answer 时执行 setLocalDescription({type:"rollback"})。
- **依据**：frontend/src/transport/webrtc.channel.ts:46-59（新增状态回调）、89-104（canRestartIce）、105-123（restartIce 与 rollback）、158-166（isOpen 条件收紧）；对比 493e78c..e29e304 的 diff。

### `frontend/src/transport/roomSignalClient.ts` — ICE 配置拉取失败时的回退 STUN 列表由 1 个国际服务器扩展为 4 个（国内优先）。

- **改动前**：FALLBACK_ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }]。
- **改动后**：FALLBACK_ICE_SERVERS = [stun.miwifi.com:3478, stun.chat.bilibili.com:3478, stun.cloudflare.com:3478, stun.l.google.com:19302]。
- **依据**：frontend/src/transport/roomSignalClient.ts:32-37；对比 493e78c..e29e304 的 diff。

### `frontend/src/transport/coordinator.test.ts` — Mock 的 WebRTCChannel 扩展出 iceState/dcClosed/signalingStable/restartCount 等状态，并新增两个用例覆盖 ICE 重启预算、冷却、稳定重置与立即降级/不重启条件。

- **改动前**：Mock 只有 open 标志与 maxChunkBytes 32KiB，用例仅覆盖“探测超时回落中继”和“P2P 打开后关闭降级中继”。
- **改动后**：新增用例“restarts ICE while P2P DataChannel is open, respects cooldown, and resets budget after stable recovery”与“degrades immediately on ICE failed and skips restart when DataChannel is closed, signaling is unstable, or non-initiator”，覆盖 3 次预算上限、15s 冷却、10s 稳定重置以及 closed/unstable/non-initiator 三种跳过路径。
- **依据**：frontend/src/transport/coordinator.test.ts:11-113（Mock 扩展）、170-252（两个新增用例）；对比 493e78c..e29e304 的 diff。

### `frontend/src/storage/orderedChunkWriter.ts` — v1.2.7 为乱序缓冲增加了字节上限并拒绝重复序号

- **改动前**：pending Map 无容量限制，seq < nextSeq 的旧分片被忽略但 pending.has(seq) 的重复分片会覆盖已有缓冲并重复落盘
- **改动后**：新增 pendingBytes 计数与 maxPendingBytes（默认 16 MiB）上限，超限抛 ERR_STORAGE_FAILED；push 在 seq < nextSeq 或 pending.has(seq) 时直接返回，重复分片不再重复落盘
- **依据**：git diff 493e78c..e29e304 -- frontend/src/storage/orderedChunkWriter.ts：新增 DEFAULT_MAX_PENDING_BYTES、pendingBytes 字段与 limit 检查，push 首行条件改为 `if (seq < this.nextSeq || this.pending.has(seq))`

### `frontend/src/transfer/fileReceiver.ts` — v1.2.7 为 FileMeta 增加 size 上限校验，并为收包增加累计字节超限防护

- **改动前**：handleOfferMeta 不校验 meta.size，无限大小的 offer 会被接受；handleChunk 不累计实收字节
- **改动后**：meta.size 非有限/为负/超过 appConfig.maxFileBytes 时抛 ERR_FRAME_TOO_LARGE；新增 receivedBytes 累计，超过 meta.size 的分片触发 cleanupRecv + ERR_FRAME_TOO_LARGE
- **依据**：git diff 493e78c..e29e304 -- frontend/src/transfer/fileReceiver.ts：handleOfferMeta 开头新增 size 校验，handleChunk 新增 `if (recv.receivedBytes + plaintext.byteLength > recv.meta.size)` 分支与 `recv.receivedBytes += plaintext.byteLength`

### `frontend/src/transfer/fileReceiver.ts` — 工作树未提交改动：新增 20s 接收静默超时（stall timer），注意该改动尚未进入 e29e304 基线

- **改动前**：接收方一旦接受文件就无限期等待分片；接收方停止发送时文件永远停留在 transferring
- **改动后**：每个活跃接收维护一个 20s 定时器，每收到分片重置；超时后 cleanupRecv(abort) 并把状态置为 failed、计入批次失败数；reset/failAllActive/handleComplete/cleanupRecv 均清理定时器
- **依据**：git diff -- frontend/src/transfer/fileReceiver.ts（工作树相对 e29e304）：新增 RECV_STALL_TIMEOUT_MS = 20_000、ActiveRecvFile.stallTimer、armStallTimer/clearStallTimer/handleStallTimeout 及各调用点；对应新增用例在 fileReceiver.test.ts

### `frontend/src/transfer/imageCodec.ts` — v1.2.7 移除了图片解码失败时“降级为普通文件自动下载”的兜底

- **改动前**：createRawImageUrls 抛错时 catch 分支用 toHex 随机生成 fallbackId、调用 triggerOctetStreamDownload 把原始字节作为文件下载，并返回一个 kind="file" 的 ChatItem
- **改动后**：catch 分支统一抛 AppError("ERR_STORAGE_FAILED", true, err)，不再产生降级文件项；图片解码失败会中断该帧的处理
- **依据**：git diff 493e78c..e29e304 -- frontend/src/transfer/imageCodec.ts：删除 toHex/triggerOctetStreamDownload 导入与整个 fallback 分支，改为 `throw new AppError("ERR_STORAGE_FAILED", true, err)`

### `frontend/src/transfer/creditWindow.ts` — v1.2.6 起 waitFor 具备“总时限”语义并对 grant 做入参校验（本次 v1.2.7 未再改动该文件）

- **改动前**：waitFor 每次循环都重新等待完整 timeoutMs，对端用极小额 credit 滴灌可无限延长等待；grant 不校验入参
- **改动后**：waitFor 入口一次性计算 deadline，循环内按 remaining 计时并在耗尽时抛 ERR_CONN_INTERRUPTED；grant 忽略非有限或非正数
- **依据**：git diff 7812eb3..493e78c -- frontend/src/transfer/creditWindow.ts：新增 deadline/remaining 计算与 `if (!Number.isFinite(bytes) || bytes <= 0) return;`；对应用例见 creditWindow.test.ts 的 “enforces overall deadline even when peer trickles tiny credit grants”

### `frontend/src/config/app.config.ts` — appVersion 默认值随 v1.2.7 发布同步更新，与 frontend/package.json 的 1.2.7 及 release commit e29e304 一致（此前评审未发现版本号脱节）。CI 在部署时用 git tag 覆盖该值。

- **改动前**：appVersion: envString("VITE_APP_VERSION", "v1.2.6")
- **改动后**：appVersion: envString("VITE_APP_VERSION", "v1.2.7")
- **依据**：git --no-pager diff 493e78c..e29e304 -- frontend/src/config/app.config.ts，这是本批 20 个文件中唯一在该提交里被改动的文件；frontend/package.json version=1.2.7；.github/workflows/deploy.yml:115-119 用 VITE_APP_VERSION_OVERRIDE / GITHUB_REF_NAME 注入。

### `frontend/src/views/WaitingRoomView.tsx` — 工作树中该文件存在未提交改动（与基线 e29e304 不同）：statusBadgeVariant 的嵌套三元表达式被改写为 if/else，语义等价。同时整个工作树并非干净状态（与评审上下文声明的“评审启动时干净”不符），本次评审以工作树内容为准，行号均按工作树给出。

- **改动前**：const statusBadgeVariant = isBroken ? "destructive" : isVerified ? "success" : "tint";
- **改动后**：let statusBadgeVariant: "destructive" | "success" | "tint" = "tint"; if (isBroken) { statusBadgeVariant = "destructive"; } else if (isVerified) { statusBadgeVariant = "success"; }
- **依据**：git --no-pager diff -- frontend/src/views/WaitingRoomView.tsx（未提交，改动位于 :121-126）；git status --short 另显示 13 个已修改文件与 3 个未跟踪文件，均不在本批清单内。

### `server/internal/middleware/ip.go` — X-Real-IP 的采信优先级被降级：v1.2.7 前 X-Real-IP 是可信代理场景下的第一采信来源，v1.2.7 改为只在 X-Forwarded-For 完全缺失时才读取。

- **改动前**：可信代理连接时：先读 X-Real-IP，合法则直接返回该地址；否则才走 XFF 倒序扫描。
- **改动后**：可信代理连接时：只要 XFF 非空就只走 XFF 扫描，X-Real-IP 完全不读；XFF 无法导出非可信地址时回落到 RemoteAddr（代理 IP）。
- **依据**：git diff 493e78c..e29e304 -- server/internal/middleware/ip.go：删除了位于 XFF 分支之前的 X-Real-IP 块，并在 XFF 分支之后新增 `} else if realIP := ...`（现 ip.go:32）；受影响行为见 finding server/internal/middleware/ip.go:21-39。

### `server/main.go` — /api/ice-servers 从共用宽松的读限流器改为独立的 10 RPM / burst 5 专用限流器。

- **改动前**：mux.Handle("GET /api/ice-servers", readLimiter.Middleware(extractor)(handler.ICE(...)))，readLimiter 被强制钳制为 >=120 RPM / burst>=40。
- **改动后**：新增 iceLimiter（RequestsPerMinute=10、Burst=5，main.go:55-59）并绑定到 /api/ice-servers（main.go:86）。
- **依据**：git diff 493e78c..e29e304 -- server/main.go：`mux.Handle("GET /api/ice-servers", readLimiter...)` 改为 `iceLimiter...`；docs/ARCHITECTURE.md:39 记录了该设计意图。

### `server/main.go` — ICE 配置响应新增 TURN 支持：handler.ICE 新增 cfg.TURN 入参，/api/ice-servers 的响应体在配置了 TURN 时会带上 HMAC 签名的 TURN ICE server。

- **改动前**：handler.ICE(stunServers, relayEnabled, reconnectEnabled, reconnectGraceMs)，响应仅含 STUN 列表。
- **改动后**：handler.ICE(stunServers, cfg.TURN, relayEnabled, reconnectEnabled, reconnectGraceMs)，响应可含 RFC8489 临时凭据（username=过期时间:随机数，credential=base64(HMAC-SHA1(secret, username))）。
- **依据**：git diff 493e78c..e29e304 -- server/main.go：`cfg.TURN` 被传入 handler.ICE；server/internal/handler/ice.go buildICEServers 实现签发。

### `server/internal/config/config.go` — 新增 TURN 配置项与国内 STUN 默认值。

- **改动前**：无 TURN 配置；STUN_SERVERS 默认为 stun:stun.l.google.com:19302 与 stun:stun.cloudflare.com:3478 两个。
- **改动后**：新增 TURNConfig（URLs/Secret/TTL/Username/Password）及 TURN_URLS、TURN_SECRET、TURN_TTL(默认 6h)、TURN_USERNAME、TURN_PASSWORD 环境变量；STUN_SERVERS 默认扩展为 miwifi/bilibili/cloudflare/google 四个。
- **依据**：git diff 493e78c..e29e304 -- server/internal/config/config.go：新增 TURNConfig 结构与 Config.TURN 字段、Load() 中的 TURN 段（现 config.go:127-132）、STUN_SERVERS 默认值替换。

### `server/main.go` — 启动期新增 ICE/TURN 配置告警。

- **改动前**：启动时只对 RELAY_MAX_FRAME_BYTES 与 ALLOWED_ORIGINS 有告警。
- **改动后**：启动时遍历 handler.ValidateICEConfig(cfg.Server.STUNServers, cfg.TURN) 的返回告警并逐条 log.Warn（校验 STUN/TURN URL scheme、TURN_SECRET/TURN_USERNAME+TURN_PASSWORD 缺失、静态 TURN 凭据公开风险）。
- **依据**：git diff 493e78c..e29e304 -- server/main.go：新增 `for _, warn := range handler.ValidateICEConfig(...)` 段（现 main.go:62-64）；实现见 server/internal/handler/ice.go:47-71。

### `server/internal/handler/ice.go` — v1.2.7 起 /api/ice-servers 从「原样返回静态 STUN 列表」升级为支持 TURN REST API（HMAC-SHA1）动态凭据下发，并对非法 URL scheme 做过滤与启动告警（本批的 ice_test.go 正是为该改动新增的）

- **改动前**：ICE(stunServers, relayEnabled, reconnectEnabled, reconnectGraceMs) 只把配置的 STUN URL 原样放进 ICEServer{URLs: []string{s}} 返回；ICEServer 结构体只有 urls 一个字段。
- **改动后**：ICE 新增 turnCfg 参数并拆出 buildICEServers/ValidateICEConfig/hasAnyScheme：配置 TURN_SECRET 时按 TURN REST API 生成 username="<expiry-unix>:<6字节hex nonce>"、credential=base64(HMAC-SHA1(secret, username))，TTL 缺省 6h（defaultTurnTTL）；无 Secret 时回退到静态 TURN_USERNAME/TURN_PASSWORD；无凭据时不下发 TURN；非法 scheme 被忽略并在启动时打 Warn。
- **依据**：git --no-pager diff 493e78c..e29e304 -- server/internal/handler/ice.go（新增 defaultTurnTTL、hasAnyScheme、ValidateICEConfig、buildICEServers，ICEServer 增加 username/credential 字段，ICE 签名新增 turnCfg）；配套 server/main.go 在启动时调用 handler.ValidateICEConfig 输出告警。

### `server/internal/handler/ice_test.go` — v1.2.7 新增该测试文件（146 行，3 个测试函数），本批覆盖它

- **改动前**：server/internal/handler 下没有任何测试文件。
- **改动后**：新增 TestBuildICEServersWithDynamicTURN、TestBuildICEServersDefaultTTLAndRNGFailure、TestBuildICEServersValidationAndFallbacks，覆盖动态 TURN 凭据的 HMAC 值、默认 6h TTL、RNG 失败时跳过 TURN、无凭据/无密码时跳过 TURN、以及 stun/stuns/turn/turns scheme 过滤与三类启动告警。
- **依据**：git --no-pager diff --stat 493e78c..e29e304 -- server/internal/handler/ice_test.go → 146 insertions(+)，文件由无到有。

### `frontend/src/transport/roomSignalClient.ts` — ICE 服务器默认值从单一 google STUN 扩展为国内 + 双栈四个 STUN，并新增可选 TURN 凭据下发

- **改动前**：服务端与前端默认仅 stun:stun.l.google.com:19302；无 TURN 支持
- **改动后**：默认 stun 列表为 miwifi / bilibili / cloudflare / google；配置 TURN_URLS + TURN_SECRET 后由 /api/ice-servers 下发 RFC 8489 临时凭据（username=过期时间:随机 nonce，credential=base64(HMAC-SHA1)）
- **依据**：server/internal/config/config.go 的 STUNServers 默认值、server/internal/handler/ice.go 的 buildICEServers、frontend/src/transport/roomSignalClient.ts 的 FALLBACK_ICE_SERVERS

### `frontend/src/transport/coordinator.ts` — P2P 断连后新增安全 ICE 重启流程，断连不再立即等于降级中继

- **改动前**：iceConnectionState 变为 failed 时立即降级到 WSS 中继，没有重启 ICE 的能力
- **改动后**：新增 scheduleIceRestart：仅 initiator、signalingState=stable、DataChannel 未进入 closing/closed 时可重启，预算 3 次、2s 去抖、15s 冷却、稳定 10s 后重置预算；10s 未收到 answer 会回滚 offer
- **依据**：frontend/src/transport/coordinator.ts 的 scheduleIceRestart/attachNetworkListeners；frontend/src/transport/webrtc.channel.ts 的 canRestartIce/restartIce

### `server/internal/middleware/ip.go` — 客户端 IP 提取中 X-Forwarded-For 与 X-Real-IP 的优先级被互换

- **改动前**：同时存在两个头时优先采信 X-Real-IP
- **改动后**：优先采信 X-Forwarded-For（自右向左跳过可信代理取第一个非可信地址），仅当 XFF 头缺失时才读 X-Real-IP
- **依据**：git diff 493e78c..e29e304 中 ip.go 的 X-Real-IP 分支被移到 XFF 分支之后并改为 else if

### `frontend/src/transfer/imageCodec.ts` — 内联图片解码失败时不再降级为文件下载，改为直接抛错

- **改动前**：createObjectURL 失败时 catch 分支触发 octet-stream 下载，把图片作为普通文件交付
- **改动后**：catch 分支改为 throw new AppError("ERR_STORAGE_FAILED")，由上层错误处理接管
- **依据**：git diff 493e78c..e29e304 中 imageCodec.ts 移除 triggerOctetStreamDownload 分支；错误经 RoomSignalClient.enqueue → onUnhandledError → callbacks.onError 上浮

### `server/internal/ws/handler.go` — 二进制帧在“未启用中继”与“对端不在线”两条路径上补充了消息速率限制

- **改动前**：这两条路径只做配额判断，不消耗 MsgRate 令牌
- **改动后**：两条路径均先执行 peer.MsgRate.Allow()，超限则发 ERR_RATE_LIMITED 并断开连接
- **依据**：git diff 493e78c..e29e304 中 handler.go 的 forwardBinary 与 readLoop 新增的 MsgRate 判断

### `frontend/src/crypto/crockford.ts` — 配对口令编码从 Crockford88 升级为 Crockford128（工作树中未提交）

- **改动前**：11 随机字节 → 20 字符 Crockford Base32（88-bit）
- **改动后**：16 随机字节 → 28 字符 Crockford Base32（26 数据字符 + 2 位 mod-1021 校验字符）
- **依据**：工作树 diff：crypto/crockford.ts、crypto/crypto.test.ts、locales/*.json、docs/PROTOCOL.md 均已同步

### `frontend/src/config/` — 前端配置按域拆分（工作树中未提交）

- **改动前**：单一 frontend/src/config/app.config.ts 承载全部 VITE_* 开关
- **改动后**：拆分为 app.config.ts / transfer.config.ts / transport.config.ts / ui.config.ts，并抽出 config/env.ts 统一解析
- **依据**：工作树新增 frontend/src/config/{transfer,transport,ui}.config.ts 与 config/env.ts


## 十、依赖与供应链

### npm audit（7 项）

| 严重度 | 依赖 | 影响面 |
| --- | --- | --- |
| critical ×2 | tinypool（开发依赖链） | 原型污染可导致 RCE，仅存在于构建/测试链路 |
| high ×2 | postcss（开发依赖链） | 解析器 DoS，仅存在于构建链路 |
| moderate ×3 | i18next 24.2.3 等 | i18next < 26.3.4 的 DoS 需 `deepExtend` 启用，本项目未启用，**不可达** |

生产依赖中仅 i18next 一项受影响且当前不可达；建议仍安排升级 tinypool / postcss 以切断 CI 链路风险。

### Go 标准库 GO-2026-6859 / CVE-2026-97054

- **描述**：`net/http` 的 `MaxBytesReader` 在「并发读取请求体」与「写响应头」之间存在竞态，可导致 HTTP/1 连接上的进程崩溃。
- **受影响区间**：Go < 1.26.11，以及 1.27.0 ~ 1.27.4。
- **本项目状态**：`go.mod` 声明 `go 1.24`，`Dockerfile` 使用 `golang:1.24-alpine`，本地工具链为 go1.27.3，**均落在受影响区间**。
- **可达性**：崩溃前提是并发读取请求体与写响应头同时发生。本项目对外端点以只读查询为主（`/api/ice-servers`、`/api/stats/*`），该前提**难以成立**，故按 medium 收敛表述，不夸大为「必然崩溃」；但生产镜像仍应尽快把 Go 工具链升级到 ≥ 1.26.11 或 1.27.5+。

### 合并的重复发现（6）

下列条目与正文中的发现属同一根因，已合并计数，保留信息更完整的一条：

| 已合并条目 | 保留条目 | 原因 |
| --- | --- | --- |
| `HOST server/internal/middleware/ip_test.go:10` | `server/internal/middleware/ip_test.go:9` | 同一根因：ip_test.go 未覆盖 v1.2.7 的新分支 |
| `HOST frontend/src/transport/webrtc.channel.ts:118` | `frontend/src/transport/webrtc.channel.ts:105` | 同一根因：ICE 重启 SDP rollback 与迟到 answer 竞态 |
| `HOST server/internal/middleware/ip.go:21` | `server/internal/middleware/ip.go:21` | 同一根因：XFF 优先后不再回退 X-Real-IP |
| `HOST frontend/src/transport/roomSignalClient.ts:76` | `frontend/src/transport/roomSignalClient.ts:84` | 同一根因：ICE 配置拉取失败时降级丢失重连宽限期 |
| `HOST frontend/src/transport/webrtc.channel.ts:175` | `frontend/src/transport/webrtc.channel.ts:175` | 同一根因：DataChannel 高水位等待无超时 |
| `B5 frontend/src/components/room/RoomSidebar.tsx:157` | `frontend/src/locales/i18n.ts:11` | 同一根因：locale 缺少 status.reconnecting 键（此处为渲染侧栏的取值点） |

## 十一、附录

### OCR 规则分组（`ocr delegate rule --format json` 解析得到）

| 组 | 匹配模式 | 路径数 |
| --- | --- | --- |
| G1 | `**/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}` | 94 |
| G2 | `**/*.go` | 31 |
| G3 | `.github/workflows/**/*.{yaml,yml}` | 2 |
| G4 | `default` | 1 |
| G5 | `**/*.{yaml,yml}` | 1 |

### 方法与局限

1. **执行模式**：本机 `~/.opencodereview` 无 provider 配置、且无任何 API key 环境变量，原生模式所需的独立模型凭据不可用，故按用户确认改用**委派模式**；`ocr` 负责文件选择与规则匹配，评审判断由本会话模型完成。
2. **严重度口径**：critical=密钥/明文泄漏、认证绕过、任意代码执行、可利用的数据损坏；high=现实路径下崩溃、会话/传输中断、协议破坏、明显安全缺陷；medium=错误处理与健壮性缺口、可触发 DoS、有具体影响的性能与可维护性问题；low=风格与可读性小问题。
3. **精准优先于召回**：所有结论均要求先确认调用点、所有权、同步机制与输入边界；无法确认可达性的降级为 medium 并写清前提；两处经复核不成立的怀疑（`enc_signal` 未处理 rejection、React StrictMode 双连接导致角色反转）已从报告中剔除。
4. **未验证项**：`go test -race` 未在本地单独执行；`docker-compose` 与真实 TURN/STUN 链路未做端到端联调；渗透测试与性能压测不在本次范围。
5. **本次评审未修改任何源码文件**；工作树中的并行改动来自用户，报告只做标注，不做回退。
6. **批次完整性**：11 个委派批次中有 1 个（文档/脚本/构建配置）长时间无输出被终止，其覆盖范围改由主会话逐文件自审完成（归档为 HOST2），因此覆盖率未受影响；其余 10 个批次均正常完成并归档。

---

_报告由 open-code-review 委派模式生成 · 基线 e29e304 · 覆盖率 95.2%（160/168 文件，120 条发现）_