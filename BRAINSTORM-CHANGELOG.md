# 头脑风暴现场交互与扫码功能更新记录

- **更新日期**：2026-12-28
- **涉及范围**：头脑风暴后端接口、主持人控制面板、队员移动端页面、投屏结果页及全局样式

---

## 一、新增与增强功能

### 1. 离线二维码扫码加入
- **组件**：`app/brainstorm-qr-modal.tsx`（`BrainstormQrModal`）
- **实现方式**：引入 `qrcode`（`1.5.4`）及 `@types/qrcode`（`1.5.6`），在浏览器端直接通过 `QRCode.toDataURL` 生成二维码图片，无需访问外部网络接口，适配内网部署环境。
- **触发入口**：
  - **主持人面板**（`app/brainstorm-host.tsx`）：操作栏与链接栏新增「扫码加入」按钮。
  - **投屏结果页**（`app/brainstorm/[sessionId]/page.tsx`，`?view=result`）：顶部栏新增「扫码加入」按钮，点击弹出大号二维码浮层（支持 `Esc` 或点击遮罩关闭），不遮挡正常投屏展示。
- **内网 `localhost` 防呆**：检测到当前访问域名为 `localhost` 或 `127.0.0.1` 时，弹窗内展示提醒，并支持在「访问地址」输入框中临时替换为局域网地址（如 `http://192.168.1.10:3100`），实时刷新二维码与复制链接。

### 2. 收集阶段加时控制
- **后端接口**：`POST /api/lottery/brainstorm`（`action: 'update'`）新增 `extendSeconds` 参数（有效范围 `30–1800` 秒，仅 `stage === 'collecting'` 时可用）。
  - 若倒计时尚未结束，在原有 `durationSeconds` 基础上累加（上限 `7200` 秒）。
  - 若已超时或尚未开始计时，则将 `startedAt` 重置为当前时间、`durationSeconds` 设为本次延长的秒数，使收集状态立即恢复开放。
- **前端界面**：主持人面板在 `collecting` 阶段新增 `+1 分钟`（`extendSeconds: 60`）与 `+3 分钟`（`extendSeconds: 180`）快捷按钮。

### 3. 想法编辑、撤回与主持人清理
- **后端接口**（`app/api/lottery/brainstorm/route.ts`）：
  - `action: 'editIdea'`：仅限 `collecting` 阶段且未超时，校验 `authorPersonId === personId` 及队员所属队伍，更新想法正文（`1–280` 字符）。
  - `action: 'deleteIdea'`：
    - 队员端（未传 `host: true`）：仅限 `collecting` 阶段且未超时，允许撤回自己发布的想法。
    - 主持人端（`host: true`）：可在任意阶段删除任意想法。
    - 删除想法时会同步清理 `brainstorm_votes` 中该想法关联的投票记录。
- **前端界面**：
  - 队员端（`IdeaSection`）：收集阶段对本人发布的想法显示「编辑」与「撤回」图标按钮；编辑支持 `Ctrl/Cmd + Enter` 保存与 `Esc` 取消，撤回需弹窗确认。
  - 主持人面板：每条想法卡片右下角新增删除按钮（带确认弹窗）。

### 4. 实时参与度统计与身份认领防误触
- **实时参与度**：
  - `GET /api/lottery/brainstorm` 返回的 `teams` 列表中每队新增 `activeMemberCount`（统计本队已提交过想法的去重 `authorPersonId` 数量）。
  - 主持人面板与投屏结果页（`collecting` 阶段）在各队标题旁展示 `activeMemberCount/members.length 人已提交 · ideaCount 条`。
- **身份认领二次确认**：
  - 队员端选人列表点击成员后，先进入 `pendingPick` 待确认状态，顶部出现「确认以 **姓名（队名）** 身份加入吗？」确认条，点击「确认加入」后再写入 `localStorage` 并进入活动面板，避免手滑点错他人身份。
- **「返回主页」与「上一环节」导航**：
  - 修复 `app/brainstorm/[sessionId]/page.tsx` 中成员页与投屏结果页顶部「返回主页」按钮使用 `history.back()` 导致新标签页或扫码直达时无法返回的问题，改为通过 `router.push` 直接返回主页（`/` 或保留 `taskId` 参数的 `/?taskId=...`）。
  - **队员端本地只读回看上一环节**：在投票/结束阶段顶部新增「回看上一环节」按钮，支持本地逐级只读回看先前环节内容（如从全场投票回看队内投票、从队内投票回看收集想法），不改变全场阶段，顶部展示只读提示条并可一键回到当前环节；主持人切换阶段时自动同步回最新环节。
  - **主持人端 & 投屏结果页一键退回上一环节**：主持人面板（`app/brainstorm-host.tsx`）新增「上一环节」按钮，投屏结果页（`?view=result`）新增带二次确认的「退回上一环节」按钮，支持按当前是否开启投票自动退回到上一个有效环节。

### 5. 性能与交互响应优化
- **消除前端二次串行请求**（`app/brainstorm/[sessionId]/page.tsx`）：移除多余的 `bootstrap` `useSWR` 请求，等待路由与本地身份初始化完成（`ready`）后直接发起单次请求，减少首屏一半的网络往返。
- **后端数据库查询并发化与去冗余**（`app/api/lottery/brainstorm/route.ts`）：
  - 新增 `loadSessionById`，在已知 `sessionId` 时直接按主键 1 次 SQL 定位活动，跳过多余的任务校验与反查。
  - `loadTeams`、`GET`（5 张表查询）及 `POST` 内部多表查询全面改用 `Promise.all` 并发执行，并按需加载 `teams`（`update` 与主持人删想法不再多余查表）。
- **乐观更新（Optimistic UI）**（`app/brainstorm/[sessionId]/page.tsx`、`app/brainstorm-host.tsx`）：队员投票、编辑/撤回想法，以及主持人切换环节、修改可见范围、删除想法时，立即更新本地 SWR 缓存并后台静默校准，不再卡住界面等待全量 `GET` 返回。

---

## 二、修改文件清单

| 文件路径 | 改动类型 | 说明 |
| --- | --- | --- |
| `package.json` / `pnpm-lock.yaml` | 依赖变更 | 新增 `qrcode` 与 `@types/qrcode` |
| `app/brainstorm-qr-modal.tsx` | 新增 | 离线二维码生成与局域网地址替换弹窗组件 |
| `app/api/lottery/brainstorm/route.ts` | 修改 | 新增 `activeMemberCount`、`extendSeconds`、`editIdea`、`deleteIdea` |
| `app/brainstorm-host.tsx` | 修改 | 接入扫码弹窗、`+1 分钟`/`+3 分钟` 加时、参与度展示、主持人删想法 |
| `app/brainstorm/[sessionId]/page.tsx` | 修改 | 投屏页扫码按钮、队员选人二次确认、本人想法编辑/撤回、投屏参与度 |
| `app/globals.css` | 修改 | 新增二维码弹窗、身份确认条、想法编辑与删除按钮样式 |

---

## 三、验证记录

- `npx tsc --noEmit`：通过
- `pnpm build`（`next build --webpack`）：编译通过，退出码 `0`
