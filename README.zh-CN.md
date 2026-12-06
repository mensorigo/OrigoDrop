<div align="center">
  <img src="frontend/public/icons/logo.svg" alt="OrigoDrop Logo" width="76" height="76" />
  <h1>OrigoDrop</h1>
  <p>
    <strong>零留存、免注册的浏览器端到端加密即时传输工具</strong><br />
    1v1 一次性私密房间 · WebCrypto 端到端加密 · WebRTC P2P 直连优先 · Go 单二进制极简部署
  </p>
  <p>
    <a href="https://github.com/mensorigo/OrigoDrop/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/mensorigo/OrigoDrop?label=Release&color=111827" /></a>
    <img alt="Go" src="https://img.shields.io/badge/Go-1.24-00ADD8?logo=go&logoColor=white" />
    <img alt="React" src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" />
    <img alt="License" src="https://img.shields.io/badge/License-MIT-10B981" />
  </p>
  <p>
    <a href="README.md">English</a> | 简体中文
  </p>
</div>

<p align="center">
  <img src="assets/preview.jpg" alt="OrigoDrop Preview" width="90%" />
</p>

---

## 简介

**OrigoDrop** 是一款面向跨设备即时互传的开源 Web 应用，无需注册账号、无需安装客户端、无需云端数据库。所有文本、图片与文件均在浏览器本地完成端到端加密后通过 WebRTC 点对点直连传输（复杂网络下自动回退至加密盲中继），会话关闭或刷新后所有状态即刻销毁。

## 核心特性

- **浏览器原生端到端加密**：基于 WebCrypto（ECDH P-256 + AES-256-GCM），房间密钥仅保留在本地与 URL `#` 片段中，永不发送至服务端。
- **1v1 一次性私密房间**：支持分享链接、二维码扫码与 28 位（128-bit）配对口令加入，并提供 6 位安全校验码（SAS）供双方核验；任一方退出或断连后房间立即解散。
- **P2P 直连优先 + 加密中继兜底**：常规网络与局域网优先建立 WebRTC DataChannel 直连；在严格防火墙或对称 NAT 环境下自动切换至 WSS 密文盲中继。
- **完整的实时传输体验**：支持文本消息、外链安全确认、已读回执、拖拽与剪贴板粘贴截图、原图无损预览及大文件流式分片直传。
- **极简单二进制部署**：Go 服务端内置前端静态产物，无外部数据库依赖，开箱即用。
- **现代界面与国际化**：支持亮/暗主题平滑切换、中英双语（`zh-CN` / `en-US`）与全端响应式布局。

---

## 快速开始

环境要求：`Node.js 20+`、`Go 1.24+`

### 本地开发

请在**两个独立终端**中分别启动后端与前端：

```bash
# 终端 1：启动 Go 后端（:8080）
cd server && ALLOWED_ORIGINS="http://localhost:5173" go run .
```

```bash
# 终端 2：启动 Vite 前端（:5173）
cd frontend && npm ci && npm run dev
```

启动后访问 `http://localhost:5173`。Vite 已自动将 `/api` 与 `/ws` 代理至 `http://localhost:8080`（见 [`frontend/vite.config.ts`](frontend/vite.config.ts)）。

### 生产构建（单二进制）

```bash
cd frontend && npm ci && npm run build
cd .. && find server/dist -mindepth 1 ! -name '.gitkeep' -delete && cp -r frontend/dist/. server/dist/
cd server && go build -o origodrop .
ALLOWED_ORIGINS="https://your-domain.example" ./origodrop
```

### Docker 部署

```bash
cp .env.example .env
# 按需修改 .env 中的 ALLOWED_ORIGINS（以及可选的 ADMIN_TOKEN）
docker compose up -d --build
```

---

