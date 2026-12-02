# 年会抽奖工作站 · 内网 Windows Server 部署手册

> 源自 PRD 项目部署纪律的精简版，专为抽奖项目定制。
> 抽奖项目比 PRD 简单一个量级：纯 Next.js + 云端 Neon Postgres（HTTPS 443 出网），无本地 MySQL、无 PBI、无水印链路。

---

## 0. 前置检查（五项，缺一不开工）

| # | 检查项 | 通过标准 | 不满足怎么办 |
|---|--------|----------|--------------|
| 1 | Node 版本 | **≥ 20.9**（Next 16 硬要求），且与开发机大版本一致（开发机用 22.x） | 装 nvm-windows 切版本；`@next/swc` 是原生模块，版本不一致会 ABI 崩 |
| 2 | 包管理器 | `corepack enable` 后自动取 `pnpm@12.3.4`（package.json 已锁） | 或手动 `npm i -g pnpm@12.3.4` |
| 3 | 出网 443 | 服务器能访问 `*.neon.tech`（数据库走 HTTPS） | `curl https://ep-billowing-wildflower-bcoavgvt-pooler.c-16.us-east-1.aws.neon.tech` 能连上即可（404/超时之外的响应都算通） |
| 4 | 端口 | 选定端口（如 3100）未被占用，且防火墙放行 | `netstat -ano | findstr :3100` |
| 5 | 磁盘 | 项目目录可写，剩余 ≥ 2GB（build 产物 + node_modules 约 1.5GB） | — |

---

## 1. 打包（开发机，一条命令）

```powershell
cd C:\Users\zhangyw25\lotteryproject
node scripts/pack-lottery.mjs
```

脚本自动完成并自检：
- 调 **系统 tar.exe**（`C:\Windows\System32\tar.exe`）打真 zip（避开 Git Bash GNU tar 假 zip / 远程主机坑）
- 排除 `node_modules / .next / .git / dist / .env.local / .workbuddy`
- 验证 zip 头部 PK 魔数、无违禁条目、关键文件齐全
- 产物：`dist/lottery-release.zip`（约 1MB）

> 纪律红线：`.env.local` 永远不进包。服务器上的密钥从 `.env.example` 模板手工填。

把 zip 拷到服务器（共享文件夹 / RDP 剪贴板 / U 盘均可）。

---

## 2. 服务器部署

```powershell
# 2.1 解压（服务器上也必须用系统 tar）
mkdir D:\apps\lottery
cd D:\apps\lottery
C:\Windows\System32\tar.exe -xf lottery-release.zip

# 2.2 环境变量：只填一个
copy .env.example .env.local
notepad .env.local
# 把 DATABASE_URL_UNPOOLED 换成真实连接串（从开发机 .env.local 抄，
# 或登录 Neon 控制台拿 pooled 连接串），其余变量一律不用填

# 2.3 安装 + 构建（构建用 --webpack，Turbopack 在部分机器会 0xC0000005 崩，锁死不换）
corepack enable
pnpm install
pnpm build

# 2.4 启动（前台试跑，先看能不能起来）
set PORT=3100
pnpm start
```

**自检口径（照抄 PRD 教训）**：
- 构建成败只看 `.next\BUILD_ID` 的 mtime，控制台报错可能是假失败
- 探活**不要**拿 200 当唯一标准：未登录访问可能 307 → 有响应即活
- `curl http://localhost:3100` 返回任何 HTTP 状态码 = 服务已起

---

## 3. 常驻服务（NSSM，可选但强烈建议）

```powershell
nssm install LotteryApp "C:\Program Files\nodejs\node.exe" "D:\apps\lottery\node_modules\next\dist\bin\next.js start -p 3100"
nssm set LotteryApp AppDirectory D:\apps\lottery
nssm set LotteryApp AppStdout D:\apps\lottery\logs\out.log
nssm set LotteryApp AppStderr D:\apps\lottery\logs\err.log
nssm start LotteryApp
```

注意 NSSM 方式下 `.env.local` 会被 Next 自动读取（工作目录设对了就行）。

---

## 4. 现场访问

- 地址：`http://<服务器LAN_IP>:3100`
- 经典坑（PRD 血泪）：**如果页面能打开但操作报错**，检查服务器出网到 Neon 的 443 是否被防火墙掐了
- 年会现场所有设备连同一个网段；投屏电脑直接开大屏模式访问即可

---

## 5. 回滚与更新

```powershell
# 更新：旧构建留回滚点，用 mv 不用删（防 VS Code TS 服务占用）
mv D:\apps\lottery\.next D:\apps\lottery\_backup\.next-$(Get-Date -Format yyyyMMdd-HHmm)
# 解压新包 → pnpm install → pnpm build → 重启服务
```

- 只替换应用目录，**绝不动** Neon 云数据库（生产数据只有一份）
- 同时只许一个实例连库，别起第二个

---

## 6. 本项目与 PRD 的差异速查

| 项 | PRD 项目 | 抽奖项目 |
|----|----------|----------|
| 数据库 | 服务器本地 MySQL | **云端 Neon Postgres（HTTPS）** |
| 必填环境变量 | 一堆（MySQL/PA/会话密钥） | **仅 1 个**：`DATABASE_URL_UNPOOLED` |
| 构建 | `next build --webpack` + trace 种文件 | `next build --webpack`（脚本里已锁） |
| 探活 | 307 算活 | 同样 307/任意状态码算活 |
| 证书/IP 三处同改 | 需要 | **不需要**（纯 HTTP LAN 访问） |
| 凭据管理器/PBI 目录 | 需要 | **不需要** |
