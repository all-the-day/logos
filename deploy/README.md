# Logos 部署（GitHub Actions 构建，服务器只接收产物）

**产物在 GitHub Actions 上构建，生产服务器只接收和解包。**
服务器只有 1.6G 内存（还与 rike / bible-kv 等应用共享），**永远不要在服务器上跑 `npm ci` / `npm run build`** —— rike 在 2026-09-16 因此连续两次 OOM 拖死整机。

## 架构

```
push master
   ↓ GitHub Actions (ubuntu-24.04, Node 22)
npm ci → prisma generate → next build(standalone) → logos-release.tar.gz
   ↓ scp
/root/logos/incoming/logos-release.tar.gz
   ↓ SSH: bash deploy/remote-deploy.sh <git-sha>
/root/logos/releases/<git-sha>/        ← 解包后的 standalone 产物
/root/logos/current → releases/<sha>   ← 软链
   ↓
pm2（shared/ecosystem.config.js，跑 current/server.js:3001）→ Caddy → logos.duoban.xyz
```

| 路径 | 说明 |
|---|---|
| `releases/<sha>/` | 每次部署的产物，脚本自动保留最近 5 个 |
| `current` | 指向当前版本的软链（回滚就是改它） |
| `shared/.env` | **运行时环境变量的唯一真源**（至少包含 `DATABASE_URL`） |
| `shared/ecosystem.config.js` | 每次部署由脚本从产物同步 |
| `incoming/` | 上传的 tarball 落地处 |
| `shared/data/` | 经文源库（`bible.db`），供 `current/data` 软链引用；不入 git |
| `prisma/dev.db` | SQLite 数据库，**保持在旧位置，不在 releases 里，部署永远不会碰到** |

## 一次性设置（服务器上执行，只需一次）

以下命令在服务器 `/root/logos` 下执行。

1. **备份数据库与现有环境变量**（必须）：

```bash
cd /root/logos
cp prisma/dev.db "prisma/dev.db.bak-$(date +%Y%m%d-%H%M%S)"
cp .env ".env.bak-$(date +%Y%m%d-%H%M%S)"
```

2. **创建部署目录，并把经文源库放到 shared/data**：

```bash
mkdir -p /root/logos/{releases,shared,incoming,shared/data}
cp -a /root/logos/data/. /root/logos/shared/data/
ls -lh /root/logos/shared/data/bible.db
```

> `data/*.db` 不入 git，CI 构建产物里没有该文件；部署脚本会把 `current/data` 软链到 `shared/data`。漏了这一步，管理员“导入书卷”会在新版本里失效。

3. **设置运行时环境变量**（关键：`DATABASE_URL` 必须用绝对路径）：

```bash
cat > /root/logos/shared/.env <<'EOF'
DATABASE_URL="file:/root/logos/prisma/dev.db"

# 在线语音识别（二选一；不配置则学习页隐藏“语音输入”）
# 1) 阶跃星辰 StepAudio 3 ASR（已有 Step Plan 时优先）
ASR_PROVIDER=step
STEP_API_KEY=填StepFun密钥
# Step Plan 场景（路径前缀 /step_plan/v1，默认模型 stepaudio-2.5-asr）
STEP_API_BASE=https://api.stepfun.com/step_plan
STEP_ASR_MODEL=stepaudio-2.5-asr
# 普通开放平台域名用 https://api.stepfun.com，默认模型 stepaudio-3-asr-max

# 2) 备选：腾讯云一句话识别（把上面 ASR_PROVIDER 改成 tencent 并取消注释）
# ASR_PROVIDER=tencent
# TENCENT_SECRET_ID=填腾讯云SecretId
# TENCENT_SECRET_KEY=填腾讯云SecretKey
# TENCENT_REGION=ap-guangzhou
# TENCENT_ASR_ENGINE=16k_zh
EOF
chmod 600 /root/logos/shared/.env
```

> 语音识别音频在客户端已转成 16k 单声道 WAV，服务器不需要 ffmpeg。**密钥只放这里，不能写入仓库或客户端**；未配置 `ASR_PROVIDER` 时语音入口自动隐藏。StepAudio 走 HTTP+SSE，超时用 `STEP_ASR_TIMEOUT_MS`（默认 30000）。

> 为什么必须是绝对路径：standalone 进程的 cwd 是 `releases/<sha>/`，相对路径 `file:./dev.db` 会解析到发布目录里，创建一个空数据库。旧 checkout 里 `.env` 的 `file:./dev.db` 不能直接复用。
>
> 如果现有数据库不在 `/root/logos/prisma/dev.db`，把上面的路径换成真实位置；**不要**在部署脚本里移动或删除数据库。

4. **生成 CI 专用 SSH 密钥**，并把公钥加入 `authorized_keys`：

