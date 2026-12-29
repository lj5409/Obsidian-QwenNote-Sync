import type { MessageKey } from "./en";

export const ZH_MESSAGES: Record<MessageKey, string> = {
  // Ribbon & commands
  "ribbon.syncTooltip": "同步通义听悟听记",
  "command.syncIncremental": "执行增量同步",
  "command.syncFullReconcile": "执行全量对账",
  "command.syncCancel": "取消当前同步",

  // Status bar (desktop only)
  "status.signInRequired": "QwenNote：需要登录",
  "status.offlineSkipped": "QwenNote：离线，已跳过",
  "status.syncing": "QwenNote：同步中...",
  "status.ready": "QwenNote：就绪",
  "status.waitingAuth": "QwenNote：等待授权...",
  "status.progress": "QwenNote：+{created} / 跳过 {skipped}",
  "status.ledgerCorrupted": "QwenNote：账本已损坏",
  "status.syncError": "QwenNote：同步出错",

  // Notices
  "notice.initialSyncRequiredRibbon":
    "请先在 QwenNote Sync 设置中确认目标文件夹并执行首次同步。",
  "notice.initialSyncRequired": "请先在 QwenNote Sync 设置中执行首次同步。",
  "notice.cancelRequested": "已请求取消通义听悟同步。",
  "notice.cancelRequestedShort": "已请求取消同步...",
  "notice.noSyncRunning": "当前没有正在进行的通义听悟同步。",
  "notice.accountConnected": "已连接通义听悟账号。",
  "notice.signInFailed": "通义听悟登录失败：{message}",
  "notice.credentialsCleared": "已清除本机通义听悟登录凭证。",
  "notice.syncFinished":
    "通义听悟同步完成：新增 {created} 篇，跳过 {skipped} 篇（摘要未就绪），忽略 {ignored} 篇已同步，失败 {failed} 篇。",
  "notice.syncTruncated":
    "{status} 已达分页上限，请执行全量对账以同步更早的听记。",
  "notice.syncCancelled": "已取消通义听悟同步：本次新增 {created} 篇笔记。",
  "notice.syncAlreadyRunning": "通义听悟同步正在进行中。",
  "notice.ledgerCorrupted":
    "synced-uuids.json 已损坏并已备份至 {backupPath}。为避免恢复已删除笔记，同步已中止。",
  "notice.credentialsMissingOrExpired":
    "通义听悟登录凭证缺失或已过期，请在设置中重新连接账号。",
  "notice.syncFailed": "通义听悟同步失败：{message}",
  "notice.historyReset": "已重置同步记录与水位线，现在可以重新执行首次同步。",
  "notice.diagnosticsCopied": "已复制脱敏诊断信息到剪贴板。",
  "notice.diagnosticsConsoleFallback":
    "剪贴板不可用，脱敏诊断信息已输出至开发者控制台。",

  // Settings tab
  "settings.scopeSecurity.name": "同步范围与安全说明",
  "settings.scopeSecurity.scopeDesc":
    "同步范围：仅单向只读同步个人通义听悟听记的 AI 摘要（不包含企业/团队听记、原文逐段转写、远端标签和语音备忘）。",
  "settings.scopeSecurity.securityDesc":
    "安全说明：OAuth 凭证保存在 Vault 之外的 Obsidian 原生加密存储（app.secretStorage）中，绝不写入 data.json。",
  "settings.account.name": "通义听悟账号",
  "settings.account.mobileHint":
    "移动端需通过一次复制粘贴完成登录：在浏览器同意授权后，复制地址栏显示的 127.0.0.1 网址并粘贴回 Obsidian。",
  "settings.account.disconnect": "断开连接",
  "settings.account.connect": "连接账号",
  "settings.account.authorizing": "授权中...",
  "settings.authState.authenticated": "当前设备已连接",
  "settings.authState.authenticating": "等待浏览器授权...",
  "settings.authState.refreshing": "正在刷新访问令牌...",
  "settings.authState.reauthRequired": "登录状态已过期，请重新登录",
  "settings.authState.unauthenticated": "当前设备未连接",
  "settings.targetFolder.name": "目标文件夹",
  "settings.targetFolder.desc":
    "Vault 内的相对路径（例如 QwenNote 或 Meetings/QwenNote）。留空则直接同步到 Vault 根目录。",
  "settings.staticTags.name": "静态标签",
  "settings.staticTags.desc":
    "写入每篇笔记 Frontmatter 的静态标签，多个标签用英文逗号分隔（留空则不添加 tags 字段）。",
  "settings.autoSync.name": "启动时自动增量同步",
  "settings.autoSync.desc":
    "首次同步完成后，每次打开 Obsidian 将在启动 8 秒后自动执行近 30 天滚动增量同步。",
  "settings.group.syncControls": "同步控制",
  "settings.startDate.name": "首次同步起始日期",
  "settings.startDate.desc":
    "可选本地起始日期（格式为 YYYY-MM-DD）。留空则同步全部符合条件的个人听记。",
  "settings.initialBackfill.name": "首次历史同步",
  "settings.initialBackfill.descDone":
    "首次同步已完成。如需补齐更早生成的摘要，请使用下方的全量对账。",
  "settings.initialBackfill.descPending":
    "开始首次同步前，请先连接账号并确认目标文件夹。",
  "settings.initialBackfill.startBtn": "开始首次同步",
  "settings.initialBackfill.cancelBtn": "取消同步",
  "settings.manualSync.name": "手动同步",
  "settings.manualSync.desc":
    "执行近 30 天增量同步，或执行全量对账以补拉后续才生成摘要的历史听记。",
  "settings.manualSync.syncNowBtn": "立即同步",
  "settings.manualSync.fullReconcileBtn": "全量对账",
  "settings.resetHistory.name": "重置同步记录",
  "settings.resetHistory.desc":
    "清空 synced-uuids.json 与本机同步水位线，不会删除 Vault 中任何已有的 Markdown 文件。",
  "settings.resetHistory.btn": "重置同步记录",
  "settings.group.diagnostics": "诊断信息",
  "settings.copyDiagnostics.name": "复制诊断信息",
  "settings.copyDiagnostics.desc":
    "复制脱敏后的 JSON 诊断摘要（不含令牌、请求头、分享链接或笔记正文）。",
  "settings.copyDiagnostics.btn": "复制诊断信息",
  "settings.recentRuns.name": "最近同步记录",
  "settings.recentRuns.empty": "暂无同步记录。",

  // Run summary formatting
  "runs.flag.cancelled": "已取消",
  "runs.flag.truncated": "已达分页上限",
  "runs.flag.error": "错误：{message}",
  "runs.line":
    "{startedAt}（{mode}）— 新增 {created} / 跳过（摘要未就绪）{skipped} / 忽略 {ignored} / 失败 {failed}{suffix}",

  // Reset confirmation modal
  "resetModal.title": "重置同步记录",
  "resetModal.body1":
    "此操作会清空 synced-uuids.json、重置本机增量同步水位线，并将首次同步状态标记为未完成。",
  "resetModal.body2":
    "Vault 中已有的 Markdown 文件不会被删除或覆盖。你此前从目标文件夹中删除的听记将在下次同步时重新拉取。",
  "resetModal.cancel": "取消",
  "resetModal.confirm": "重置",

  // Mobile sign-in modal
  "mobileLogin.title": "连接通义听悟账号",
  "mobileLogin.step1":
    "点击“打开登录页”，在系统浏览器中登录通义听悟并同意只读授权。",
  "mobileLogin.step2":
    "授权后浏览器会跳转到 127.0.0.1 并显示“无法访问此网站”等错误页面，这是正常现象。",
  "mobileLogin.step3":
    "从浏览器地址栏复制完整网址（以 http://127.0.0.1 开头，包含 code= 和 state=），切回 Obsidian 粘贴到下方输入框，然后点击“连接”。",
  "mobileLogin.signInPage.name": "登录页面",
  "mobileLogin.signInPage.openBtn": "打开登录页",
  "mobileLogin.signInPage.copyBtn": "复制链接",
  "mobileLogin.address.name": "浏览器回调地址",
  "mobileLogin.address.desc":
    "在此粘贴完整的 http://127.0.0.1 地址，该地址仅使用一次且不会被保存。",
  "mobileLogin.address.pasteBtn": "粘贴",
  "mobileLogin.cancel": "取消",
  "mobileLogin.connect": "连接",
  "mobileLogin.connecting": "连接中...",
  "mobileLogin.linkCopied": "已复制登录链接。",
  "mobileLogin.errOpenBrowser":
    "无法自动打开浏览器，请点击“复制链接”后手动在浏览器中打开。",
  "mobileLogin.errClipboardCopy": "剪贴板不可用，请改用“打开登录页”。",
  "mobileLogin.errClipboardPaste": "无法读取剪贴板，请长按输入框手动粘贴。",

  // Auth & storage user-visible messages
  "auth.desktopRequired": "自动浏览器回环登录仅支持 Obsidian 桌面端。",
  "auth.openBrowserFailed": "无法打开系统浏览器。",
  "auth.pasteFirst": "请先粘贴浏览器中的完整回调地址。",
  "auth.invalidAddress":
    "这不像登录回调地址，请复制以 http://127.0.0.1 开头的完整网址。",
  "auth.wrongCallback":
    "该地址不是通义听悟登录回调，请复制以 http://127.0.0.1 开头的网址。",
  "auth.stateMismatch":
    "OAuth state 校验失败，请确认粘贴的是本次最新登录尝试的回调地址。",
  "auth.denied": "OAuth 授权已被拒绝：{error}",
  "auth.missingCode": "OAuth 回调缺少授权码（code）。",
  "auth.sessionClosed": "本次登录尝试已结束，请重新发起登录。",
  "auth.inProgress": "正在完成登录，请稍候。",
  "auth.manualTimeout": "本次登录尝试已超过 10 分钟并过期，请重新发起登录。",
  "auth.desktopTimeout": "OAuth 登录已超过 3 分钟并超时。",
  "auth.cancelled": "已取消 OAuth 登录。",
  "auth.aborted": "OAuth 登录已中止。",
  "auth.tokenExchangeFailed": "OAuth 令牌换取失败（HTTP {status}）。",
  "auth.notConnected": "当前设备尚未连接通义听悟账号。",
  "auth.noRefreshToken": "缺少刷新令牌，请重新登录。",
  "auth.missingClient": "缺少 OAuth 客户端注册信息，请重新登录。",
  "auth.sessionExpired": "OAuth 登录会话已过期（{detail}），请重新登录。",
  "auth.refreshFailed": "OAuth 令牌刷新失败（HTTP {status}）。",
  "auth.discoveryPrFailed": "受保护资源元数据发现失败（HTTP {status}）。",
  "auth.discoveryAsFailed": "授权服务器元数据发现失败（HTTP {status}）。",
  "auth.registrationFailed": "动态客户端注册失败（HTTP {status}）。",
  "storage.secretStorageUnavailable":
    "Obsidian 加密存储（app.secretStorage）不可用，请将桌面端或移动端 Obsidian 升级至 1.11.4 及以上版本。",
};
