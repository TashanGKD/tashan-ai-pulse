# 小玉设计商店与三端轻量化架构设计文档

- **版本**：v1.0
- **日期**：2026-12-22
- **适用仓库**：`TashanGKD/tashan-ai-pulse`（他山之石 / 小玉）
- **云端生产宿主机**：`8.147.58.40`（`/opt/tashan-quota-monitor/`）

---

## 1. 设计背景与核心原则

随着社区共创热情高涨（例如社区成员提交 36 张动作帧、合计 12.37 MB 的「小奇」动态形象，以及 Windows 端深受好评的「青山明月」深翠山峦头图面板），如果把所有视觉素材直接打包进客户端本体，会导致安装包迅速膨胀至十几 MB、三端视觉各自为政、旧版文案（如「他山灵窗」）长期滞留。

参考「搜狗输入法 + 皮肤商店」与「VS Code 主题扩展」的本质架构，本设计确立四条工程铁律：

1. **本体永远极简轻量（~1 MB 级）**：macOS / Windows / Linux 客户端安装包仅内置核心运行壳与默认基础「小玉」形象；**绝不将扩展角色包或大型主题素材硬编码进主安装包**。
2. **品牌名称全链路统一**：项目唯一正式名称为 **「他山之石」**，桌面伴侣与客户端统一称为 **「小玉」**；全仓代码、UI、构建工作流与文档清零历史旧称「他山灵窗」。
3. **声明式安全资产（Zero Arbitrary Code）**：所有皮肤与角色包仅由声明式 JSON 元数据（`pack.json`）+ 静态媒体（WebP/PNG/SVG）+ 声明式 CSS Token 变量构成，**禁止在皮肤包内执行任意脚本**。
4. **按需下载、本地 SHA-256 缓存与跨设备同步**：用户在网页端或桌宠选中某资产包后，云端保存其装配表，名下三端设备按需拉取缺失资产并做 SHA-256 校验缓存，实现 0ms 离线秒切与跨设备一致体验。

---

## 2. 四大资产分类（`category`）

设计商店将所有可定制视觉资产按「可换装部位」划分为 4 个正交品类：

| 品类 (`category`) | 定位 | 资产形态 | 首批标杆样例 |
|---|---|---|---|
| **`avatar`**（桌宠形象） | 桌面伙伴的角色与动态帧序列 | `pack.json` + WebP（或 PNG）动作帧表 + 帧率/尺寸定义 | 默认 6 款玉石；**PR #7「小奇」4 套动态形象**（无摆件 / 小机器人 / 青玉 / 小机器人与青玉） |
| **`window`**（窗口皮肤） | 小玉浮窗的 Hero 头图、配色、圆角与毛玻璃材质 | `pack.json` + 声明式 `tokens`（CSS 变量）+ 可选 SVG/WebP 头图背景 | **《青山明月》**（深翠几何山峦 + 暖月 Hero 卡片）、《暗夜星河》、《浅玉极简》 |
| **`widget`**（组件皮肤） | 独立功能微组件（黑胶唱机、状态气泡、传书卡片）的外观 | `pack.json` + 组件级 `tokens` | 《暗夜黑胶》、《浅玉磨砂》 |
| **`bundle`**（整套主题） | 一键同时装配「角色 + 窗口 + 组件」的完整主题方案 | 仅引用已有 `avatar` / `window` / `widget` 的 `pack_id`，**零重复存图** | 《青山小奇》主题套装 |

---

## 3. 标准资产包协议（`pack.json`）

每个资产包存放在云端 `design-store/packs/<pack_id>/` 目录（同时可提供同名 `.zip` 供原生客户端单次拉取），其根目录必须包含 `pack.json`：

```json
{
  "id": "xiaoqi_robot_jade",
  "category": "avatar",
  "name": "小奇 · 机器人与青玉",
  "tagline": "带小机器人与青玉摆件的动态小奇（8 组动作帧）",
  "author": "DengQinghui-1",
  "version": "1.0.0",
  "preview": "preview.webp",
  "min_client_version": "0.8.0",
  "avatar": {
    "type": "spritesheet",
    "frame_width": 256,
    "frame_height": 256,
    "default_pose": "idle",
    "poses": {
      "idle":  { "file": "idle.webp",  "frames": 8, "fps": 6 },
      "walk":  { "file": "walk.webp",  "frames": 8, "fps": 8 },
      "jump":  { "file": "jump.webp",  "frames": 8, "fps": 10 },
      "wave":  { "file": "wave.webp",  "frames": 8, "fps": 8 },
      "sit":   { "file": "sit.webp",   "frames": 8, "fps": 5 },
      "sleep": { "file": "sleep.webp", "frames": 8, "fps": 4 },
      "shock": { "file": "shock.webp", "frames": 8, "fps": 10 },
      "yawn":  { "file": "yawn.webp",  "frames": 8, "fps": 5 }
    }
  }
}
```

窗口皮肤（`category: "window"`）样例（《青山明月》）：

