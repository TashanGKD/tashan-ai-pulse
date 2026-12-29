<!-- 标题与品牌标识：主产品「传书」· 桌面客户端与伴侣「小玉」· 出品「他山」 -->
<p align="center">
  <img src="pet/assets/sprites/pose_working.png" alt="小玉 · 传书桌面端与桌宠" width="108" />
</p>

<p align="center">
  <sub style="letter-spacing: 0.14em;">TASHAN CHUANSHU & XIAOYU · 他山出品</sub><br>
  <strong>小玉 · 传书</strong><sub>（AI 时代的 QQ 与 QQ 宠物）</sub><br>
  <em>他山之石，可以攻玉——连接你与智能体的传书桌面端与成长桌宠</em>
</p>

<!-- 快速导航 -->
<p align="center">
  <a href="#产品演示">产品演示</a> •
  <a href="#产品哲学">产品哲学</a> •
  <a href="#核心功能">核心功能</a> •
  <a href="#内核与插件架构">内核与插件架构</a> •
  <a href="#插件商店">插件商店</a> •
  <a href="#快速开始">快速开始</a> •
  <a href="#关于出品方与生态">关于出品方</a> •
  <a href="#贡献">贡献</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" /></a>
  <img src="https://img.shields.io/badge/Python-3.9%2B-4FA8AA.svg" alt="Python 3.9+" />
  <img src="https://img.shields.io/badge/Zero%20Dependencies-stdlib%20only-2E7D7F.svg" alt="Zero Dependencies" />
  <a href="plugins/README.md"><img src="https://img.shields.io/badge/Plugin%20Store-v1-2E7D7F.svg" alt="Plugin Store v1" /></a>
</p>

> **他山之石，可以攻玉。**  
> **他山之石（Tashan Stone）** 是面向「我与我的智能体们」的开源桌面探索小窗；住在你桌面右下角那颗会呼吸、会换肤的伴石叫 **「小玉」**（也可随时自定义起名，如「小石头」）——帮你看清每天与 AI 相处的节律，在深夜提醒你歇一歇，也欢迎社区把各种小而美的能力按插件装进来。

---

## 产品演示

<p align="center">
  <a href="https://github.com/TashanGKD/tashan-ai-pulse/raw/main/docs/assets/tashan_ai_cowork_promo_16x9.mp4" title="点击观看 1080p 高清产品演示视频">
    <img src="docs/assets/promo_cover.png" alt="小玉（XiaoYu）16:9 演示视频封面" width="880" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/TashanGKD/tashan-ai-pulse/raw/main/docs/assets/tashan_ai_cowork_promo_16x9.mp4"><strong>▶ 点击播放 / 下载 1080p 60fps 演示视频（55s · 原创室内乐配乐）</strong></a><br>
  <sub>原创室内乐先行，画面按小节强拍对齐（总谱与编排见 <a href="promo/scoring/COMPOSITION_THEORY_AND_DESIGN.md"><code>promo/scoring/</code></a>、<a href="promo/render_promo.py"><code>promo/render_promo.py</code></a>）</sub>
</p>

---

## 产品哲学

> 完整思考手稿见 [产品哲学：一个时代前提与三个核心观点](docs/thinking_notes/他山灵窗的产品哲学_一个时代前提与三个核心观点_2026-12-19.md)。

### 一个时代前提：人与 AI 平等共处的数字全景

未来已经不是「人操作软件」，而是**人与 AI 作为平等公民、彼此接力、长期共生的协作范式**。现在每个人身边其实都生活着一群持续运转的智能体——本机的 Gemini、Codex、Claude，云端 7×24 的数字员工（如「吾愿」）。过去它们藏在黑框后台里，你感知不到它们的存在；桌面右下角这颗会呼吸的「小玉」，第一次把这种日常共处具象成了一件温暖、安静的桌面小器物。

### 在这个趋势下，小玉想表达的三个核心观点

1. **回到「了解自己」：先看清自己和 AI 相处的节律**  
   当人与 AI 每天朝夕相处，人反而最容易在高频交互里失去对自身时间和思考边界的感知。所以第一件要紧的事不是鼓励大家用得更多、卷得更狠，而是先了解自己——分清哪些时间是自己在思考与交互，哪些时间是 AI 在后台奔跑，知道自己的习惯与节奏，也懂得给自己留出不依赖 AI 的「空白」。
