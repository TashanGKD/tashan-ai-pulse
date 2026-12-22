# 他山灵窗桌宠跨端协议 v1

Windows 使用 WPF，macOS 使用 AppKit 和 WKWebView。两端共用 [外观与状态配置](manifest.json)、精灵图、云端接口、本机控制接口和离线摘要。

## 操作和数据来源

| 操作 | 两端约定 |
| --- | --- |
| 点昵称或双击玉石 | 展开或收起迷你灵窗，显示今日新输入加输出、团队动态和最新未读传书 |
| 点齿轮 | 直接切换到桌宠设置。右上角 × 或 Esc 关闭面板，保留桌宠 |
| 重复启动 | 唤回已有实例并归位。Windows 使用互斥锁和事件，Mac 使用文件锁和本机通知 |
| 断网 | 仅展示本机当天摘要，清空团队和收件箱。无有效摘要时显示空值 |
| 彻底退出 | 结束进程和本机监听，须重新启动程序 |

`manifest.json` 定义产品名、默认昵称、昵称上限、刷新周期、动态模式、六款玉石、四款小奇和状态。Windows 构建时把此文件嵌入程序，Mac 启动时读取并注入本地页面。不得放入用户信息或令牌。

小奇继续使用 `pet_prefs.skin`，可选 `xiaoqi_none`、`xiaoqi_robot`、`xiaoqi_jade`、`xiaoqi_robot_jade`。`skin_<id>.png` 是缩略图。带 `pose_prefix` 的皮肤按 `motion` 映射活动和交互，读取 `<pose_prefix><动作>.png`，每张横排 `frame_counts` 格，每格 240 × 320 透明像素，`frame_delays` 为每帧毫秒数。跳跃使用居中的腾空姿势，由客户端控制高度。

自动状态按顺序匹配，数值以配置文件为准。先判断五小时剩余额度，再判断空闲时长、多人在线且到达协作展示时段、缓存与新输入比例、当日调用次数，最后显示就绪。固定皮肤只替换图片。团队动态最多展示六条。

## 本机身份和同步

优先读取当前用户 `~/.tashan-quota/pet_config.json`。`base_url` 是完整看板基址，`token` 是同一服务的设备令牌。可省略整个文件，沿用已配置的采集任务。

- Windows 识别 `TashanQuotaSync` 直接运行 `agent.py` 时的参数，也支持官方站点的当前用户 `ingest.dpapi`。
- macOS 从 `~/Library/LaunchAgents/cn.ac.tashan.*.plist` 中解析采集任务参数。
- 同一来源提供地址和凭据。仅允许 HTTPS，开发环境可使用本机回环 HTTP。禁止把明文配置、令牌、摘要或构建产物提交至仓库。

桌宠以 Bearer 设备令牌访问配置的服务，拒绝重定向。正常每 30 秒请求一次 `GET api/pet-summary`，其中 `member` 是成员汇总，`team.active_list` 是团队动态，`pet_prefs` 包含偏好，`inbox` 是可选的未读摘要。旧服务缺少 `inbox` 时隐藏传书卡片。一个桌宠同时只发起一个同步请求。用户操作合并待写字段，并使操作前的旧响应失效。

| 请求 | 身份和语义 |
| --- | --- |
| `POST api/my/rename-member` | 本人的登录会话，唯一参数 `display_name`。规范化后 1 至 40 个 Unicode 码点。更新成员资料，登录名、密码、设备、宠物、用量和历史传书保持原样 |
| `POST api/my/pet-prefs` | 登录会话或设备令牌。部分更新 `name`、`skin`、`visible`。昵称最多 14 个 UTF-16 单元，留空恢复小玉 |
| `POST api/messages/read` | 桌宠仅在用户点击「标为已读」后提交当前信件的 `id`。显示和复制不触发写入。复制只写本机剪贴板 |

网页写请求使用 JSON，检查来源和浏览器提供的跨站信息。反向代理部署时应设置 `PUBLIC_BASE_URL` 为对外访问地址。传书选择器使用账号 ID，同名时显示 ID。接口按名称查找有歧义时返回 409。发送须显式传入布尔值 `approved_by_human=true`。详见[传书设计](../docs/LINGCHUANG_INBOX_DESIGN.md)。

## 网页即时联动

网页先保存云端偏好，再对 `http://127.0.0.1:18799` 发起无凭据的 GET。`/show` 显示，`/hide` 隐藏，`/sync` 刷新。回环接口不接受正文、授权头或查询参数，不回传任何成员数据。网页即时通知失败时仍可依靠定时刷新。

两个客户端在监听前从本机配置解析允许的 Origin，未配置时拒绝控制。要求 Host 精确为 `127.0.0.1:18799`，Origin 精确等于配置看板的协议、主机和端口。请求头上限 8192 字节。合法 GET 返回 200。合法 OPTIONS 预检只允许 GET，返回 204、匹配的 Origin 及 `Access-Control-Allow-Private-Network: true`。重复请求头和不匹配的请求被拒绝。

## 离线摘要

`agent.py` 统一按北京时间聚合，沿用原有的人与 AI 分钟合并规则。在扫描缓存同目录通过临时文件原子替换 `today_summary.json`。默认目录为 `~/.tashan-quota/`。摘要生成独立于上传成功与否，写入失败不影响原有上报。

```json
{
  "version": 1,
  "date": "2026-01-01",
  "member": {
    "today_calls": 4, "today_input": 10, "today_output": 12, "today_cache": 20,
    "today_human_min": 7, "today_ai_min": 6, "today_ai_only_min": 3, "today_human_turns": 1
  }
}
```

桌宠只读取当日、版本 1、至多 16 KiB 的摘要。仅含八项计数、日期和格式版本。没有会话、传书、模型、路径、小时分布或令牌。跨日即失效，旧版采集器可以继续在线使用。多台设备的成员总量以在线结果为准。

## 验证

在仓库根目录运行 `python -B -m unittest discover -v`。Windows 构建和原生测试见 [桌宠说明](README.md)。macOS 可以在开发机上执行 `swiftc -parse-as-library -typecheck -framework Cocoa -framework WebKit -framework Network pet/mac/PetProtocol.swift pet/mac/TashanPet.swift`，再通过 `bash pet/run_mac.sh` 验证实际窗口、菜单与唤回。
