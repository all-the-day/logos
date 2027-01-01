# Logos — 圣经背诵学习 APP：Agent 工作约定

`AGENTS.md` 是项目级 Agent 工作契约，不是更新日志。它记录任何 Agent 长期都必须遵守的规则、不变量与红线；频繁变化的状态信息放在 `PROJECT_BRIEF.md`，运维细节放在 `docs/OPERATIONS.md`。

## 1. 文件作用域与权威顺序

| 文档 | 内容 | 更新频率 |
|------|------|---------|
| `AGENTS.md` | 长期规则、产品不变量、架构边界、测试与安全红线（本文件） | 低 |
| `PROJECT_BRIEF.md` | 当前目录结构、书卷库存、功能进度、已知问题、下一步 | 随功能变化 |
| `docs/OPERATIONS.md` | 部署、PM2、Caddy、服务器差异（不含凭据） | 运维变化时 |
| 代码 / schema / package 配置 | 当前实现事实的核验依据 | — |

权威顺序：产品约束、安全规则以 `AGENTS.md` 为准，除非用户明确覆盖；实现事实以代码、schema、package 配置为核验依据。
冲突处理：不得静默忽略冲突，应修正文档或报告问题。

## 2. 项目一句话说明

Logos（"太初有道"）是移动端优先的中文圣经背诵 PWA：中文恢复本，FSRS 间隔重复，每日"复习旧卡 + 学新卡"，签到后原位切换为每日金句。

技术栈：Next.js 15 App Router + React 19 + TypeScript + Tailwind v4 + shadcn/ui + Prisma 6 + SQLite。
Node.js ≥ 22（`lib/import-book.ts` 依赖 `node:sqlite`；以 `package.json#engines` 为准）。

## 3. 产品不可破坏约束

- 产品为移动端优先的中文圣经背诵 PWA，内容仅中文恢复本（英文 KJV 于 2026-11-09 移除，不得重新引入），全中文 UI。
- 首页跳转 `/plan`；底部导航固定为计划、设置两项（`BottomNavWrapper` 白名单控制，笔记功能已于 2026-11-09 移除）。**学习页 `/learn` 与自由练习页 `/practice` 不显示底部导航**（沉浸式背诵场景，避免误触跳走），顶部提供「← 返回计划/练习」显式出口；`/outline`（背纲目）与 `/topics`（主题背经）同样**不得**加入底部导航。
- `/review` 已下线，不得恢复为独立入口；学习统一进入 `/learn`。
- Plan 页有计划时按以下顺序展示：
  1. 日期顶栏
  2. 今日任务卡
  3. 签到／每日金句槽位
  4. 书卷进度卡

  主题背经、自由练习与背纲目是书卷进度卡底部信息行右侧**并列的三个次要 tag 链接**（「主题背经 →」「自由练习 →」「背纲目 →」；无计划时位于新建计划表单下方同一行），不得插到上述四块之间，也不得成为第二个主 CTA。书卷进度卡的标题行右侧放三色进度图例（已掌握/学习中/新的数量，三项之和即全书节数），因此卡片内不再单独显示「每日 N 节 · 全书已学 X/Y」。
