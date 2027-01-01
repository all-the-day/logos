# Logos — 项目简报（当前状态快照）

> 本文件记录项目当前状态（目录、库存、进度、已知问题、下一步）。
> 长期规则与不变量见 `AGENTS.md`；运维细节见 `docs/OPERATIONS.md`。
> 最近同步：2026-12-30。**事实以代码与数据库为准，不凭本文推断。**

---

## 1. 项目概述

Logos（"太初有道"）是一款**中文圣经背诵学习 APP**，移动端优先的 PWA。

| 项 | 值 |
|----|-----|
| 名称 | Logos |
| 路径 | `D:\AIWorkSpace\project\logos` |
| 技术栈 | Next.js 15.5 (App Router) + React 19 + TypeScript + Tailwind v4 + shadcn/ui + Prisma 6 + SQLite |
| 运行时 | Node.js ≥ 22（`node:sqlite` 依赖）；`package.json#engines` |
| 版本 | 0.2.0 |
| 语言 | 全中文 UI，内容为中文恢复本 |

核心玩法：
- **每日任务** = 复习旧经节 + 学新经节（FSRS 间隔重复）
- **学习流程**：主动回忆（view/recite 不显示原文）→ 默写/填空 → LCS 比对 → **自动判定（≥90% 通过）+ 自动评分**（不再让用户手选掌握程度）
- **签到 → 每日金句** 动线（产品亮点）
- 附带：自由练习、数据导入导出、反馈、后台用户管理

---

## 2. 开发命令

```bash
npm install
npm run dev          # 开发：http://localhost:3000
npm run build        # 生产构建（本地/CI 用；禁止在 1.6G 生产服务器上执行）
npm start            # 本地生产运行（默认输出；服务器用 standalone，见 deploy/README.md）
npm run lint         # ESLint
npm run test         # Vitest 单测 + 集成测试（当前 36 文件 / 304 用例）
ASR_PROVIDER=mock npm run dev  # 本地语音联调（mock，仅开发环境）
npm run test:db:reset # 重建 prisma/test.db（精确路径保护）
npm run db:push      # 同步 schema 到 SQLite
npm run db:seed      # 从 data/bible*.db 可重复增量导入（跳过已导入）
npm run db:studio    # Prisma Studio
npm run feedback:pull  # 拉取线上反馈 → tools/feedback/inbox.md（凭据 .env.local）
npm run feedback:close <id>  # 标记反馈为已处理（闭环工作流）
```

**Android APK（方案 A：Capacitor 在线壳）**：APK 由 **GitHub Actions** 构建（`.github/workflows/build-apk.yml`，手动触发，或任意分支 push 且改动命中 `www/**` / `capacitor.config.json` / `package*.json` / 该 workflow 文件；产物为 Actions artifact `logos-apk`）。本地不在 android 目录手工出包。壳配置 `capacitor.config.json`：appId `com.duoban.logos`、appName `太初有道`、`server.url` 指向线上 `https://logos.duoban.xyz`（WebView 加载远程站点）。`www/` 为占位资源（启动等待页 + icon），`android/` 本地生成不入库。改动壳相关文件后 push 即可自动重新出包。

**Web 生产部署**：由 GitHub Actions 构建并部署（`.github/workflows/deploy.yml`，push `master` 触发；纯文档改动不触发）。CI 在 ubuntu-24.04 上跑 `npm ci → prisma generate → next build`，把 `.next/standalone` 打包上传，服务器只解包到 `/root/logos/releases/<sha>`、切 `current` 软链并 PM2 reload。服务器 1.6G 内存，**禁止在服务器上跑 `npm ci` / `npm run build`**。一次性设置、Secrets、回滚和 schema 变更见 `deploy/README.md`。

依赖要点：`@prisma/client`、`next@15.5.31`、`react@19`、`tailwindcss@4`、`shadcn@4.24.1`（CLI 归入 `devDependencies`）、`@base-ui/react`（shadcn 底层）、`lucide-react`（图标）、`tw-animate-css`、`@capacitor/{core,cli,android}@6.2.4`（APK 壳）、`tencentcloud-sdk-nodejs-asr`（在线语音识别）。未使用的 `date-fns` 已移除。

---

## 3. 目录结构（当前准确版）