```bash
ssh-keygen -t ed25519 -C "github-actions-logos" -f /root/.ssh/github_logos -N ""
cat /root/.ssh/github_logos.pub >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

5. **在 GitHub 仓库 Secrets 中配置**（Settings → Secrets and variables → Actions）：

| Secret | 值 |
|---|---|
| `SSH_HOST` | `101.132.34.193` |
| `SSH_USER` | `root` |
| `SSH_KEY` | `/root/.ssh/github_logos` 的私钥全文 |
| `SSH_PORT` | `22`（可省，默认 22） |

6. **首次部署会自动接管旧进程**：`remote-deploy.sh` 会检测当前 PM2 进程是否还是旧的 `npm start`（或 `current` 尚不存在），命中时自动 `pm2 delete logos` 再按新 ecosystem 启动。这一次会有短暂停机，之后部署走 `startOrReload`，不再删除。若想提前手动停机，可执行：

```bash
export PATH=/root/.nvm/versions/node/v22.22.3/bin:$PATH
pm2 delete logos || true
pm2 save
```

7. **首次部署**：push 到 `master`，或在 Actions 页面手动运行 `Deploy` workflow。

8. **首次部署后确认**：

```bash
export PATH=/root/.nvm/versions/node/v22.22.3/bin:$PATH
pm2 list
pm2 logs logos --lines 50 --nostream
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/login   # 应为 200
curl -s -o /dev/null -w '%{http_code}\n' https://logos.duoban.xyz/login
```

9. **禁用旧部署入口**（仓库外的 `server-ops` 配置；aliyun-logos 已于 2026-10-20 配置）：

在 `D:/AIWorkSpace/project/server-ops/config.json` 的 `aliyun-logos` 下增加：

```json
"deploy_disabled": true,
"deploy_hint": "logos 的构建在 GitHub Actions 完成（push master 自动部署），服务器只接收 .next/standalone 产物。禁止在服务器上跑 npm install / next build。见 logos 仓库 deploy/README.md。"
```

否则 `python server-ops.py deploy` 仍会在服务器上 `npm install + next build`，可能把整机 OOM。

## 日常操作

```bash
export PATH=/root/.nvm/versions/node/v22.22.3/bin:$PATH

pm2 logs logos                 # 看日志
pm2 list                       # 看状态
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/login
```

### 回滚

```bash
ln -sfn /root/logos/releases/<旧sha> /root/logos/current
pm2 startOrReload /root/logos/shared/ecosystem.config.js --update-env
pm2 save
```

### schema 变更（`prisma/schema.prisma`）

**部署流程不会自动跑 `prisma db push`**，这是有意的：数据库变更必须先备份、单独确认。
为防止「代码先上线、表没建」导致线上 500，`remote-deploy.sh` 会在**切换 `current` 软链之前**运行 `deploy/check-schema.py` 比对生产库，发现缺表/缺字段会直接中止部署，线上继续跑旧版本。

> ⚠️ **严重警告**：服务器 `/root/logos` 根目录的 git checkout 停留在旧 commit（`7a818fc`），其 `prisma/schema.prisma` 不含 `Outline`/`Topic`/`TopicVerse`。
> **绝不要** `cd /root/logos` 后直接 `./node_modules/.bin/prisma db push`（不带 `--schema`）——那会拿旧 schema 同步新库，Prisma 会尝试 DROP 线上 `Outline` 等表！

正确做法（只借用根目录 `node_modules` 里的 Prisma CLI 与引擎，显式 `--schema` 指向**本次发布产物**里的最新 schema）：

1. 先备份生产库：

```bash
cp /root/logos/prisma/dev.db "/root/logos/prisma/dev.db.bak-$(date +%Y%m%d-%H%M%S)"
```

2. CI 已把 `prisma/schema.prisma` 打包到产物的 `deploy/schema.prisma`。用根目录 Prisma CLI 执行：

```bash
export PATH=/root/.nvm/versions/node/v22.22.3/bin:$PATH
SCHEMA=/root/logos/releases/<新sha>/deploy/schema.prisma
cd /root/logos && DATABASE_URL="file:/root/logos/prisma/dev.db" \
  ./node_modules/.bin/prisma db push --schema="$SCHEMA" --skip-generate
```

3. **新增模型除表外还有静态数据时，必须同步初始数据**（否则表存在但内容为空）：
   - 纲目（`Outline`）：全 66 卷 3042 条。服务器旧 checkout 没有 `npm run db:outline` 脚本，可在本地对目标库地址生成 SQL 上传导入，或临时上传 `lib/import-outline.ts` + `scripts/sync-outlines.ts` 并在有 tsx 的环境执行（源数据位于服务器 `/root/logos/shared/data/bible.db`）。
   - 主题（`Topic`/`TopicVerse`）：引用 `content/topics/*.json` 中的经节。同样不依赖服务器跑 tsx：可在本地用 `loadTopicFiles` 导出引用清单上传，服务器端用 Node ≥22 自带 `node:sqlite` 在单事务内建表、按需补导书卷并写入。

## 注意事项

- 不得把 `prisma/dev.db`、`.env*`、SSH 私钥提交到仓库。
- 部署脚本只操作 `releases/`、`current`、`incoming/` 和 `shared/`；数据库与 `.env` 不在发布目录内。
- 健康检查使用 `/login`；如果登录页行为改变，需同步修改 `remote-deploy.sh`。
- 构建失败或健康检查失败时，workflow 会停止；旧版本仍在 `current` 上运行，可手动回滚。
- GitHub Actions 首次运行需要仓库 Secrets 已配置；未配置时会在上传/SSH 步骤失败，不会影响现有生产进程。