- "签到卡原位切换为每日金句"是核心产品动线，不得拆成两个独立区块。
- "开始今日学习"是 Plan 页唯一主 CTA，指向 `/learn`。
- 删除计划只能位于书卷进度卡的更多菜单（"…"）中，并要求确认。
- 今日任务摘要必须与 `/learn` 实际队列一致（共享查询条件）。
- 复习队列不得包含 `state = new` 的卡片；复习队列跨全部已学书卷（卡片是用户永久学习资产：换计划、删除计划都不删除卡片；真正重置学习进度只能在设置页"清除数据"）。
- 新卡仅从当前计划书卷引入，且每日受配额限制：今日新卡数 ≤ `versesPerDay − 今日首次引入数`（`Card.introducedAt` 记录首次离开 `new` 态的时间，重学不重复计数）。该限制作用于 `/learn` 的**自动**引入；用户主动发起的自由练习不受队列配额约束（见下条）。
- 学习页动线（主动回忆）：view 与 recite 阶段均不呈现完整经文原文，仅比对阶段展示原文用于核对。**学习流不再展示经文注释、纲目、串珠等辅助内容**（相关数据与 `/api/annotation` 暂时保留，默认不从 UI 暴露）。
- 新卡先进 view（仅经节引用）再进入背诵态；含未学经节的连背组同样先 view。复习卡（learning/review/relearning）默认直接进入背诵态，背诵态顶部展示经节引用。默写期间不得查看原文。**提交后不再让用户手选掌握程度**：提交只做 LCS 比对并展示结果，**不写库**；准确率 **≥90%（`PASS_ACCURACY`）为通过**，<90% 判未通过。结果页顶部**不单独显示「通过/未通过」文字，用按钮语义色表达状态**：未通过时只有橙色「重新练习」（原地重背同一节、清空输入、不写库、不限次数）；通过时「重新练习」（次要）与绿色「下一组/下一节/完成学习」（主）并列，**点主按钮才把这一组入库评分**（`recommendRating`；补考通过封顶 GOOD）并进入下一项或结束。**没有单独的「完成」按钮**，最后一项主按钮文案变为「完成学习」（自由练习为「完成练习」），点击即结束；学习页 `/learn` 与主题背经**没有跳过按钮**，要放弃只能离开页面（顶部返回链接；学习页与练习页都不显示底部导航）。**自由练习 `/practice` 允许跳过**（2026-12-31）：遇到困难的项可在默写/查看态点「跳过这项」，该项不写库、不计通过、不计首答，排到本轮末尾的附加区，主轮走完后回头重练；跳过只在非末尾项出现，附加区不再提供跳过；主轮最后一项通过且还有跳过的项时，主按钮文案为「回头重练」（补考规则不变），没有跳过项时照常显示「完成练习」并结束。按钮的可访问名必须带状态（如「未通过，重新练习」/「通过，下一组」/「通过，完成学习」），不得只靠颜色传达状态（WCAG 1.4.1）。快捷键 `Space`（下一节/完成，即入库并前进或结束）不得破坏，`1-4` 与 `u` 已移除。页面上方（仅多项会话）显示分段进度条，**只表示位置**（已过/当前/未到），不使用通过状态色——通过与否由结果页按钮的语义色表达，避免重复；下方计数只统计**首答**通过项（「首答通过 N」）。`recommendRating` 的 `peeked` 封顶逻辑保留为防御性机制（当前 UI 不触发）。
- **语音输入（可选，2026-10-20；入口已隐藏 2026-10-24）**：原文设计为移动端长按录音 → `lib/audio/recorder.ts` 转 16k 单声道 WAV → `POST /api/asr` → 在线 ASR（阶跃星辰 StepAudio 3 或腾讯云，`ASR_PROVIDER` 选择）→ 识别文本填入输入框。**当前状态：页面层已关闭入口**（`app/learn/page.tsx` 与 `app/practice/page.tsx` 传 `asrEnabled={false}`），背诵输入回归纯文本框——聚焦即拉起手机输入法，语音输入由**输入法自带**能力承担，不依赖第三方 ASR API。整条 ASR 代码链路（`lib/asr/`、`lib/audio/`、`/api/asr`、`ASR_PROVIDER` 配置）**保留不删**，恢复时把两个页面的 `asrEnabled` 改回 `isAsrEnabled()` 即可。识别文本仅填入输入框由用户确认后手动提交、不自动提交；音频不落盘、不写日志等约束对恢复后依然有效。
- **连背模式（passage，2026-10-20）**：`Plan.reciteMode = passage` 时按 `passageSize` 把同章且**节号连续**的经节合成一组；节号断开处断组，落单（组内仅 1 节）的回退为普通单节任务（保留填空切换）。`/learn` 以组为单位呈现（顶部显示区间如 1:1–5），整组一次文字比对与自动评分，评分通过 `/api/card` 的 `ratings` 批量写入组内每张卡（先整体校验并在同一事务中原子写入；任一张卡失败时整组回滚，每张卡在组内只出现一次）；评分不支持撤销（`PUT /api/card` 已于 2026-12-30 移除）。未到 90% 的组在原地点「重新练习」重练同一组。连背组不提供填空模式，不展示注释/纲目/串珠；结果页按节分行展示差异，便于定位漏的是哪一节。新卡组仍受「今日新卡数」约束：配额不足时组小于 `passageSize`（复习组不受影响；计划表单会提示），这是配额不变量的必然结果，不得为提高组大小而突破配额。
- **会话内重学（过不过由客观比对决定）**：LCS 准确率未达 90%（`PASS_ACCURACY`）的卡片判定为"未通过"，**不写任何评分**；结果页只提供「重新练习」——原地重背同一节（清空输入回到默写态），不换题、不限次数，直到通过。通过后点「下一组」才入库一次评分（按当次准确率，补考通过封顶 GOOD）。
- **自由练习（2026-10-22）**：`/practice` 允许**不依赖进行中的计划**，按「书卷 → 章 → 节范围」任意指定要背的内容（如腓立比书 4:15-20）；`to` 留空表示到章末，一次最多 50 节（按数据库中**实际经节数**判断——章节节号可能不连续；`verse = 0` 的篇首标题不参与练习）。可选单节精背 / 连背多节（复用 `services/learn.ts` 的连背分组规则，落单回退单节）。分组**只按同章连续节号与每组节数**，不因卡片状态变化而缩小；组内含未学经节时带 `hasNew` 标记，整组先停在查看态（只显示经节引用区间，如 4:15-19）再背诵。开始练习经 `POST /api/practice` 校验范围并**幂等补建缺失卡片**（并发撞唯一约束时逐节降级重试）；练习会话复用 `/learn` 的学习动线（主动回忆、填空、自动判定与自动评分、会话内原地重练），仅完成文案（「完成练习」）与返回入口不同。练习本身**不做每日配额检查**（用户明确指定要背的内容，配额只约束 `/learn` 的自动引入）；但评分仍写 FSRS、首次离开 `new` 态仍写 `introducedAt`，因此练习计划书卷的新经节会减少当日队列剩余额度（Plan 页新卡进度按计划书卷统计并封顶显示）。不得另建卡片表或第二套背诵实现；自由练习**不得**加入底部导航（仍为计划/设置两项），`/practice` 页面本身也不显示底部导航（与 `/learn` 一致，沉浸场景）。
- **背纲目（2026-11-10）**：`/outline` 是**独立的参考背诵系列**，与背经互不影响——不建 Card、不写 FSRS、不占每日新卡配额、不做复习调度（背完即止，无长期进度记录）。背诵对象是恢复本经文章节标题（`Outline` 表，全 66 卷 3042 条），**只要求默写标题正文**（如「称义」「定罪」），编号（叁/3/a）与经节范围（三21～五11）不用写、结果页给出供核对；比对时抹掉破折号、波浪号、标点与空白。**书卷范围跟着当前计划**：有计划时书卷锁死为计划书卷（表单不提供书卷选择器，链接只带 `tier`，带其他 `book` 参数时明确报错而不是静默改卷）；**只有无进行中计划时**才允许自由选任意书卷。**档位 = 背到第几层**，按每卷**实际存在**的层级归一（撒母耳记下、列王记下在恢复本里是上卷续篇，纲目从 L2 起；路得记只有一层），保证任何一卷的「第 1 档」都是本卷最粗的那一级，往上是渐进累加。一次会话 = 一卷 × 一档；超过 `MAX_OUTLINE_GROUP`（16）条时按最粗层切块并**贪心合并相邻块**（不得切成一堆两三条的碎组），单块仍超限才递归下分、父条目并入第一组。判定**逐行独立比对**（第 i 行对第 i 条），顺序写反必须如实判为两条都错，不得改成「整段 LCS 后归属回各行」；沿用 90% 通过线与会话内原地重练。**纲目不是学习流的辅助内容**：上文「学习流不展示纲目」的约束仍然有效，禁止把纲目塞回 `/learn` 的背诵页。
- **主题背经（2026-12-24，Demo）**：`/topics` 是按主题系列背诵经节的模块（如「福音」「信心」），主题清单是 `content/topics/*.json` 人工审校的经节引用（书卷+章+起止节，不写正文），由 `npm run db:topics` 整表重建静态目录表 `Topic`/`TopicVerse`。**复用现有 `Card`/FSRS，不建第二套记忆**；主题只引用 `Verse`，同一节可属于多个主题并共用一张 Card；主题背诵本身**不做每日配额检查**（用户明确选的主题），但评分照常写 FSRS、首次离开 `new` 态写 `introducedAt`，因此与自由练习同理：**在主题中首次学会计划书卷的新卡会扣减当日 `/learn` 剩余新卡额度**（2026-12-30 用户确认统一口径）。主题 JSON 校验：同一主题内引用区间**不得重叠**（含部分重叠，防止同一节在一次会话中重复出现），单条范围 ≤21 节、单主题总节数 ≤100 节、slug ≤64 位小写字母/数字/连字符。会话复用 `LearnClient`（`session` 配置控制返回入口与完成文案），评分仍走 `/api/card`；`POST /api/topics` 是唯一新增写接口（校验 slug 格式与长度 + 幂等补卡）。目录页为单列分组列表，不做方格卡片网格；「基础」分区收纳自由练习与背纲目。不加入底部导航；不破坏 Plan 页唯一主 CTA。