```
app/
├── layout.tsx            根布局（ToastProvider + BottomNavWrapper + pb-16）
├── page.tsx              首页 → redirect("/plan")
├── globals.css           Tailwind v4 + shadcn 主题 token + glass utility
├── admin/                后台用户管理（admin 角色可见）
├── plan/                 Plan 页（v2，见 §6）
├── learn/                学习页（今日队列：复习+新卡）
├── practice/             自由练习（指定书卷/章/节范围，复用学习动线）
├── outline/              背纲目（按书卷×层级档位串背章节标题；只读，无 API Route、不写 FSRS）
├── topics/               主题背经（目录/详情/会话；复用 LearnClient 与共享 Card；Demo）
├── settings/             用户卡/数据管理/统计/反馈/关于
├── login/                登录页
├── error.tsx / loading.tsx / not-found.tsx
└── api/
    ├── auth/{login,logout,me,register}  注册仅管理员
    ├── plan/route.ts     GET 详情 / POST 创建(含批量建卡) / DELETE 删除
    ├── card/route.ts     POST FSRS评分（ratings ≤50）/ GET 到期卡（PUT 撤销已于 2026-12-30 移除）
    ├── practice/route.ts GET 章节节号信息 / POST 开始练习（校验范围+幂等补卡）
    ├── topics/route.ts   POST 开始主题背经（校验 slug 格式+长度、主题存在、幂等补卡）
    ├── checkin/route.ts  POST 签到 / GET 状态
    ├── data/route.ts     GET 导出 / POST 导入 / DELETE 清除
    ├── annotation/route.ts  GET 纲目/注解/串珠（需登录；学习流已不用，数据暂留）
    ├── book/import/route.ts  经文导入（GET 需登录；POST 仅管理员）
    ├── asr/route.ts      在线语音识别代理（鉴权/限流/WAV 校验）
    ├── stats/route.ts    统计
    ├── feedback/route.ts 反馈 CRUD
    └── users/route.ts    用户列表
components/
├── BottomNav.tsx        固定底栏 2 项（计划/设置），内联 SVG
├── BottomNavWrapper.tsx  路由白名单控制底栏显示
├── BookSelector.tsx      书卷选择器
├── ProgressBar.tsx       三色进度条（绿=已掌握/橙=学习中/蓝=新）
├── VerseStudy.tsx        经文展示/背诵/比对/评分（学习核心，共享）
├── DiffSpans.tsx         差异分段渲染（经文与纲目共用，避免配色漂移）
├── ToastProvider.tsx     轻量 toast（useToast）
└── ui/                   shadcn 基础组件（button/card/badge/input/label/select/separator/tabs/dialog）
services/  card.ts(评分业务: rateCard) checkin.ts learn.ts outline.ts(纲目档位/分组) plan.ts practice.ts topic.ts(主题背经) verse.ts
db/        card.ts checkin.ts feedback.ts outline.ts plan.ts session.ts topic.ts user.ts verse.ts
lib/       auth.ts(会话/scrypt) fsrs.ts(算法) compare.ts(LCS) dailyverse.ts date.ts import-book.ts import-outline.ts(纲目导入) outline.ts(纲目纯函数) practice.ts(自由练习参数校验) topic.ts(主题解析/引用) import-topic.ts(主题导入) prisma.ts utils.ts
content/topics/ 主题系列清单（人工审校的经节引用，权威内容源；Demo: demo.json 福音/信心）
lib/asr/   config.ts(开关) index.ts(provider 选择) types.ts step.ts(阶跃星辰 SSE) tencent.ts(腾讯云) mock.ts(本地联调) wav.ts(16k PCM 校验) hotwords.ts rate-limit.ts
lib/audio/ recorder.ts(MediaRecorder + 16k WAV 转码)
types/index.ts            全局类型
prisma/    schema.prisma seed.ts
scripts/   create-local-user.ts(本地造号) sync-outlines.ts(只重建纲目) sync-topics.ts(重建主题目录) gen-icons.py(生成 APK 图标)
public/    manifest.json sw.js（自毁注销脚本：清旧缓存并注销历史 SW，页面不再注册） icons
www/       Capacitor 壳占位资源（启动等待页 index.html + icon.png，APK 用）
tools/feedback/  反馈闭环脚本（pull.ts/close.ts/lib.ts/README.md；inbox.md 为生成物不入库）
capacitor.config.json  APK 壳配置（appId / appName / server.url → 线上站点）
.github/workflows/build-apk.yml  GitHub Actions 构建 debug APK
.github/workflows/deploy.yml     GitHub Actions 构建 Web 并部署（push master）
deploy/    remote-deploy.sh（服务器侧切换/健康检查/保留 5 版）ecosystem.config.js（PM2）README.md（一次性设置/回滚/DB）
data/      bible.db(恢复本)  ← 不入 git；服务器上放 shared/data 供 current/data 软链
```

> `android/`（Capacitor 原生工程）由 CI `cap add` 生成，本地存在但不入库（`.gitignore` 已忽略）。

---

## 4. 数据模型（prisma/schema.prisma，SQLite，12 张表）

```
User 1─→N Plan / Card / Checkin / Feedback / Session
Book 1─→N Verse 1─→1 Annotation
           1─→N Card（FSRS 卡片，@@unique([userId, verseId])）
Plan: userId, bookId, versesPerDay(default 3), status(active/deleted)
Card: stability, difficulty, elapsedDays, scheduledDays, reps, lapses,
      state(new/learning/review/relearning), lastReview, due, introducedAt(首次离开 new 态，每日新卡配额)
Checkin: @@unique([userId, date])，date 为本地日期字符串 YYYY-MM-DD
Outline: bookId, bookName, chapter, section, level, seq(卷内文档顺序), content(原始标题行)
        @@unique([bookId, seq])；**不与 Book/Verse 建外键**（覆盖全 66 卷，背纲目不需要经文正文）
Topic: slug(唯一), series, name, summary, position
TopicVerse: topicId, verseId, position；@@unique([topicId, position]) / @@unique([topicId, verseId])
        ——主题背经静态目录，引用现有 Verse；由 content/topics/*.json 经 npm run db:topics 整表重建
```

FSRS 卡状态机：`NEW → LEARNING → REVIEW`，AGAIN 时进入 `RELEARNING`。

**Outline 全量入库**：`npm run db:seed` 或 `npm run db:outline` 从 `data/bible.db` 的 `outline` 表（`flag = 0`）导入 66 卷 / 3042 条，按卷整卷重建，可重复执行（已实测重跑数量不变、无重复）。

**Topic 主题目录**：`npm run db:topics` 从 `content/topics/*.json`（人工审校的经节引用）重建，引用到不存在的经节或篇首标题（`verse = 0`）时整体中止不落库。Demo 内容：1 个系列「信仰基要」/ 2 个主题（福音 13 节、信心 13 节）/ 27 节。

### 已入库数据（2026-08-10 实测 dev.db）

| 书卷 | 经节 | 注解 |
|------|------|------|
| 罗马书 | 433 | ✓ |
| 哥林多前书 | 437 | ✓ |
| 哥林多后书 | 257 | ✓ |
| 加拉太书 | 149 | ✓ |
| 以弗所书 | 152 | ✓ |
| 腓立比书 | 104 | ✓ |
| 歌罗西书 | 95 | ✓ |
| 约翰一书 | 104 | ✓ |
| **合计** | **1731** | **1614** |

数据源 `data/bible.db`；`lib/import-book.ts` 用 `node:sqlite` 直读增量导入（`prisma/seed.ts` 复用），不经过 JSON 中间产物。新增书卷：修改 `prisma/seed.ts` 的 `DEFAULT_BOOKS`（书卷索引数组），然后 `npm run db:push && npm run db:seed`。**不得删除 `prisma/dev.db` 来重建**（见 AGENTS.md §7）。