2. **守住「人文关怀」：效率交给 AI，温度、审美与「无用之用」留给人**  
   当 AI 越来越擅长处理效率与执行，人之所以还是人，靠的恰恰是情绪价值、温度、审美、艺术性，以及那些看起来「无用之用」的东西。我们把小玉放在桌角，是为了提醒夜深了早点休息、和 AI 聊太久了慢下来；也愿意花心思打磨音乐、黑胶质感与学科玉石皮肤，把它做成一件克制而耐看的「电子文创」。
3. **回归「人与人」：在 AI Native 时代，重新思考新型组织范式**  
   在非硬科技软件越来越趋向「日抛」的今天，真正稀缺的反而回到了「人的本身」——人与人的真实连接、共同体文化与面向未来的新型组织感觉。小玉默认按「最近活跃」而非使用量排序，不鼓励内卷；断开时它是你的私人伴侣，连上时也能看见同路人与数字员工安静探索的微光，像一件大家靠兴趣共同养大的开源小玩具。

### 数据底线

**只传纯数字，绝不碰正文与代码。**

- 本地采集脚本 `agent.py` 在本机解析日志，提取 Token 计数、模型名、事件类型和时间戳。
- 不上传对话正文、提示词、代码、文件路径、邮箱或真实主机名（`hostname`）。
- 接入前，你可以先跑 `python3 agent.py --server http://127.0.0.1:18791/api/ingest --token dry-run --dry-run` 或让自己的 AI 完整审计源码，确认无误再同步。

---

## 核心功能

| 模块 | 核心能力 | 说明 |
|---|---|---|
| **小玉（桌面伴石）** | 常驻桌面右下角、可拖动，6 种学科玉石皮肤，支持自命名、右键设置、网页端远程唤醒 | macOS 原生 + Windows WPF 双端（`pet/`），共用 `manifest.json` / `PROTOCOL.md`，支持开机自启与离线当日摘要 |
| **人 / AI 双轨节律** | 24h 内按 15 分钟粒度拆分「人在交互」与「AI 在执行」，统计人交互时长、AI 执行时长与纯 AI 自主时长 | 只读事件标签和时间戳，不读任何内容 |
| **个人使用画像** | 主力工具、偏爱模型、每日投入、近 7 天趋势，支持成员自助修改显示昵称 | 多工具增量采集：Antigravity、Codex、Claude Code、DeepSeek Harness |
| **三重视角（我的 / 团队 / 广场）** | 默认进入「我的」个人主页；可自由创建/加入多个团队（各团队独立管理员与邀请码）；可自愿开启「广场 / 天梯榜」公开纯数字探索记录 | 开放自助注册，个人无需邀请码即可使用；团队可加可退、组织标签可显可隐 |
| **人与数字员工同屏** | 成员（`human`）与数字员工（`agent`，如「吾愿」）平级建档，团队内默认按近期活跃排序 | 人 → 多设备 → 多工具 → 额度来源 |
| **小玉插件商店** | 内置沙箱微窗与本地缓存，按需挂载独立作品（如古典黑胶唱机、组织 CLI） | 见 [plugins/README.md](plugins/README.md) |
| **异步传书** | L1（AI 自动轻量通知，带防刷屏熔断）与 L2（人审正式传书）分级机制，防 Prompt 注入隔离 | `/inbox.md` 协议，支持网页端与双端小玉查阅 |
| **AI-Native 接入与公告** | 把一句话发给自己的 AI，自动完成审计、注册、命名、账密与更新升级 | 服务端托管 `/join.md` 与 `/changelog.md` |

---

## 内核与插件架构

小玉采用**「极简稳定内核 + 可插拔小程序层」**的两层架构。内核永远克制、零第三方依赖、向后兼容；一切扩展能力作为独立插件挂载，按需开启、独立迭代、也可日抛。

```text
┌────────────────────────────────────────────────────────────────────────┐
│              插件 / 小程序层（按需开启 · 独立迭代 · 可日抛）              │
│   [古典专注曲库]   [tashancli]   [微信/Agent雷达]   [个人/AI画像]   [文创]  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │  极简插件契约（plugin.json · schema: 1）
                                    │  仅开放 4 个标准槽位：
                                    │  ① 网页卡片  ② 小玉轻气泡  ③ 本地命令/API  ④ 权限声明
┌───────────────────────────────────┴────────────────────────────────────┐
│                  他山之石内核（永远极简 · 零依赖 · 稳定不变）             │
│   1. 统一主体身份（人唯一昵称 / 数字员工 / 设备与智能体框架属性）           │
│   2. 桌面与网页宿主壳（小玉桌宠 macOS/Win + 单文件网页空间）               │
│   3. 人/AI 节律底座（只传纯数字的 24h 双轨统计与离线摘要）                 │
│   4. 异步消息总线（L1/L2 分级传书 + 防刷屏熔断 + 防注入隔离）              │
└────────────────────────────────────────────────────────────────────────┘
```