## 4. 架构边界

```
Server Component (page.tsx)  鉴权 + 读取（可调用 Service / DB 层）
        ↓ props
Client Component (*Client.tsx)  用户交互（不得直连 Prisma）
        ↓ fetch
API Route (route.ts)  写操作 + 登录态 cookie
        ↓
Service Layer (services/*.ts)  业务逻辑
        ↓
DB Layer (db/*.ts)  Prisma 查询
        ↓
SQLite (prisma/dev.db)
```

- Server Component 负责鉴权和读取，可调用 Service 或 DB 层；不得直接写。
- Client Component 只负责交互，不得直接访问 Prisma。
- 写操作默认路径：`Client → API Route → Service → DB → Prisma`。
- API Route 必须校验登录态、资源所有权和输入边界。
- 语音识别：`Client` 录音 → `POST /api/asr`（鉴权/限流/输入校验）→ `lib/asr` provider → 云厂商；密钥只在服务端环境变量，客户端不得直连厂商。
- 自由练习：`POST /api/practice` 校验节号范围并幂等补建卡片（写）；`GET /api/practice` 只提供章节节号信息；`/practice` 页面只读队列，卡片缺失（清数据后的旧链接）返回 409 并回到选择表单。参数格式与连背 size 的校验在 `lib/practice.ts` 纯函数中；节号范围与真实节数上限由服务端按数据库校验，客户端只做即时提示，最终以服务端为准。
- 背纲目：纯只读，**没有 API Route**——`/outline` 由 Server Component 调 `services/outline.ts` 读档位与分组后传给客户端组件；标题解析、档位、分批、逐条比对全部收敛在 `lib/outline.ts` 纯函数中（页面与 service 不重复实现）。数据由 `lib/import-outline.ts` 从 `data/bible.db` 的 `outline` 表（`flag = 0`）导入。
- DB 层只封装 Prisma 查询，不应包含 UI 或 HTTP 逻辑。
- 核心业务规则优先放在 Service 或纯函数中，避免在页面和 API 中复制。
- 日期敏感逻辑使用统一日期工具；`DateTime` 写入 Prisma 前必须转换为有效的 `Date`；测试时区固定为 `Asia/Shanghai`。