**seed 幂等性已实测**（2026-08-10，独立 `test.db` 上连续执行两次）：Book 8 / Verse 1731 / Annotation 1614 数量完全不变、无唯一约束错误、标记用户与卡片数据完好，确认不覆盖用户学习数据。

---

## 5. 核心算法

| 模块 | 说明 |
|------|------|
| `lib/fsrs.ts` | FSRS 间隔重复：`updateCard(card, rating)` 返回新 stability/difficulty/due/state；四评级 AGAIN/HARD/GOOD/EASY；另有 `recommendRating(accuracy)` 按背诵准确率推荐 |
| `lib/compare.ts` | LCS 中文经文比对：`compareVerse(input, target)` 产出差异段（错字/漏字/多字），`generateFillBlanks` 填空模式，`densityForStability` 按稳定性决定填空密度 |
| `lib/dailyverse.ts` | 每日金句：日期字符串 hash 选书选节，同一天恒定；结构 `DailyVerse{book,chapter,section,content,reference}` |
| `lib/date.ts` | 本地时区日期工具：`getTodayString/getDateString/getTodayLabel/isWeekday` |
| `lib/auth.ts` | scrypt 密码哈希 + session cookie（`logos_session`，30 天） |

---

## 6. 功能现状（Plan v2 已重构，2026-08-07 完成）

### 6.1 Plan 页
有计划的页面结构（自上而下）：
1. **日期顶栏**（如 `周五 · 8月7日`，`getTodayLabel`）
2. **今日任务卡**：`待复习 X 节 · 新经文 Y 节` + 全宽主按钮「开始今日学习」→ `/learn`（唯一 CTA）+ **今日已完成 N 节** + **新卡进度 `今日新卡/每日 M 节` 与进度条**（M=versesPerDay，`getTodayNewCount` 按 introducedAt 当日统计，复习卡不混入分母）
3. **签到→金句槽位**：未签到=签到卡（含连续天数 streak）；已签到=每日金句。**产品动线，结构不可改**
4. **书卷进度卡**：ProgressBar 三色（总进度）+ `每日 X 节 · 已学 N/总数` + `…` 菜单内「修改计划」「删除计划」（带 confirm）

无计划时：显示「新建背诵计划」表单（书卷选择 + 每日节数调节）。

### 6.2 学习页 /learn
- 队列 = 复习卡（**跨全部已学书卷**，`state != new` 且 `due <= now`，按 due/stability/verseId 排序，上限 50）+ 新卡（`state == new`，仅当前计划书卷且 `verse >= 1`，按章节顺序，取今日剩余配额 `versesPerDay − 今日首次引入数`）
- 三态：新卡先查看再背诵；**复习卡默认直接进入背诵**（背诵态顶部只显示经节引用，无「查看原文」按钮）→ 背诵输入 → 结果比对（≥90% 通过）。**提交不写库**：状态不单独写成文字，由按钮语义色表达——未通过只有橙色「重新练习」（原地重背、不限次数）；通过显示「重新练习」（次要）+ 绿色主按钮，点主按钮才入库评分并前进，最后一项主按钮文案为「完成学习」（自由练习「完成练习」），点击即结束（无单独「完成」按钮）。按钮 aria-label 带状态（未通过，重新练习 / 通过，下一组 / 通过，完成学习），不依赖颜色单独传意。连背结果**按节分行**展示差异（`compareVerseLines`），一眼看出漏的是哪一节；比对结果卡顶部带颜色图例：绿=背对、橙底=漏字（未背出）、红删除线=错字（示原文）、红底=多字（多背的）（2026-10-24）
- **会话内重学（2026-08-24，2026-10-23 调整）**：过不过由客观比对决定——准确率未到 **90%** → 不写评分，顶部只有「重新练习」，点击后**原地重背同一节**（清空输入、不换题、不限次数）直到通过。通过后点主按钮才入库一次评分（补考通过封顶 GOOD）；页面上方（仅多项会话）分段进度条只表示位置（已过/当前/未到），状态色只保留在结果页按钮上，避免重复；下方计数只算首答（「首答通过 N」）
- 填空模式：按卡片稳定性生成空位；展示和提交使用同一密度，且短经节至少挖出一字，避免填空态泄露完整原文。提交时把填空还原回整节再与原文比对，全部填对才得 100%（否则填空词对整节比对永远到不了 100%）
- 快捷键：`Space` 在结果页焦点不落于按钮、链接或输入控件时作为通过后的下一节/完成快捷键；控件聚焦时保留原生 Space 行为。未通过时 Space 不前进/不写库；`1-4`/`u` 已移除。结果页动作全在顶部（未通过：重新练习；通过：重新练习 + 主按钮），底部不放按钮。学习页顶部有「← 返回计划/练习」出口；学习页与自由练习页不显示底部导航（沉浸场景）。
- **语音输入（2026-10-20，可选；入口已隐藏 2026-10-24）**：原为移动端长按录音 → 16k WAV → `POST /api/asr` → 在线 ASR。**当前页面层已关闭入口**（learn/practice 页传 `asrEnabled={false}`）：背诵输入回归纯文本框，聚焦拉起输入法，语音输入由输入法自带能力承担。ASR 代码链路（`lib/asr/`、`lib/audio/`、`/api/asr`）保留不删，恢复时改回 `isAsrEnabled()`。
- **连背模式（2026-10-20）**：`Plan.reciteMode = passage` 时按 `passageSize` 把同章且节号连续的经节合成一组，节号断开处断组，落单（组内仅 1 节）的回退为普通单节任务（新建/修改计划可选“单节精背 / 连背多节”与每组节数）。`/learn` 以组为单位：顶部显示区间（如 1:1–5）与“连背 N 节”，整组一次比对与自动评分；评分通过 `/api/card` 的 `ratings` 在同一事务中原子写入组内每张卡（先整体校验；任一张卡失败时整组回滚），未到 90% 的组原地「重新练习」重练同一组（UI 已不提供撤销，`PUT /api/card` 为遗留接口）。连背组不提供填空模式，不展示注释/纲目/串珠。

