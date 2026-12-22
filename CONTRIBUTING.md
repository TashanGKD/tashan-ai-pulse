# 贡献指南（Contributing to 他山之石 / 小玉）

欢迎一起完善 **他山之石（小玉）**（连接你与智能体的桌面伴石与用量协作平台）！本项目设计为**极简、零依赖、易魔改**，无论是新增一种 AI 工具的统计、投稿设计商店的形象/窗口皮肤，还是共创小玉插件，都非常欢迎拉上你的本地 AI 一起提交 PR 或 Issue。

---

## 本地开发流程

1. **Fork 并克隆仓库**
   ```bash
   git clone https://github.com/<your-username>/tashan-ai-pulse.git
   cd tashan-ai-pulse
   ```

2. **使用独立的临时数据目录启动服务**（切勿把真实数据放入仓库目录）
   ```bash
   DATA_DIR=/tmp/tashan-pulse-dev PORT=18791 python3 server.py
   ```

3. **调试前端**
   - `index.html` 为零构建单文件（内联 CSS 与原生 JS），编辑保存后刷新浏览器即可看到效果。
   - 请同时验证桌面端与移动端窄屏布局。

4. **调试本地采集器**
   ```bash
   python3 agent.py --dry-run
   ```

---

## 常见扩展方向

### 1. 新增 AI 工具采集器（`agent.py`）
- 在 `agent.py` 中参照现有 `collect_antigravity` / `collect_codex` / `collect_claude` 编写新的采集函数。
- **必须遵守隐私红线**：仅提取 Token 数值（`input`、`output`、`cache_read`、`thinking`）、模型名（`model`）、调用次数（`calls`）与时间戳（`date`），**禁止读取或上报任何对话内容、提示词、代码片段、文件路径、邮箱或真实主机名**。
- **必须支持增量缓存**：利用文件 `mtime + size` 跳过未变更日志，保证单次运行在 1 秒内完成。

### 2. 自定义看板组件或主题（`index.html`）
- 遵循他山品牌视觉规范（T1 原色 `#4FA8AA`、`JetBrains Mono` 等宽数字呈现硬核指标）。
- 保持「硬核数值直白呈现 + 必要翻译放副注」的信息层级。

### 3. 桌面宠物模块（`pet/`，开发中）
- 欢迎贡献他山原创矢量形象、帧动画、气泡文案与跨平台悬浮窗优化。

---

## 提交规范

- 遵循 [Conventional Commits](https://www.conventionalcommits.org/)：`feat:`、`fix:`、`docs:`、`refactor:`、`chore:`。
- 提交前务必确认：
  - 未包含任何真实邀请码、管理员密码、API Token、个人隐私数据或服务器内部配置。
  - `python3 -m py_compile server.py agent.py` 编译通过。