## 5. 数据、鉴权、日期规则

- SQLite 单文件 `prisma/dev.db`，Prisma schema 12 张表：Book / Verse / Annotation / Card / Plan / Checkin / User / Session / Feedback / Outline / Topic / TopicVerse（`Note` 表已于 2026-11-09 随笔记功能移除；`Topic`/`TopicVerse` 为主题背经的静态目录表，见下）。
- `Topic`/`TopicVerse`（主题目录）是静态参考数据：`content/topics/*.json` 经 `npm run db:topics`（`lib/import-topic.ts`）整表重建，「按需导入引用书卷 + 校验全部经节引用 + 整表重建主题」在**同一个 Prisma 事务**内完成：引用不存在的经节或篇首标题（`verse = 0`）时抛错并**整笔回滚**（含刚导入的书卷与原有主题目录，保持现有数据不变）；不入用户数据导出。
- `Outline`（纲目）**刻意不与 `Book`/`Verse` 建外键**：纲目覆盖全 66 卷，而 Book/Verse 只按需导入个别书卷，且背纲目不需要经文正文；建外键会让纲目被迫跟随经文导入范围。表内自带 `bookId`/`bookName`，因此不会污染 `getAllBooks()`（否则计划页会列出没有经文的书卷）。纲目属静态参考数据，`db:seed` / `db:outline` 每次按卷**整卷重建**（先 deleteMany 再 createMany），解析规则改进后重跑即可生效。
- Card 的 `introducedAt`（首次离开 `new` 态的时间）用于每日新卡配额；首次评分时由 `services/card.ts#rateCard` 写入。
- 数据源为 `data/bible.db`（恢复本），经 `lib/import-book.ts` 用 `node:sqlite` 直读导入（`prisma/seed.ts` 复用），不经过 JSON 中间产物。`npm run db:seed` 已实测可重复执行：连续运行不重复导入、不产生唯一约束错误、不触碰用户数据。
- 鉴权：scrypt 密码哈希 + session cookie（`logos_session`）；写接口用 `requireUser()` 校验登录态。
- 时间：签到日期按本地日期字符串 `YYYY-MM-DD` 存储；服务端 / 测试 TZ=Asia/Shanghai。
- 数据导出／导入是用户数据迁移通道，不得破坏数据语义。