### 6.3 自由练习 /practice（2026-10-22）
- **入口**：Plan 页书卷进度卡底部信息行右侧「自由练习 →」次要 tag 链接（与「背纲目 →」并列）；无计划时在新建计划表单下方同一行，可直接开练。
- **选择**：书卷（`BookSelector`）→ 章（下拉，显示"本章共 N 节"）→ 节范围（从/至，`至` 留空 = 章末，"整章"一键填充）；一次最多 50 节，**按数据库中的实际经节数**判断（章节节号可能不连续，如以弗所书 3 章 19 节、跨度 21）。`verse = 0` 的篇首标题（恢复本诗篇）不参与练习。可选「单节精背 / 连背多节 + 每组节数」，默认沿用当前计划的背诵设置；校验失败返回表单时保留刚才的连背选择。
- **数据**：`POST /api/practice` 按库校验节号范围并**幂等补建**缺失卡片（新卡 `state=new`、`due=now`；并发撞 `@@unique([userId, verseId])` 时降级逐节重试）；随后跳 `/practice?bookId=&chapter=&from=&to=[&mode=passage&size=]`，页面只读队列并复用 `LearnClient`（`practice` 模式）。
- **语义**：练习会话的学习动线与 `/learn` 完全一致（主动回忆、填空、自动判定与自动评分、会话内原地重练），仅完成页显示"练习完成！"并提供"再练一组 / 返回计划"；最后一项主按钮文案为「完成练习」或「回头重练」（见下）。**跳过与回头重练（2026-12-31）**：遇到困难的项（三节连背组也算一项）可在默写/查看态点「跳过这项」，不写库、不计通过、不计首答，位置前进；跳过的项排在本轮末尾的附加区（进度条多出对应分段，顶部计数如 `2/4`，并提示「已跳过 N 项，排在后面回头重练」）。主轮走完后回头重练跳过的项：若主轮最后一项通过且还有跳过的项，绿色主按钮文案变为「回头重练」；附加区不再提供跳过按钮；主轮最后一项若还有后续（跳过的项）也可跳过直接进入附加区。没有跳过项时行为与原先一致。调度逻辑收敛在 `lib/skip-queue.ts` 纯函数（只用于 `kind === "practice"`，今日学习与主题背经不受影响）。练习本身不做每日配额检查；评分照常写 FSRS，首次离开 `new` 态仍写 `introducedAt`，所以练习计划书卷的新经节会减少当日队列剩余额度（Plan 页"新卡进度"按计划书卷统计并封顶显示）。旧链接在卡片缺失（如清除数据后）时返回 409，回到选择表单。
- 连背分组复用 `services/learn.ts#groupTasksByReciteMode`（2026-10-22 抽出，供今日队列与自由练习共享，避免规则漂移）；分组**只按同章连续节号与每组节数，不因卡片状态缩小组**。组内含未学经节时带 `hasNew` 标记，整组先停查看态（顶栏与查看卡显示区间，如 4:15-19）再背诵，仍满足"先看再背"。每日学习页的新卡组另受每日新卡数限制（当日 3 节 → 新卡组最多 3 节），计划表单已加提示。

### 6.4 背纲目 /outline（2026-11-10）
- **定位**：独立的参考背诵系列，背恢复本经文章节标题。**不建卡片、不写 FSRS、不占每日新卡配额、不做复习调度**，背完即止（不记录长期进度）。与「学习流不展示纲目」的约束不冲突——那是背诵页不弹辅助内容，这里是纲目本身作为背诵对象。
- **入口**：Plan 页书卷进度卡底部信息行右侧「主题背经 →」「自由练习 →」「背纲目 →」三个并列次要 tag 链接之一；无计划时位于新建计划表单下方同一行。不进底部导航（仍为计划/设置两项）。
- **书卷范围**：跟着当前计划——有计划时书卷**锁死**为计划书卷（不显示书卷选择器，链接只带 `?tier=`，带其他 `book` 参数会明确提示"当前计划是《X》，只能背该卷纲目"）；无进行中计划时才可自由选 66 卷中的任意一卷（链接带 `?book=&tier=`）。
- **档位**：先选书卷再选「背到哪一层」。档位按每卷**实际存在**的层级归一，第 1 档永远是本卷最粗一级（罗马书 8 条主干；撒母耳记下/列王记下是上卷续篇、纲目从 L2 起；路得记只有一层）。实测全 66 卷档位 1–6 档不等。
- **分批**：一次会话 = 一卷 × 一档。超出 `MAX_OUTLINE_GROUP = 16` 条时按最粗层切块并贪心合并相邻块，单块仍超限才递归下分（父条目并入第一组）。实测最大组 18 条（创世记第 5 档）。
- **判定**：只要求默写**标题正文**，编号（叁/3/a）与经节范围（三21～五11）不用写、结果页逐条列出供核对。比对前抹掉破折号、波浪号、标点、空白。**逐行独立比对**（第 i 行对第 i 条），顺序写反 = 两条都错。沿用 90% 通过线、会话内原地重练、按钮语义色表达状态（未通过只有橙色「重新练习」），最后一项主按钮为「下一组」（无「完成」按钮）。
  - 组整体准确率按 `compareVerse` 归一化（忽略标点/空白）后的目标字数加权；2026-12-17 修复：此前用含原始标点的 `target.length` 做分母、用未归一化 segments 数对字，标题里带「，」「、」等时逐行全对也会被算成"漏字"、短标题甚至掉到 90% 以下。当前分子和分母都按忽略标点后的目标字数加权。
- **数据**：`Outline` 表全 66 卷 3042 条，由 `lib/import-outline.ts` 从 `data/bible.db#outline`（`flag = 0`）导入；`parseOutlineContent` 的范围识别兼容书卷缩写、全角数字、章节间空格与逗号分隔，避免范围混入必背标题。`npm run db:seed` 顺带同步，`npm run db:outline` 可单独重建。只读页面，**无 API Route**。**生产库 2026-12-30 补建 `Outline` 表并导入 66 卷 / 3042 条**（此前线上只有旧表、没有 `Outline`，`/outline` 报 `main.Outline does not exist`）；修复前备份 `prisma/dev.db.bak-20261230-outline`，修复后留 `prisma/dev.db.bak-20261230-after-outline`。
- **未做（可扩展）**：不提供语音输入（一行一条，ASR 不产生换行）；不记录背诵历史；不出题式反查（给范围说标题）。