```json
{
  "id": "window_emerald_moon",
  "category": "window",
  "name": "青山明月",
  "tagline": "深翠几何山峦与暖月 Hero 卡片，三列净指标与人机时长胶囊",
  "author": "他山社区",
  "version": "1.0.0",
  "preview": "preview.svg",
  "window": {
    "layout": "emerald_hero",
    "tokens": {
      "--pet-panel-bg": "rgba(252, 254, 253, 0.96)",
      "--pet-hero-bg": "linear-gradient(135deg, #134E4A 0%, #1F6E65 55%, #2D8A7B 100%)",
      "--pet-hero-fg": "#FFFFFF",
      "--pet-accent": "#1E7F7D",
      "--pet-pill-bg": "#F1F7F6",
      "--pet-ink-1": "#0F2928",
      "--pet-ink-2": "#486564"
    }
  }
}
```

### 轻量化图片规范
- 动态帧与角色预览图优先采用 **WebP**（质量 85–90，保留透明通道），通常比无损 PNG 缩减 **60%–85%** 体积；
- 单个扩展角色包总大小建议控制在 **4 MB 以内**，并自动计算整包内容摘要 `sha256` 写入目录清单。

---

## 4. 云端接口与跨设备装配表

### 4.1 静态资源与清单接口
- **`GET /api/design-store/catalog`**：
  - 扫描 `design-store/packs/*/pack.json`，实时（带文件 mtime 缓存）返回全部已上架资产，包含 `id`、`category`、`name`、`tagline`、`author`、`version`、`size_bytes`、`preview_url`、`base_url`、`sha256` 及 `window` / `avatar` / `widget` / `bundle` 声明。
- **`GET /design-store/<relpath>`**：
  - 安全静态托管（严格 `resolve()` 越界校验 + `Cache-Control: public, max-age=3600`），供网页商店预览图、macOS WebView 与 Windows/Linux 客户端按需拉取。

### 4.2 用户外观装配表（向下兼容旧 `skin`）
在现有 `profiles.json` 的 `pet_prefs` 中新增结构化 `appearance` 字段，同时保持旧 `skin` 字段向下兼容：

```json
{
  "pet_prefs": {
    "name": "小玉",
    "skin": "jade",
    "visible": true,
    "appearance": {
      "avatar": "xiaoqi_robot_jade",
      "window": "window_emerald_moon",
      "widget_radio": "widget_vinyl_dark"
    }
  }
}
```

- `POST /api/my/pet-prefs` 支持直接提交 `appearance`（后端校验每个 `pack_id` 必须存在于 `design-store` 或内置基础白名单，未知 ID 返回 `400`）；
- `GET /api/pet-summary` 自动返回 `pet_prefs.appearance` 及对应的 `active_packs` 元数据，客户端无需额外请求即可判断是否需要热更新本地缓存。

---

## 5. 本地 SHA-256 缓存与三端自更新规范

### 5.1 统一本地资产缓存目录
- macOS / Linux：`~/.tashan-quota/design-cache/<pack_id>/<version>/`
- Windows：`%LOCALAPPDATA%\TashanStone\design-cache\<pack_id>\<version>\`
- **拉取与校验流程**：
  1. 客户端从 `/api/pet-summary` 读取 `appearance`；
  2. 若本地已存在对应 `<pack_id>/<version>/` 且 `sha256` 匹配 → 0ms 离线渲染；
  3. 若缺失 → 后台静默拉取资源并校验 `sha256`，校验通过后原子切换渲染；下载期间平滑展示默认小玉，绝不卡顿或白屏。

### 5.2 三端本体统一自更新（`pet/manifest.json`）
- `pet/manifest.json` 作为 macOS / Windows / Linux 三端唯一版本真源，记录各平台 `latest_version`、`download_url`、`sha256` 与 `release_notes`；
- 心跳发现 `client_version < latest_version` 时，浮窗顶部展示轻量更新条「发现新版小玉 → 一键更新并重启」；
- 三端均强制先校验 `sha256` 再替换重启（Windows 复用已合入的 `Update.cs` 校验流程，macOS 与 Linux 对齐同一协议）。

---

## 6. 首批落地清单

1. **全仓清零「他山灵窗」旧称**（Windows `Pet.xaml`/`Pet.cs`、macOS、文档、Skill 与 GitHub Release 工作流）。
2. **首批上架设计资产**：
   - 窗口皮肤：`window_emerald_moon`（《青山明月》）、`window_midnight_vinyl`（《暗夜星河》）、`window_jade_pure`（《浅玉极简》默认）；
   - 桌宠角色包：将 PR #7「小奇」36 张 PNG（12.37 MB）无损/高质量转为 WebP 资产包（`xiaoqi_none`、`xiaoqi_robot`、`xiaoqi_jade`、`xiaoqi_robot_jade`），署名原作者 `DengQinghui-1`；
   - 组件皮肤：`widget_vinyl_dark`（《暗夜黑胶》）；
   - 整套主题：`bundle_emerald_xiaoqi`（《青山小奇》= 青山明月窗口 + 小奇机器人与青玉）。
3. **网页端分类「设计商店」+ macOS 桌宠热切换**：先在云端与 macOS 跑通「青山明月」同款 Hero 面板与小奇 WebP 动作帧热加载，并同步向 PR #7 反馈轻量化接入说明。