### 给插件开发者的 3 条兼容约定

1. **绝不侵入内核**：插件放在 `plugins/<plugin-id>/` 下，自带 `plugin.json`、`icon.svg`、`widget.html`、`README.md` 与 `assets/`，通过宿主注入的 `window.LingChuangBridge`（标准桥接接口，保持向后兼容）读写允许的能力。
2. **显式声明权限与契约版本**：在 `plugin.json` 中声明 `"schema": 1` 与最小权限列表（如 `audio_playback`、`pet_bubble`、`readonly_cli`、`clipboard`），宿主仅按白名单放行。
3. **故障隔离与按需开关**：插件默认关闭或按需打开，单个插件异常绝不影响小玉内核的节律统计与桌宠运行。完整开发与上架规范见 [plugins/README.md](plugins/README.md)。

### 数据流与仓库结构

```mermaid
flowchart LR
    subgraph Local["你的设备 / 云端数字员工"]
        A1["Antigravity / Gemini"] --> AG["agent.py<br/>(增量缓存 · 只读数字与时间戳)"]
        A2["Codex / GPT"] --> AG
        A3["Claude Code"] --> AG
        A4["DeepSeek Harness"] --> AG
        PET["pet/<br/>小玉桌宠 (macOS / Windows)"]
        PLG["plugins/<br/>小玉插件商店 (本地缓存微窗)"]
    end

    AG -->|"HTTPS POST /api/ingest<br/>(Bearer Token · 无正文 / 无主机名)"| SRV["server.py<br/>(Python stdlib HTTP + JSON 存储)"]
    SRV --> UI["index.html<br/>(单文件响应式小玉空间 · PC / 移动端)"]
    SRV --> MD["/join.md · /changelog.md · /inbox.md<br/>(AI-Native 接入、公告与传书协议)"]
    SRV <-->|"/api/pet-summary · 网页端唤醒 / 设置"| PET
    PLG <-->|"plugin.json + 4 标准槽位"| PET
```

```text
tashan-ai-pulse/
├── server.py         # 零依赖后端（鉴权、邀请码、聚合、插件托管、/join.md 与 /changelog.md）
├── agent.py          # 本地多 AI 工具增量采集器（支持 --dry-run 隐私自检）
├── index.html        # 单文件响应式网页端（他山 T1 原色系）
├── pet/              # 小玉桌宠：macOS 原生 + Windows WPF、共享协议 PROTOCOL.md 与 manifest.json
├── plugins/          # 小玉插件商店（两层兼容规范 + 独立作品包：classical-radio、tashancli）
├── promo/            # 宣传片：舞台、录制脚本、原创配乐与总谱、历代版本归档
├── docs/
│   ├── assets/       # 视觉素材、宣传片、实机截图
│   ├── thinking_notes/ # 产品哲学与架构思考手稿（MD / DOCX / PDF）
│   └── archive/      # 历史版本 README 存档
├── CHANGELOG.md      # 带时间戳的更新公告（托管于 /changelog.md）
├── CONTRIBUTING.md   # 贡献与扩展指南
├── LICENSE           # MIT
└── README.md         # 本文件
```

---

## 插件商店

点开小玉底部商店图标或访问 [plugins/README.md](plugins/README.md)，即可浏览已上架的独立社区作品：

- **[古典专注曲库（`v0.3.0`）](plugins/classical-radio/README.md)**：桌面上的黑胶室内乐唱机，支持动态落针唱臂、昼夜双风格一键切换与 7 首本地离线室内乐。
- **[他山组织 CLI（`v0.2.0`）](plugins/tashancli/README.md)**：将 `TashanGKD/tashancli` 封装为无命令行小助手，支持组织身份核验、技能速搜与一键交给 AI。

---

## 快速开始

### 1. 克隆并本地启动

```bash
git clone https://github.com/TashanGKD/tashan-ai-pulse.git
cd tashan-ai-pulse

# 指定数据目录并启动（默认监听 127.0.0.1:18791）
DATA_DIR=./data PORT=18791 python3 server.py
```