### 6.5 主题背经 /topics（2026-12-24，Demo）
- **定位**：按主题归拢经节来背诵（如「福音」「信心」），主题数据是 `content/topics/*.json` 人工审校的经节引用（书卷+章+起止节，不写正文），由 `npm run db:topics` 整表重建 `Topic`/`TopicVerse`。**复用现有 `Card`/FSRS，不建第二套记忆**：主题只引用 `Verse`，同一节可属于多个主题并共用一张 Card；主题背诵本身不做每日配额检查，但评分照常写 FSRS 与 `introducedAt`（写后进入复习队列），因此与自由练习同理：在主题中首次学会计划书卷的新卡会扣减当日 `/learn` 剩余新卡额度（2026-12-30 确认统一口径）。主题 JSON 校验区间不重叠（含部分重叠）、单主题 ≤100 节、slug ≤64 位；导入器把书卷按需导入、引用校验、整表重建放在同一事务中，任一引用非法整体回滚。
- **入口**：Plan 页书卷进度卡底部信息行右侧第三个次要 tag「主题背经 →」，与「自由练习 →」「背纲目 →」并列；无计划时位于新建计划表单下方同一行。不加入底部导航。
- **目录页**：单列分组列表（不做方格卡片网格）：页首「基础」分区收纳自由练习 / 背纲目；主题按系列分组、细线分隔，每行主题名 + 摘要 + 已学 X/N。点主题进详情：摘要、细进度条（已学 X/N）、按主题编排顺序的经节列表（新的/学习中/已掌握）、底部主按钮「开始背诵」。
- **会话**：`POST /api/topics` 校验主题并幂等补建卡片（不重置已有卡片）→ 跳 `/topics?topic=slug&start=1`，按 `TopicVerse.position` 顺序（跨书卷不按章节重排）交给 `LearnClient`（`session` 配置：徽标「主题背经」、返回主题、完成文案「主题背诵完成！」/「完成背诵」）。单节精背；通过后评分仍走 `/api/card`。卡片缺失（清空数据后打开旧链接）返回 409 回详情页。
- **未做（Demo 范围）**：不做连背分组、不做完成徽章/历史、不做主题搜索与自定义主题；语音入口仍关闭。

### 6.6 其他页面
- **/settings**：用户卡（退出登录/后台入口）→ 数据管理（Tabs：备份/恢复/清除）→ 数据统计 3 项 → 反馈 → 关于。备份恢复保留连背设置、完整 FSRS 字段与 `introducedAt`；日期、范围和经文引用先校验，缺少对应书卷/经文时会拒绝导入并给出提示。
- **数据恢复校验**：恢复前校验计划、经节引用、有效日历日期与 FSRS 字段边界；卡片日期拒绝 `2026-02-30` 这类被 `Date` 自动进位的值，`elapsedDays/scheduledDays/reps/lapses` 必须是非负 32 位整数，错误输入在替换活动计划前整体拒绝。已有卡片保留原来的合并策略；导入结果明确提示未恢复卡片数量。
- **/admin**：用户管理（仅 admin）
- **/login**：账号密码登录；注册仅管理员
- **反馈闭环**：`GET /api/feedback` 支持 admin 分支（查全部含提交人）；`PATCH` **仅 admin 可改状态**（普通用户提交/查看自己的）；本地 `npm run feedback:pull / feedback:close <id>` 拉取处理线上反馈（详见 `tools/feedback/README.md`）
- **/learn**：最后一项主按钮为「完成学习」（练习为「完成练习」），点击即结束并显示"今日任务已完成"空状态（无单独「完成」按钮；回归测试覆盖）。结果页 `Space` 仅在通过时入库并前进；未通过时 `Space` 不前进、不结束、不写库（2026-12-17 修复：此前 `keydown` 未检查通过判定，未通过结果页按空格会直接调 `handleNext` 跳过当前项；`handleNext` 现在也自带 `mode === "result" && accuracy >= PASS_ACCURACY` 防御）。**2026-12-18 移除学习页章节快速跳转**：该入口可绕过未完成任务或返回已评分任务；现在会话仅能顺序推进，离开页面是显式放弃方式。

---

## 7. 设计系统（app/globals.css）

- **双主题** CSS 变量（`:root` 浅色 + `.dark` 深色），oklch 中性灰阶，无品牌色
- 圆角 `--radius: 0.625rem`（10px）；`@utility glass` 毛玻璃
- 进度三色语义（可换色相但语义保留）：绿=已掌握 / 橙=学习中 / 蓝=新
- 移动优先：`max-w-lg`（448px）单列，底部 2 项固定导航（计划/设置，`BottomNavWrapper` 白名单，兼容 `env(safe-area-inset-bottom)`），body `pb-[calc(4rem+env(safe-area-inset-bottom))]`
- 图标：lucide（组件内联 SVG）
- 设计参考：`.codebuddy/plan/ui-designer-brief.md`（视觉线框）、`.codebuddy/plan/ui-agent-reference.md`（工程视角）

---

## 8. 已知问题 / 待办

**2026-10-24 语音入口隐藏（功能保留）**：背诵输入回归纯文本框，聚焦拉起输入法，语音输入由手机输入法自带能力承担，不再依赖第三方 ASR API。页面层关闭（learn/practice 传 `asrEnabled={false}`），整条 ASR 链路保留，恢复时改回 `isAsrEnabled()`。同日：比对结果卡顶部新增颜色图例（绿=背对、橙底=漏字、红删除线=错字、红底=多字）。

