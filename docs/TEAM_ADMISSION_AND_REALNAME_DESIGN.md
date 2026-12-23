# 团队实名准入、多用邀请码、扫码入团与管理员审核设计文档

> **状态**：已确认并落地（2026-12-24）  
> **关联模块**：`server.py`、`qr_svg.py`、`index.html`、`test_team_admission.py`

---

## 1. 设计出发点与核心原则

当团队通过微信群、海报或二维码公开邀请新成员加入时，原有的「凭码免审直接入团 + 仅用全局昵称展示」会暴露两个治理短板：
1. **身份不可识别**：成员使用网名或机器代号（如 `windows-e5354c`），团队内无法确认真实身份；
2. **准入无把关**：通用邀请码或二维码一旦外发，陌生人可直接看到团队内部动态，缺少管理员审批屏障。

因此，本设计建立在 **四个本质解耦** 之上：

1. **团内实名与全站昵称解耦（Per-Team Real Name）**：
   - 全站广场与跨团队场景继续尊重用户的个人昵称；
   - 每个团队独立维护 `member_real_names[account_id]`，在「团队」看板中统一展示为 **`实名（昵称）`**（若实名与昵称相同或未设昵称则不重复括号）。
   - 老成员可在「团队」页随时补填或更新自己的团内实名。
2. **邀请码、网页直链、二维码统一为同一张「入场券（Invite Ticket）」**：
   - 邀请码默认支持 **一码多用**（累计 `uses` 次数），管理员可随时生成多个不同邀请码并按需作废。
   - 二维码本质是 `https://preview.tashan.ac.cn/quota/?team=<CODE>` 的图形编码，由后端零依赖纯 Python 模块 `qr_svg.py` 实时渲染为矢量 SVG（`GET /api/teams/invite-qr.svg?code=<CODE>`），前端支持一键导出带团队名与邀请码的高清 PNG 海报卡。作废邀请码后对应二维码立即失效。
3. **跨 SSO 无断点「扫码 → 登录/注册 → 入团小窗 → 待审核」状态机**：
   - 访问 `?team=<CODE>` 时前端立即暂存 `tashan_pending_team_invite`（24 小时有效）；
   - 未登录用户先走他山统一认证（登录或注册），跳回后自动恢复暂存邀请码并弹出 **专属「加入团队」小窗口**；
   - 小窗口展示目标团队名称与简介，要求 **必填「团内实名」**（2–24 字）并支持 **选填「申请备注」**（最多 120 字）。
4. **默认开启管理员审核 + 可随时切换免审 + 小玉传书联动**：
   - 所有团队默认 `require_approval = true`，团队管理员可在「团队邀请码」抽屉中随时切换开启/关闭；
   - 开启审核时，提交申请写入 `team.join_requests`（同人重复提交幂等覆盖，防止刷屏），未通过前严格隔离团队内部数据，并自动向团队管理员发送小玉传书提醒；
   - 管理员在「团队」页顶部 **`待审核 (N)`** 抽屉中一眼看到申请人玉号、团内实名、备注与来源邀请码，一键 **通过**（写入成员与团内实名、发送欢迎传书）或 **拒绝**（可附原因并通知申请人）。

---

## 2. 数据结构与接口契约

### 2.1 `teams.json` 增量字段（向后兼容）
```json
{
  "id": "tashan",
  "name": "他山",
  "description": "他山科学智能社区",
  "require_approval": true,
  "member_real_names": {
    "boyuan": "郑博元"
  },
  "join_requests": [
    {
      "id": "treq_20261224001500_a1b2c3",
      "account_id": "alice",
      "display_name": "小爱",
      "yu_number": "10012",
      "real_name": "李明",
      "note": "生物物理方向，博元推荐",
      "invite_code": "TS-654DD5FA",
      "status": "pending",
      "created_at": "2026-12-24T00:15:00+08:00",
      "reviewed_at": "",
      "reviewed_by": "",
      "reject_reason": ""
    }
  ]
}
```
> 兼容规则：老数据若缺少 `require_approval` 字段，服务端按 `True`（默认需审核）解释。

### 2.2 新增/升级 HTTP 接口
| 方法与路径 | 权限 | 说明 |
|---|---|---|
| `GET /api/teams/invite-preview?code=TS-XXXX` | 公开（仅元数据） | 校验邀请码有效性，返回 `team_id / team_name / team_desc / require_approval`，不暴露成员列表 |
| `GET /api/teams/invite-qr.svg?code=TS-XXXX` | 公开（校验有效码） | 返回指向 `?team=<CODE>` 的 ISO/IEC 18004 标准二维码 SVG |
| `POST /api/teams/join` | 已登录 | 接收 `{invite_code, real_name, note}`；强制校验 `real_name`；审核开启时写入 `pending` 申请并传书提醒管理员，免审时直接入团并写入团内实名 |
| `POST /api/teams/settings` | 团队管理员 | 切换 `{team_id, require_approval: bool}` |
| `POST /api/teams/requests/review` | 团队管理员 | 审批 `{team_id, request_id, action: "approve"\|"reject", reason?: ""}` |
| `POST /api/teams/my-real-name` | 团队成员 | 补填/修改本人所在团队的 `{team_id, real_name}` |