## 配置说明

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `HOST_PORT` | Docker Compose 映射到容器 `:8080` 的宿主机端口 | `8080` |
| `SERVER_ADDR` | 服务端监听地址 | `:8080` |
| `ALLOWED_ORIGINS` | 允许访问的 Origin 列表（逗号分隔，生产必填） | 空 |
| `STATIC_DIR` | 外置前端 `dist` 目录（配置后支持前端免重启热更新） | 空（使用内嵌） |
| `DRAIN_TIMEOUT` | 收到 `SIGTERM` 时等待存量房间优雅排空的最长时间 | `5m` |
| `TRUSTED_PROXIES` | 可信反向代理网段（CIDR，逗号分隔） | `127.0.0.1/32,::1/128` |
| `ENABLE_RELAY` | 是否开启直连受阻时的 WSS 加密中继 | `true` |
| `ENABLE_RECONNECT` | 是否开启瞬时断网自动重连宽限期 | `true` |
| `ENABLE_ICE_RESTART` | 是否开启 WebRTC ICE 抖动自愈重启 | `true` |
| `STUN_SERVERS` | STUN 服务器列表（逗号分隔，默认国内 + 双栈） | 4 个 STUN |
| `TURN_URLS` / `TURN_SECRET` | 可选 TURN 服务与 RFC 8489 动态 HMAC 密钥（`TURN_TTL` 默认 `6h`） | 空 |
| `ADMIN_TOKEN` | 启用远程公告接口 `POST/DELETE /api/admin/notices` 的 Bearer 密钥（为空或少于 16 位则关闭） | 空 |
| `VITE_APP_VERSION` | 前端构建时页脚显示版本号 | `v1.2.10` |

> 生产环境请启用 HTTPS / WSS（WebCrypto 与 WebRTC 依赖安全上下文），并在反向代理中开启 WebSocket 转发。后端零断连升级可配合 `GET /healthz`（排空期间返回 `503`）与 Caddy/Nginx 蓝绿上游实现。常用部署模板见 [`.env.example`](.env.example)，GitHub Actions 单二进制自动部署见 [`docs/DEPLOY.md`](docs/DEPLOY.md)，更多参数见 [`server/internal/config/config.go`](server/internal/config/config.go)。

---

## 安全与免责

- **安全模型**：
  - 加密密钥仅保留在用户本机与 URL `#` 片段中，服务端无法获取载荷明文或会话密钥。
  - **服务端可见元数据边界**：为完成路由、限流与配额保护，服务端可见派生后的 `roomId`、客户端 IP（IPv4 完整地址或 IPv6 `/64` 前缀，仅驻留内存）、明文信令事件类型与时间戳（如 `ecdh_pub`、`key_confirm`、`joined`），以及中继路径上的密文帧大小与时序。零留存不等于匿名网络。
  - **房间生命周期**：主动退出、刷新或关闭标签页会立即销毁房间并将 `roomId` 拉黑 6 小时防重入；若因网络波动意外断连，默认提供 20 秒重连宽限期（自动重连并重新 ECDH 握手），可通过 `ENABLE_RECONNECT=false` 关闭以回归严格即断即毁。
  - 应用本身无数据库，绝不落盘任何传输内容、消息、密钥或客户端 IP（服务端仅持久化全站匿名汇总计数 `stats.json` 与站点公告 `notices.json`；反向代理或托管平台的基础设施访问日志视部署方配置而定）。
- **传输限制说明**：WebRTC P2P 直连不经过服务端，无中继流量配额限制；仅在网络受阻回退至加密 WSS 中继时，受部署方配置的带宽与容量保护策略约束（自部署可在 [`server/internal/config/config.go`](server/internal/config/config.go) 中查看并覆盖相关环境变量）。
- **免责声明**：本工具仅提供技术中立的端到端加密传输通道，严禁传输违法、侵权或恶意文件，内容责任由使用者自负；WebRTC 直连可能向通信对端暴露 IP 地址。
- **线协议与架构规范**：已冻结的 v1 加密握手与帧格式详见 [docs/PROTOCOL.md](docs/PROTOCOL.md)，核心安全与并发设计不变量详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。
- **漏洞反馈**：如发现安全问题，请通过私密渠道报告，详见 [SECURITY.md](SECURITY.md)。

## 反馈与参与贡献

欢迎提交 Issue 反馈问题或建议，也欢迎 Fork 并提交 Pull Request 一起参与开发与维护。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