**2026-10-20 在线语音识别（StepAudio 3 优先；代码完成，入口已于 10-24 隐藏）**：
- 新增 `lib/asr/`：provider 适配（阶跃星辰 StepAudio 3 ASR SSE、腾讯云 `SentenceRecognition`、本地 mock）、16k PCM WAV 校验、热词、限流；`app/api/asr` 做鉴权/限流/输入校验。
- Step 支持普通域名与 Step Plan 两种接入：`STEP_API_BASE=https://api.stepfun.com` 默认 `stepaudio-3-asr-max`，`/step_plan` 前缀默认 `stepaudio-2.5-asr`；可用 `STEP_ASR_MODEL` 覆盖。
- 客户端 `lib/audio/recorder.ts` 用 MediaRecorder 录音并由 Web Audio API 转 16k 单声道 WAV，服务器不需要 ffmpeg；Step/腾讯都直接支持该格式。
- 学习页背诵态新增“按住 说话”大区域（仅全文/连背模式、服务端已配置时显示）；识别结果只填入输入框，用户确认后提交；失败回退手输。
- 本地用 `ASR_PROVIDER=mock` 跑通登录 → 上传 WAV → 识别 → 返回经文原文的端到端；Step/腾讯 provider 均按官方文档实现并用单测覆盖（SSE 解析、请求体、错误收敛）。生产侧凭据在 `/root/logos/shared/.env`（`ASR_PROVIDER=step` + `STEP_API_KEY` + Step Plan 前缀，不入库），真实 E2E 已通过；剩余待办为 APK/Capacitor 真机麦克风权限验证。
- 测试：`lib/asr` 单测 20 个（WAV 校验、热词、限流、provider 选择、mock、Step SSE 解析与 provider）+ 语音 UI 组件测试 8 个（`verse-reciter` 4 / `voice-gate` 4）。

**2026-08-10 学习核心改进（对应产品评审三个 P0）**：
- ~~每日新卡配额失效（versesPerDay 只是每次进入上限）~~ —— **已修复**：Card 增加 `introducedAt`，`services/card.ts#rateCard` 在首次离开 new 态时写入；今日新卡 = `versesPerDay − 今日引入数`；含集成测试（学满后再取为 0、次日重置）
- ~~换计划删除学习历史~~ —— **已修复**：换计划/删除计划不再删卡（卡片永久化），复习队列跨全部已学书卷；建卡改为幂等（`getExistingCardVerseIds`），避免重复建卡撞唯一约束
- ~~复习卡先显示原文削弱检索练习~~ —— **已修复**：复习卡默认直接进入背诵态，背诵态不提供「查看原文」；`recommendRating` 的 `peeked` 封顶作为防御性机制保留（当前 UI 不触发）
- ~~跨节状态串扰（上一节的输入/比对结果残留到下一节，如显示 1:4 却按 1:2 判 100%）~~ —— **已修复**（`LearnClient`）：任务顺序推进时原子清空全部单次背诵状态；keydown 通过 ref 读取最新处理器，消除旧闭包把 Enter/评分误接到上一节的窗口；评分加防重锁；已移除章节快速跳转入口，避免跳过未完成任务或回到已评分任务

**2026-10-20 Web 构建外迁 GitHub Actions（已完成）**：
- 新增 `.github/workflows/deploy.yml`：push `master`（纯文档改动除外）→ ubuntu-24.04 上 `npm ci → prisma generate → next build` → 打包 `.next/standalone` → scp → 服务器 `releases/<sha>` + `current` 软链 + PM2 reload。
- 首次部署 `2ed26d2` 已上线：`/root/logos/current -> releases/2ed26d2...`，PM2 进程改为 `current/server.js`（端口 3001），本地与公网 `/login` 均 200；数据库计数与部署前一致、完整性 `ok`；`/api/book/import` 通过 `current/data -> shared/data` 正常返回 66 卷（8 卷已导入）。
- 服务器只接收产物，**禁止再执行 `npm ci` / `npm run build`**；`deploy/README.md` 记录一次性目录/Secrets/回滚/schema 变更步骤。首次部署脚本会自动删除旧的 `npm start` PM2 条目，后续部署走 `startOrReload`。
- 数据库 `/root/logos/prisma/dev.db` 与运行时 `/root/logos/shared/.env` 在发布目录之外；`DATABASE_URL` 必须绝对路径。经文源库放 `/root/logos/shared/data`，由 `current/data` 软链引用。
- `aliyun-logos` 已在 server-ops config 设 `deploy_disabled: true`，旧的一键部署被拦截。

**2026-08-24 反馈闭环（#14 / #13）**：
- **#14 [BUG] 学习内容缓存过期**：根因是 Next.js 客户端 Router Cache 默认 30 秒内复用已访问动态页面的 RSC 载荷——复习后 30 秒内重进 `/learn` 仍显示旧队列（Plan 页任务摘要同理）。修复：`next.config.ts` 增加 `experimental.staleTimes = { dynamic: 0 }` 全局关闭动态页客户端缓存。
- **#13 [建议] 结果页看不到自己提交的原文**：`VerseResult` 新增"你的提交"卡（`submitted` prop；全文模式=输入原文，填空模式=填空还原整节），放在"原文"与"比对结果"之间；`LearnClient` 提交时记录 `submitted`，切换任务时随原子清空。

**2026-08-24 会话内重学（待办 #5 落地；2026-10-23 改为原地重背）**：
- 学习页判定"过"改为客观标准（2026-10-23 调整为 90%）：LCS 准确率未到 **90%** → **不写任何评分**，结果页顶部只有橙色「重新练习」，点击后原地重背同一节（清空输入、不换题、不限次数）；不再有"插回队尾/重学徽标/跳过本节/每会话次数上限"。
- 通过后点「下一组/下一节」才入库一次评分（`recommendRating`；补考通过封顶 GOOD），评分写 FSRS 决定下次间隔。
- 填空模式评分语义修正：提交时把填空还原回整节再比对，全部填对才得 100%（原实现拿填空词对整节比，永远到不了 100%）。
- 撤销评分交互已在同次改动中从 UI 移除（`LearnClient.handleUndo` 已删除，`PUT /api/card` 成为无调用方的遗留接口）。
- 组件测试：未通过只显示「重新练习」+ 原地重背 + 不限次数重练 + 通过才入库（补考封顶 GOOD）。