## 6. 开发与质量门槛

```bash
npm run dev           # http://localhost:3000
ASR_PROVIDER=mock npm run dev  # 本地语音联调（mock 仅开发环境可用）
npm run build         # 生产构建
npm start             # 本地生产运行（服务器走 standalone，见 deploy/README.md）
npm run test          # Vitest 单测 + 集成测试
npm run test:watch / test:coverage / test:db:reset
npm run db:push       # 同步 schema → SQLite
npm run db:seed       # 从 data/bible*.db 可重复增量导入（跳过已导入），并全量重建纲目
npm run db:outline    # 只重建纲目（Outline 表），不动经文与用户数据
npm run db:generate / db:studio
npm run feedback:pull        # 拉取线上反馈收件箱 → tools/feedback/inbox.md
npm run feedback:close <id>  # 标记反馈 #id 为已处理（闭环工作流）
```

- **反馈闭环是开发任务的主要来源**：开工先 `npm run feedback:pull` 检查线上收件箱（真实用户需求/Bug），开发完成部署后 `npm run feedback:close <id>` 标记；反馈状态仅 admin 可改（`PATCH /api/feedback` 返回 403 给普通用户），反馈 UI 不向普通用户展示状态操作按钮。凭据 `LOGO_ADMIN_USER/LOGO_ADMIN_PASSWORD` 在 `.env.local`（不入库）。
  **`tools/feedback/inbox.md` 只是上次拉取的本地快照，随时过期：任何"检查反馈/看有什么任务"的动作都必须先执行 `npm run feedback:pull` 刷新，再以刚生成的 inbox.md 为准；禁止直接读取旧的 inbox.md 作为反馈依据。**
