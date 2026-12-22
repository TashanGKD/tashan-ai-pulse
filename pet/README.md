# 他山灵窗 · 桌面伴石（Tashan Pet）

「小玉」常驻桌面，连接他山灵窗。点昵称或双击玉石查看用量、团队动态和最新未读传书，点齿轮直接打开桌宠设置。两个面板可以直接切换，点右上角 × 或按 Esc 收起。

- **原生透明无边框置顶窗口**：零 Electron 体积，零第三方依赖，macOS 原生 `AppKit + WKWebView` 编译仅 ~150 KB。
- **自动感知你的 AI 协作状态**：
  - 攻玉中（高频调用）/ 深度研读中（高 Cache Read）/ 并肩探索中（团队多人在线）/ 额度偏紧 / 小憩中（超过 30 分钟无活跃）
- **6 大跨学科玉石皮肤**：翡翠绿（理工·探索）、琥珀金（生命·关怀）、玛瑙红（人文·思辨）、灿金（数理·结构）、青金蓝（信息·连接）、紫水晶（艺术·创造）。
- **使用本机已有的接入配置**。macOS 支持 LaunchAgents，Windows 支持看板生成的标准计划任务。桌宠无需登录密码。

## 切换小奇

在网页版「小玉 → 我的小玉（桌宠）」或新版桌宠齿轮菜单的「桌宠外观」中，选择小奇的四种搭配：无摆件、只带小机器人、只带青玉、小机器人和青玉。Windows 需点「保存设置」。外观不会修改昵称，也不会替其他成员换肤。选回「自动态」或任一玉石即可切回小玉。

<p>
  <img src="assets/sprites/skin_xiaoqi_none.png" alt="小奇 · 无摆件">
  <img src="assets/sprites/skin_xiaoqi_robot.png" alt="小奇 · 小机器人">
  <img src="assets/sprites/skin_xiaoqi_jade.png" alt="小奇 · 青玉">
  <img src="assets/sprites/skin_xiaoqi_robot_jade.png" alt="小奇 · 两者都带">
</p>

小奇会随活动站立、盘腿坐下、挥手、惊讶或打瞌睡。单击还可以触发行走、跳跃和伸懒腰。Windows 支持沿桌面移动和拖动时的抓取反应。

请同时更新网页、服务端和桌宠客户端。在线时，同一成员的设备通过原有偏好接口同步。离线时仍可在桌宠切换，Windows 仅将昵称和皮肤缓存到 `~/.tashan-quota/pet_local.json`，macOS 使用本地存储。重新连接后以服务端设置为准。

## Windows 一键启动