**2026-08-22 反馈闭环（#12 / #10）**：
- **#12 [建议·阿布] 采纳「主动回忆」流改造**：原"先看完整原文再默写"改为 view/recite 阶段均不显示经文原文，仅比对阶段展示原文；学习流**不展示**任何注释/纲目/串珠（早期 `HintPanel`/`AnnotationPanel` 已删除，`/api/annotation` 数据与接口暂留但默认不从 UI 暴露）；`recommendRating` 的 `peeked` 封顶逻辑保留为防御性机制（当前 UI 不再触发）。`AGENTS.md §3` 不变量已同步更新。
- **#10 [建议·test] 暂不改**：诊断显示复习卡本就合并于 `/learn` 队列（`learn.ts#reviewWhere` 跨书卷、排前），且早期 `Card` 状态以 new 为主、到期复习卡极少，故"找不到复习"非缺陷，关闭并说明。

**2026-12-18 统计口径修正**：`/api/stats` 的 `verses` 现在只统计 `verse >= 1` 的书库正文经节，排除诗篇等数据中的篇首标题；设置页文案改为「书库经节」，卡片与签到仍按当前用户隔离统计，并新增接口集成测试。

**2026-12-30 整体 CR 修复批次（已解决）**：
- **学习流**：填空模式跨任务泄漏到连背组导致卡死/显示挖空原文已修复（统一 `effectiveFillMode = fillMode && !isPassage`）；背诵态 `Enter` 不再劫持聚焦按钮/链接；背纲目结果页 `Space` 排除聚焦控件、「再背一遍」在计划锁卷时不带 `book` 参数；`getDailyVerse` 排除 `verse=0` 篇首标题；`/practice` 去掉重复返回条。
- **安全与数据事务**：删除无调用方的 `PUT /api/card` 与 `CardSnapshot`/`passageCards` 死字段；单卡评分 `rateCard` 复用事务路径 `rateCardsAtomic`；计划创建/修改（软删+建计划+补卡）单事务并校验 `bookId`/`versesPerDay(1–10)`/`passageSize(2–10)`；数据恢复与清除包进单事务（仅 P2002 视为已存在跳过，其它异常整体回滚）+ 10MB 请求体上限（413）；新增 `lib/api-error.ts` 收敛所有 API 异常（不再回传 Prisma/路径原文）；登录按 IP+用户名失败限流（10 分钟 20 次，429）+ login/logout Origin 校验 + `destroySession` 完整清除 cookie；`/api/annotation`、`/api/book/import` GET 补鉴权；反馈限流 5 次/分；签到并发 P2002 幂等；Plan 摘要与队列共享 `now`。
- **主题背经**：区间重叠校验、单主题 ≤100 节、slug ≤64 位正则校验；`import-topic.ts` 把书卷按需导入+引用校验+主题重建放在同一事务（失败全回滚）；目录查询去 N+1；空态不暴露运维命令。配额口径与自由练习统一（会扣当日新卡额度）。
- **部署与工程**：`deploy.yml` 增加 ESLint + 全量测试门禁；导出全新临时库 DDL `deploy/schema-expected.sql` 与 `prisma/schema.prisma` 到产物，服务器 `remote-deploy.sh` 在切软链前用 `deploy/check-schema.py` 阻断 schema 不匹配发布；修正文档中在服务器旧 checkout 裸跑 `prisma db push` 会删新表的危险指引；`tests/fixtures/setup.ts` 改为顶层立即执行；清理废弃 `scripts/extract-verses.ts`、`scripts/deploy.ps1`、`data/bible_kjv.db`，`public/sw.js` 改为自毁注销脚本；移动端底栏 `safe-area-inset-bottom` 与 `aria-current`、PWA 主题色 #ffffff、底栏白名单测试补齐。

未处理项：
1. **积压时减少新卡**：`MAX_REVIEW_PER_DAY=50` 仍为死上限（评审建议项，待做）。
2. **评分按钮显示下次间隔**：`POST /api/card` 已返回 `nextInterval`，前端未展示（评审建议项，待做）。
3. **依赖安全审计（2026-12-30）**：`npm audit` 全依赖 35 项（5 critical、15 high、15 moderate），`npm audit --omit=dev` 11 项（0 critical、7 high、4 moderate，主要涉及 sharp/libvips、source-map-js、腾讯 ASR SDK 传递依赖 uuid），待单独评估升级。
6. **依赖安全审计（2026-12-18）**：更新后 `npm audit` 全依赖仍报告 34 项（5 critical、14 high、15 moderate）；`npm audit --omit=dev` 报告 11 项（0 critical、7 high、4 moderate）。原先 Next.js / Capacitor Android 的 critical 已消除；剩余直接项涉及 Prisma 7 与 Next 16 的升级路径，另有传递依赖需单独分级处理，未运行批量 `audit fix`。

---

## 9. 测试现状与建议