- Node.js ≥ 22；不得假定 Node 20 可运行种子导入（`node:sqlite`）。
- TypeScript 严格模式；改动核心算法（FSRS、LCS 比对、日期）必须新增或更新单元测试。
- 依赖归类：运行时需要的包放在 `dependencies`；CLI、代码生成器等仅供开发使用的工具放在 `devDependencies`；删除依赖前用仓库搜索确认无运行时引用，并同步锁文件。
- `next dev` 与 `next build` 共用 `.next` 目录：不要在同一工作区内无清理地交替运行两者，否则可能触发 `MODULE_NOT_FOUND`/500。切换模式前先停服务并删除 `.next`。
- **Android APK（Capacitor 在线壳）**：出包走 GitHub Actions（`.github/workflows/build-apk.yml`，push 到 master 或手动触发），产物为 Actions artifact；不在本地手工执行 `./gradlew` 出包。壳配置 `capacitor.config.json`（appId `com.duoban.logos`，`server.url` 指向线上域名）；`android/` 为 CI 生成目录，不入库。

## 7. 测试数据库安全

- 测试不得连接或重置 `prisma/dev.db`。
- 集成测试固定使用 `prisma/test.db`：vitest 配置 `DATABASE_URL=file:./test.db` + `tests/fixtures/setup.ts` 进程级校验；测试前运行 `npm run test:db:reset`（脚本含精确路径保护，拒绝 dev.db）。
- 不得为了导入经文或跑测试删除 `prisma/dev.db`。

## 8. Git、部署与生产安全

- 未经用户明确要求，不得 commit、push、rebase、改写历史或创建标签。
- 不得使用 `git reset --hard`、`git clean -fd` 等破坏性命令；不得覆盖或删除用户已有的未提交修改。
- 开工前必须查看 `git status --short`，区分当前任务和既有改动。
- 不得提交 `prisma/dev.db`、`prisma/test.db*`、`coverage/`、`data/*.db`、`.env*` 或任何凭据。
- 生产访问凭据不得写入仓库；只能使用经确认的运维工具。
- 生产运维的唯一权威来源为仓库外的 `D:/AIWorkSpace/project/server-ops/server-ops.py`（其 `config.json` 含凭据，不入库）；仓库内 `.codebuddy` 中的旧运维配置不得用于生产。
- **Web 生产构建/部署由 GitHub Actions 完成**（`.github/workflows/deploy.yml`，push `master` 触发）：CI **先跑 `npm run lint` + 全量 `npm run test` 门禁**，通过后再构建 `.next/standalone` → 用全新临时库导出预期 DDL `deploy/schema-expected.sql` 随产物打包 → 上传服务器 → `releases/<sha>`；远端 `deploy/remote-deploy.sh` **在切换 `current` 软链之前**先用 `deploy/check-schema.py` 只读比对生产库表与必要字段，不匹配则中止部署（旧版本继续运行），匹配后才切软链 + PM2 reload。**schema 变更仍必须先于代码部署单独完成**（先备份生产库，再在服务器执行 `prisma db push` 与所需静态数据导入）。**禁止在服务器上跑 `npm ci` / `npm run build`**（1.6G 内存会 OOM）；`aliyun-logos` 已于 2026-10-20 在 server-ops config 设 `deploy_disabled: true`，不得再用 `server-ops.py deploy`（新服务器接入时同样要设）。一次性设置、回滚与 schema 变更见 `deploy/README.md`。
- 生产数据库 `prisma/dev.db` 与运行时 `.env` 位于发布目录之外（`/root/logos/prisma/dev.db`、`/root/logos/shared/.env`），部署脚本不得触碰；`DATABASE_URL` 必须使用绝对路径。
- 在线 ASR 凭据只放 `/root/logos/shared/.env`：首选 `ASR_PROVIDER=step` + `STEP_API_KEY`（StepAudio 3 ASR）。Step Plan 用 `STEP_API_BASE=https://api.stepfun.com/step_plan`，未显式设置 `STEP_ASR_MODEL` 时默认 `stepaudio-2.5-asr`；普通域名默认 `stepaudio-3-asr-max`。可用 `STEP_ASR_PATH` / `STEP_ASR_TIMEOUT_MS` 调整。备选 `ASR_PROVIDER=tencent` + `TENCENT_SECRET_ID` / `TENCENT_SECRET_KEY`。密钥不得写入仓库或客户端；未配置时学习页隐藏语音入口。
- 未经用户明确确认，不得部署、SSH、PM2、推送或操作生产环境。
- 数据迁移、生产数据库修改必须单独确认并先备份。
- APK 壳发布包（签名 keystore）属生产凭据：不得入库，不得写入 workflow 明文；需要签名发布时单独规划。