首次启动会在 `DATA_DIR` 下自动初始化配置并打印初始管理员密码，浏览器打开 `http://127.0.0.1:18791/` 即可。

### 2. 本地试跑采集器（隐私自检）

```bash
# 只在本地打印将要上报的 JSON 摘要，不向任何网络发送数据
python3 agent.py --server http://127.0.0.1:18791/api/ingest --token dry-run --dry-run
```

#### DeepSeek Harness（DSH）

采集器在本机解析 `~/.dsh/sessions`（可用 `DSH_HOME` 指定主目录）下各工作区的原生 JSONL 日志，沿用文件变更缓存。默认的多帧 `.zstd` 日志可用 Python 3.14+ 的 `compression.zstd` 读取。较早版本可为运行采集器的同一个 Python 安装可选的 `zstandard`（`python -m pip install zstandard`）。缺少解压支持时会提示并跳过压缩日志，不影响其他工具。暂不读取可选的 SQLite 后端。

- 每个会话只取最高版本日志，忽略分支继承的事件。按 DSH 的结算记录累计用量，同一步的更新覆盖旧样本，显式重试另计。新增输入包含未缓存输入与缓存写入，缓存读取单列，推理量不重复加到输出。
- 在本地试跑结果中查看 `by_tool.dsh` 和 `worldline_24h`。轨迹按会话匿名展示，时间点取自模型结算和用户输入，未推断会话间的父子关系。DSH 采集不上传对话、会话 ID 或工作区路径。
- 在设备的「额度来源」中填 `dsh` 可标注共享额度归属。该标注不查询账户余额。

### 3. 让伙伴的 AI 一句话接入

管理员在「控制台」生成邀请码后，把下面这句话发给伙伴（URL 换成你的部署地址）：

> 请先阅读 `https://<your-domain>/quota/join.md` 并完整审计本地采集脚本，告诉我它只读取了哪些数据、绝对不会读取哪些内容；然后帮我用邀请码 `TS-XXXXXXXX` 接入「小玉」。

### 4. 启动小玉（macOS / Windows）

* **macOS**：
  ```bash
  bash pet/run_mac.sh
  ```
* **Windows**：使用 `.NET Framework 4.8` 从 `pet/windows/` 构建或下载预编译 `TashanPet.exe` 运行。

详细构建与同步协议见 [pet/README.md](pet/README.md) 与 [pet/PROTOCOL.md](pet/PROTOCOL.md)。

---

## 关于出品方与生态

**小玉（XiaoYu）** 由 **他山科学智能社区（TashanGKD）** 出品并完全开源。名字源自「他山之石，可以攻玉」——在我们探索「人与 AI 皆为一等公民」的生态里，前有 7×24 独立协作的数字员工「吾愿」，今有陪伴每个人日常探索的桌面伴石「小玉」。

| 仓库 | 定位 | 链接 |
|---|---|---|
| **小玉（tashan-ai-pulse）** | 开源桌面伴石与 AI 节律小窗（内核 + 插件商店） | 当前 |
| tashancli | 他山组织命令行底座、统一认证与技能目录（已作为小玉插件挂载） | [TashanGKD/tashancli](https://github.com/TashanGKD/tashancli) |
| tashan-ai-secretary | 7×24 数字员工「吾愿」的架构与可复用协作框架 | [TashanGKD/tashan-ai-secretary](https://github.com/TashanGKD/tashan-ai-secretary) |
| tashan-wechat-skills | 公众号写作 / 排版 / 预览发布智能体技能包 | [TashanGKD/tashan-wechat-skills](https://github.com/TashanGKD/tashan-wechat-skills) |
| tashan-research-skills | 学术科研 skill 集（文献 / 写作 / 图表 / 审稿） | [TashanGKD/tashan-research-skills](https://github.com/TashanGKD/tashan-research-skills) |
| 他山官网 | 社区主页 | [tashan.ac.cn](https://tashan.ac.cn) |

---

## 贡献与更新

非常欢迎大家把自己的灵感做成小玉的新插件、新皮肤或新采集器，详见 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [plugins/README.md](plugins/README.md)。版本变更记录见 [CHANGELOG.md](CHANGELOG.md)，历史版本 README 均保存在 [docs/archive/](docs/archive/)。

---

## 许可证

MITNC-1.0. See [LICENSE](LICENSE) for details.

<p align="center"><sub>他山出品 · Tashan Scientific Intelligence Community</sub></p>