1. 从官网或 [GitHub Releases](https://github.com/TashanGKD/tashan-ai-pulse/releases) 下载 Windows 版，保留原文件名 `TashanStone-Windows-x64.exe` 或 `TashanPet.exe`，双击运行。若尚无发布附件，可按下方开发说明从源码构建。桌宠使用 Windows 自带的 .NET Framework 4.8，无需管理员权限、命令窗口或额外安装 Python。统计采集仍由原有的 agent 负责。
2. 登录同一成员的看板，在「小玉」页修改桌宠昵称、换肤或显示与隐藏桌宠。使用个人模式时，无需加入团队也可以查看小玉传书。
3. 若浏览器询问是否允许访问本地网络，仅为可信看板授权即可立即联动。即使拒绝，正在运行的程序也会每 30 秒读取一次看板。

双击玉石或单击下方的名字可展开用量面板。按住玉石或名字可拖动。右键点击桌宠或通知区域图标可设置、隐藏、归位或彻底退出。登录 Windows 时自动启动默认关闭，可在桌宠设置中勾选并保存。彻底退出后需再次双击程序。自动启动依赖原路径，移动前请关闭自动启动并在新位置重新启用。

在「我的」成员卡片点击「改成员昵称」可修改本人显示名，登录账号保持不变。成员昵称、设备名和桌宠昵称分开保存。桌宠跟随看板的成员偏好，同一成员的多台电脑会同步皮肤、昵称和可见性。

### Windows 接入与排查

程序按以下顺序查找当前用户的配置，不会修改采集任务。

1. 与 macOS 通用的 `%USERPROFILE%\.tashan-quota\pet_config.json`，包含 `base_url` 和 `token`，前者为实际看板基址（例如 `https://example.org/quota/`），后者为本人设备的 `ingest_token`。仅在已有自动配置不适用时使用。此文件含明文凭据，须限制本人读取并放在仓库外。
2. 计划任务 `TashanQuotaSync` 中 Python 直接运行 `agent.py` 时传入的 `--server` 与 `--token`。从同一条命令去掉 `/api/ingest` 得到基址。程序只解析任务配置，不执行命令。
3. 官方站点使用的 `%USERPROFILE%\.tashan-quota\ingest.dpapi`，仅适用于已有的 Windows 当前用户 DPAPI 加密配置。自建站点请优先使用前两项。

没有配置时，请先按团队的流程接入采集器，再点「刷新用量」。断网时，程序只读新版 `agent.py` 生成的 `~/.tashan-quota/today_summary.json`，显示为「本机统计」。旧版采集器没有当天摘要时显示空值，在线功能仍可用。桌宠不会读取聊天日志、创建采集任务或上传统计。

### Windows 插件与更新

点小玉下方齿轮左侧的四格图标，或右键选「插件商店」。点插件卡片会用 Edge 打开独立微窗。没有 Edge 时使用默认浏览器。微窗加载当前看板站点提供的页面，桌宠不会把设备令牌或本机命令接口交给插件。安装数字员工需要另外兑换授权，打开商店不会激活设备。

小玉内置构建时的插件目录，每 5 分钟检查一次新插件。打开过商店后，新上架的插件会触发蓝点。每 15 分钟检查一次桌宠版本，也可手动点「检查更新」。只有点击更新按钮后才下载与版本匹配的官方 Windows 发布包，核验摘要和版本后重启。未发布、核验失败或目录不可写时保留当前版本。

更新保留原文件名，启动失败时自动回退。如果新版启动后闪退，请彻底退出小玉，先将新版改名留存，再把同目录下对应的 `原文件名.旧版本.编号.bak` **复制**一份，恢复原来的 `.exe` 文件名后双击运行。

网页版在「小玉」的插件商店开启「他山数字员工」，可在独立微窗里验证邀请码，再点「复制安装指令」。当前微窗在网页刷新用量时保持打开。安装指令只在本次兑换期间有效，请勿公开转发。

### 开发与验证

Windows 版本使用 WPF，内嵌 `assets/sprites` 中的 PNG 和仓库许可证。下列是维护者本地构建用的 PowerShell 命令，普通用户直接双击程序即可。在仓库根目录执行。

```powershell
$builder = "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\MSBuild.exe"
& $builder pet\windows\TashanPet.csproj
& $builder pet\windows\TashanPet.csproj /p:Tests=true
Push-Location pet\windows\bin
try { .\PetTests.exe } finally { Pop-Location }
& .\pet\windows\Test-Update.ps1 -BuiltExe .\pet\windows\bin\TashanPet.exe
```

更新测试在临时目录内用模拟发布包验证两种文件名。已安装 Node.js、Playwright 和 Edge 时，还可在仓库根目录运行 `node pet/windows/test-windows-widget.cjs` 检查插件微窗。

生成的程序和测试预览在 `pet\windows\bin`。默认测试只用虚构数据。已接入的开发机可另运行 `PetTests.exe --read-only` 检查当前看板和本机汇总读取情况。本地构建默认未做代码签名。维护者可将便携版和 `Get-FileHash` 生成的 SHA-256 摘要放到 Releases，避免将程序提交到 Git。

程序通过 `GET api/pet-summary` 读取用量和未读传书，点「复制原文」只写系统剪贴板。只有点「标为已读」才调用 `POST api/messages/read`。桌宠无法发送传书，修改偏好时调用 `POST api/my/pet-prefs`。网页保存后向 `127.0.0.1:18799` 发送 `/sync`、`/show` 或 `/hide`。本机服务只接受配置的看板来源和固定的回环地址，不返回令牌或用量。若端口被占用，保留定时同步。远程看板要求 HTTPS，开发机可用 HTTP 回环地址。

## macOS 一键启动

```bash
bash pet/run_mac.sh
```

- **按住小玉石或气泡**：自由拖动到桌面任意位置
- **单击小玉石**：触发弹跳互动与随机彩蛋文案
- **下方按钮从左到右** 分别为迷你灵窗、快捷换肤、桌宠设置、打开网页。右键也能进入设置。
- 启动脚本通过 LaunchAgent 设置登录时自动启动。再次运行可唤回小玉。运行 `bash pet/run_mac.sh --uninstall-autostart` 可关闭自启并退出。
- **顶部菜单栏 `◆` 图标**：隐藏/显示、归位到右下角、退出桌宠

## 自定义扩展

[跨端协议](PROTOCOL.md) 说明了配置优先级、控制接口和离线数据格式。两端共用 [manifest.json](manifest.json) 和 `assets/sprites/`，修改后需重新构建 Windows 程序并重启 Mac 桌宠。Mac 的界面在 `pet/ui/index.html`，Windows 的界面在 `pet/windows/Pet.xaml`。