## 9. 文档同步协议（强制）

### 每个任务开始前

1. 阅读根目录 `AGENTS.md`。
2. 阅读 `PROJECT_BRIEF.md` 及相关目录下的局部说明。
3. 检查 `git status --short` 和真实代码，不得仅凭文档推断当前状态。
4. 任务清单最后一项必须是：`检查并同步 AGENTS.md / PROJECT_BRIEF.md`。

### 必须更新 AGENTS.md 的情况

出现以下任一变化时，必须在同一任务和同一变更集中更新：

- 产品主流程、核心交互或不可破坏的产品约束发生变化
- 新增、删除或改变主要页面、路由、导航入口
- 项目架构、分层方式、目录职责发生变化
- 技术栈、运行环境、依赖管理或主要命令发生变化
- Prisma schema、核心数据语义、鉴权、会话、时区策略发生变化
- 测试体系、质量门槛或测试数据库策略发生变化
- 构建、部署、服务器运维或安全约束发生变化
- 已知问题改变了长期产品约束、数据安全规则或架构边界

普通缺陷状态、测试数量、阶段进度、书卷库存和短期待办只更新 `PROJECT_BRIEF.md`；若同时影响 Agent 的长期工作方式或项目约束，才更新 `AGENTS.md`。

### 通常不需要更新 AGENTS.md 的情况

- 不改变外部行为的局部重构
- 单纯样式、间距、文案调整
- 普通缺陷修复，且不改变架构或数据契约
- 增加测试用例，但测试策略本身没有变化
- 临时调试代码和一次性调查结果

### 任务完成前

1. 查看完整 diff，判断是否触发上述更新条件。
2. 更新时应修改"当前状态"，同时删除过时描述；不要只追加历史记录。
3. 若文档与代码冲突，按第 1 节权威顺序处理，不得静默忽略。
4. 未经用户明确要求，不得自行创建 Git commit。
5. 最终回复必须包含以下二者之一：
   - `AGENTS.md：已更新——<更新内容>`
   - `AGENTS.md：无需更新——<具体原因>`

未完成文档影响检查，不得声明任务完成。

## 10. 相关文档入口

- `PROJECT_BRIEF.md` — 当前目录结构、书卷库存、功能进度、已知问题、下一步
- `docs/OPERATIONS.md` — 部署、PM2、Caddy、服务器差异（无凭据）
- `deploy/README.md` — GitHub Actions 构建部署、一次性设置、回滚、schema 变更
- `.codebuddy/skills/server-ops/SKILL.md` — 本地运维 skill 入口
- 旧项目 `D:\AIWorkSpace\project\bible-memorize` 仅作为算法和行为参考；经文导入使用 `lib/import-book.ts`，不再使用 `scripts/extract-verses.ts`