**现状（2026-12-30 实测：34 文件 / 291 用例全绿）**：
- 单元测试：`lib/skip-queue`（8：跳过/附加区顺序/最后一项/结束边界）、`lib/fsrs`（15，含 peeked 封顶与 90% 通过线）、`lib/compare`（23，含全组合还原、连背按节拆分、短经节填空最少挖一字）、`lib/date`（12）、`lib/asr`（20：WAV 校验/热词/限流/provider 选择/mock/Step SSE）、`lib/outline`（37：标题解析含真实范围格式、档位归一、分批不切碎/不丢条、逐条比对含顺序写反与漏条、标点全对 100% 及整体加权回归）、`lib/topic`（10：主题内容校验/范围展开/引用区间展示）
- 集成测试：学习队列 14 场景（隔离/排序/上限 50/统一 `now`/每日新卡配额）、连背分组 4、连背评分可靠性 8（整组原子写入/归属校验/重复 ID/故障回滚）、修改计划 6（含排除 `verse = 0` 与 DB 层用户归属）、统计接口 1（排除 `verse = 0` 并按用户隔离）、备份恢复 6（连背与 FSRS 状态保真/拒绝缺失经文/日期与整数边界/坏计划不破坏现有计划）、Card DateTime 存储诊断 2、卡片 DB/当日/`introducedAt` 4、反馈 admin 3
- 组件测试（jsdom + @testing-library/react）：`practice-skip` 5（跳过不写库并前进、排到末尾回头重练、无跳过项照常结束、未通过结果页无跳过按钮、Space 与回头重练）、`OutlineSetupClient` 5（计划书卷锁死无选择器、有计划链接只带 tier、无计划需选卷、回填书卷档位正确、错误提示）、`LearnClient` 10（跨节状态隔离、最后一项即结束、未通过只显示重新练习、不限次数原地重练、通过才入库且补考封顶 GOOD、Space 状态与焦点按钮行为、填空一致性与短经节、最后一项未通过 Space 不结束、多章任务不显示章节快速跳转）、`passage` 3（一组一评、未通过原地重练、混合组先看再背）、`practice` 3、`PlanClient` 4（签到反馈、显示今日完成数）、`OutlineSessionClient` 7（查看态不泄露标题、未通过无前进按钮、通过后双按钮与语义色、下一组（无「完成」按钮）、原地重练、编号范围核对、空输入禁用提交）、`VerseReciter` 4、`voice-gate` 4
- 集成测试（自由练习）：参数校验 5 组 + 服务 14 组（补卡幂等/并发降级、章末解析、越界 400、真实节数上限、跨用户隔离、缺卡 409、连背分组与混合状态不缩组、0 节排除、章节隔离）
- 集成测试（主题背经）：7 场景（目录系列分组与已学数隔离、详情按主题编排顺序、startTopic 幂等补卡不重置已有卡、未知主题 404、getTopicTasks 跨书卷按 position 排序、缺卡 409、同一节跨主题共用 Card）
- 测试库隔离：`prisma/test.db` + `tests/fixtures/setup.ts` 进程级校验 + `reset-test-db.ts` 精确路径保护（拒绝 dev.db）
- 当前共 **304 个用例**；`npm run test` / `test:db:reset`。`test:coverage` 统计 10 个核心文件（`lib/fsrs`、`lib/compare`、`lib/date`、`lib/outline`、`lib/topic`、`services/learn`、`services/card`、`services/outline`、`services/topic`、`db/card`）
- `/topics` 冒烟（2026-12-24，本地生产 `npm start` + admin 账号）：目录页含基础分区与两个主题；`?topic=gospel` 详情 13 节全部"新的"；`POST /api/topics` 返回 `count 13 / created 8` 并补建卡片；`?topic=gospel&start=1` 会话页渲染正常；`POST /api/card` 通过后 FSRS 写入与前 3 张冒烟卡片已清理。
- `/outline` 冒烟（2026-11-10，dev server + 临时账号）：有计划（罗马书）时表单显示「罗马书 · 当前计划」且无书卷选择器、`?tier=2` 正常开背（3 组/39 条）、`?book=50&tier=2` 明确报错；无计划时出现新旧约书卷选择器、`?book=8&tier=1`（路得记，dev.db 未导入经文）正常出 7 条。临时账号 / session / plan 已全部删除。

**功能验收基线**（Plan v2 人工验证过，可作为回归清单）：
1. 无计划：/plan 显示创建表单
2. 有计划：日期顶栏 → 今日任务卡 → 签到卡/金句槽位 → 书卷进度卡（标题行右侧带三色图例，底部信息行带「主题背经 →」「自由练习 →」「背纲目 →」三个 tag）
3. 摘要数字与 /learn 队列实际数量一致（复习+新卡）
4. 主按钮唯一入口 /learn；/review 应 404
5. 签到→金句动线：未签到显签到卡，签到后同一位置变金句
6. 删除计划仅在 `…` 菜单
7. 学习流：主动回忆 —— view/recite 不显示原文，仅比对阶段展示原文；不展示注释/纲目/串珠；新卡 view 仅经节引用再进背诵，复习卡默认直接背诵；结果页不出现掌握程度选择，不单独显示通过/未通过文字，由按钮语义色表达（未通过=只有橙色「重新练习」；通过=「重新练习」+绿色主按钮，最后一项为「完成学习」/「完成练习」，点主按钮才入库）；<90% 原地重背、不限次数；快捷键只有 `Space`（`1-4`/`u` 已移除），无撤销/完成按钮；学习页与主题背经无跳过按钮，自由练习允许跳过并回头重练（见 §6.3）；学习页无底部导航，顶部有返回链接
8. 每日新卡配额：学满 `versesPerDay` 张新卡后，当天再次进入 /learn 不再出新卡；次日恢复
9. 换计划不丢进度：切换书卷后，旧书卷到期复习卡仍出现在 /learn 队列，卡片数据保留

**下一步建议**：
- E2E：Playwright（未装），配置 `serviceWorkers: "block"` 避免 PWA 缓存干扰；主流程登录→建计划→学习→签到→导出
- API 鉴权集成测试：未登录写接口 401、跨用户隔离、重复签到幂等、建计划事务性
- 主题背经 Demo 后续：扩充 `content/topics/*.json` 的主题与系列（按需补导入其余书卷经文）、加主题分批与连背、`TopicSeries` 表（若系列需要排序/简介）、组件测试 `TopicsClient`/`TopicDetailClient`；`page.tsx` 里 `if (topicSlug)` 分支已改为同一页渲染 `TopicRoute`，后续可直接并入。

---

## 10. 相关文档

- `AGENTS.md` — 长期契约、产品不变量、安全红线
- `docs/OPERATIONS.md` — 部署、PM2、Caddy、服务器差异
- `deploy/README.md` — GitHub Actions 构建部署、一次性设置、回滚、schema 变更
- 旧项目 `D:\AIWorkSpace\project\bible-memorize` 仅作算法/行为参考（`scripts/extract-verses.ts` 已废弃，导入走 `lib/import-book.ts`）
