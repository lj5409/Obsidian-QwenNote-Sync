<p align="center">
  <img src="./assets/icon.png" alt="QwenNote Sync" width="128" height="128" />
</p>

# QwenNote Sync

简体中文 | [English](README.en.md)

面向桌面端与移动端（Android / iOS）Obsidian 的**单向只读同步插件**，用于将个人通义听悟（QwenNote Minutes）听记的 AI 摘要同步到指定 Vault 目录中的 Markdown 笔记。

## 核心特性

- **直连 OAuth 2.1（无需外部常驻服务或中转服务器）**：插件直接连接远程 Streamable-HTTP MCP 端点 `https://minutes.qwennote.cn/mcp`，采用 PKCE S256、动态客户端注册与 `refresh_token` 自动续期，仅申请最小只读范围 `qwennote:read`。
- **适配云同步的凭证安全隔离**：全部 OAuth 凭证通过 Obsidian 原生加密存储 `app.secretStorage`（桌面端为 Windows DPAPI / 系统密钥链，移动端为 Android Keystore / iOS Keychain，按 Vault ID 命名空间隔离）保存在 Vault 之外，绝不写入 `data.json` 或 `synced-uuids.json`，可安全用于坚果云、OneDrive、iCloud、Dropbox 或 Git 同步的 Vault。
- **零运行时第三方依赖**：基于 Obsidian `requestUrl` 封装专用 Streamable-HTTP MCP 客户端，自动遵循系统代理，生产打包体积轻量。
- **自动适配中英文界面**：根据 Obsidian / 系统语言自动切换简体中文与英文界面（覆盖设置页、移动端登录弹窗、命令面板、状态栏与提示通知）。
- **可控的首次全量补齐与启动增量同步**：首次历史补齐由用户在设置页手动点击触发（支持起始日期过滤与中途取消）；完成后每次打开 Obsidian 将在索引就绪后自动执行 30 天滚动回看窗口增量同步。
- **跳过空摘要且永不覆盖**：AI 摘要尚未生成（为空或 `null`）的听记会跳过且不记入账本，待摘要生成后由后续同步自动补拉；已落地文件永不覆盖，本地手动删除的听记受 `synced-uuids.json` 抑制不再重复拉取。
- **规范 Frontmatter 与安全文件名**：统一输出标准本地日期时间（`YYYY-MM-DD HH:mm:ss`）、AI 关键词、时长、分享链接与静态来源标签，使用 Obsidian `stringifyYaml()` 序列化，并内置跨平台文件名清洗、路径长度保护与重名消歧。

## 平台支持与前置要求

- **Obsidian 桌面端与移动端 `>= 1.13.0`**（`v1.1.0+`，`isDesktopOnly: false`，支持 Windows、macOS、Linux、Android（已通过实机验证）与 iOS）。
- **中英文界面自适应**：优先读取 Obsidian 语言设置（`getLanguage()`），并自动回退至系统语言；`zh*` 语言环境显示简体中文，其余默认显示英文。
- **桌面端与移动端登录差异**：桌面端通过临时本机回环回调（`127.0.0.1`）自动完成 OAuth 2.1 授权；Android 等移动端因沙盒限制无法启动本地监听服务，采用一次复制粘贴回环地址的方式完成授权，无需任何第三方中转服务器，且各设备拥有独立令牌。
- **仅同步个人听记**：仅同步个人自建的非企业/组织听记 AI 摘要，不同步原文逐段转写、待办事项、远端标签或语音备忘 `audio_memos`。

## 隐私、网络与账号披露

根据 Obsidian 开发者政策说明如下：

- **账号要求**：需要个人通义听悟（QwenNote Minutes）账号，并通过只读权限（`qwennote:read`）完成 OAuth 2.1 授权。
- **网络访问**：本插件仅与通义听悟官方端点 `https://minutes.qwennote.cn` 通信：
  - `https://minutes.qwennote.cn/.well-known/oauth-protected-resource/mcp` 与 `https://minutes.qwennote.cn/.well-known/oauth-authorization-server`（OAuth 2.1 元数据发现）。
  - 严格锁定在 `https://minutes.qwennote.cn` 域名的注册、授权与令牌刷新端点。
  - `https://minutes.qwennote.cn/mcp`（只读 MCP 调用：`list_my_minutes`、`batch_get_minutes_details`、`get_minutes_ai_summary`、`get_minutes_keywords`）。
  - 桌面端仅在用户点击登录期间临时绑定本机 `http://127.0.0.1:<随机端口>/callback` 接收浏览器授权回调，回调完成、3 分钟超时或卸载插件时立即关闭；移动端不启动本地监听端口，而是注册一个未监听的 `http://127.0.0.1:<随机端口>/callback` 地址，由用户复制浏览器地址栏并粘贴回插件完成 PKCE 校验与换取令牌。
  - 不访问任何其他第三方服务器或中转服务。
- **文件访问**：
  - 同步生成的 Markdown 笔记仅写入用户配置的 Vault 目标目录（通过 Obsidian Vault API），绝不覆盖或删除已有笔记。
  - 插件配置（`data.json`）与已同步账本（`synced-uuids.json`）存储在 `.obsidian/plugins/qwennote-sync/`。
  - OAuth 凭证通过 Obsidian 原生 `app.secretStorage` 加密存储于 Vault 之外，不读写 Vault 外的其他本地文件。
- **隐私与遥测**：无任何客户端遥测、统计追踪或广告；同步严格单向只读，绝不上传本地笔记内容。

## 安装方式

### 通过 Obsidian 社区插件市场安装

1. 打开 **设置 -> 第三方插件**，关闭安全模式（如已开启）。
2. 点击 **浏览**，搜索 **QwenNote Sync** 并安装启用。

### 手动安装（GitHub Release）

1. 前往 [GitHub Releases](https://github.com/lj5409/Obsidian-QwenNote-Sync/releases/latest) 下载 `main.js`、`manifest.json` 和 `styles.css`。
2. 复制到你的 Vault 插件目录：

```text
<你的Vault目录>/.obsidian/plugins/qwennote-sync/
├── manifest.json
├── main.js
└── styles.css
```

3. 打开 Obsidian **设置 -> 第三方插件**，刷新列表并启用 **QwenNote Sync**。

### 从源码构建安装

```bash
git clone https://github.com/lj5409/Obsidian-QwenNote-Sync.git
cd Obsidian-QwenNote-Sync
npm install
npm run build
```

将根目录生成的 `manifest.json`、`main.js`、`styles.css` 复制到 `<你的Vault目录>/.obsidian/plugins/qwennote-sync/`。

## 使用步骤

1. 打开 **设置 -> QwenNote Sync**（英文界面下为 **Settings -> QwenNote Sync**；界面文案自动跟随 Obsidian 语言显示简体中文或英文）。
2. 设置 **目标文件夹 / Target folder**（默认 `QwenNote`）与 **静态标签 / Static tags**（默认 `qwennote`）。
3. 点击 **连接账号 / Connect account** 完成只读授权：
   - **桌面端**：在自动打开的系统浏览器中登录通义听悟并同意只读授权，提示完成后关闭标签页返回 Obsidian 即可。
   - **Android 移动端（已实机验证）**：
     1. 弹窗打开后点击 **打开登录页 / Open sign-in page**（若未自动拉起浏览器，可点击 **复制链接 / Copy link** 手动在浏览器打开），在系统浏览器完成通义听悟登录并同意只读授权。
     2. 授权后浏览器会跳转到 `http://127.0.0.1:<端口>/callback?code=...&state=...` 并提示"无法访问此网站 / 连接被拒绝"，这是正常且预期的行为。
     3. 复制浏览器地址栏中的完整网址（以 `http://127.0.0.1` 开头，包含 `code=` 与 `state=`），切回 Obsidian，点击 **粘贴 / Paste**（或长按输入框粘贴），再点击 **连接 / Connect** 完成连接。
4. 按需填写 **首次同步起始日期 / Initial sync start date**（`YYYY-MM-DD`），然后手动点击 **开始首次同步 / Start initial sync** 开始首次同步。
5. 首次同步完成后，后续打开 Obsidian 将在索引就绪并延迟 8 秒后自动执行增量同步；也可随时通过侧栏/移动端功能菜单图标、设置页或命令面板触发：
   - `QwenNote Sync: 执行增量同步` / `Run incremental sync`
   - `QwenNote Sync: 执行全量对账` / `Run full reconcile`
   - `QwenNote Sync: 取消当前同步` / `Cancel current sync`

### 移动端（Android）使用注意事项

- **无底部状态栏**：Obsidian 移动端不提供底部状态栏，同步结果会通过顶部提示（Notice）与设置页 **Recent sync runs** 展示。
- **单次登录有效期**：移动端授权弹窗的临时会话有效期为 10 分钟；若切换浏览器期间因手机内存紧张导致 Obsidian 被系统回收，重新打开设置页点击 **Connect account** 即可。
- **剪贴板权限**：若点击 **Paste** 时 WebView 拒绝读取剪贴板，直接长按输入框粘贴完整回调地址即可。

### 设置页预览

![QwenNote Sync 设置页面](./assets/settings-screenshot.png)

### 多设备云同步说明

由于 OAuth 登录凭证仅保存在当前设备的 `app.secretStorage` 中且不随 Vault 同步，在其他同步了该 Vault 的电脑或手机（如 Android）上首次打开 Obsidian 时，插件会静默跳过启动同步（桌面端会在状态栏提示 `QwenNote: sign in required`），在该设备授权一次即可正常增量同步，且多台设备之间的令牌相互独立。

## 落地文件格式

默认文件名格式为 `YYYY-MM-DD <清洗后标题>.md`（重名自动追加 ` - <短UUID>`），YAML Frontmatter 示例：

```markdown
---
qwennote_uuid: "example-note-uuid-001"
title: 产品周会
created: 2026-12-12 20:12:50
duration_seconds: 1377
keywords:
  - 架构设计
  - 路线图
source: qwennote
synced_at: 2026-12-13 22:05:10
tags:
  - qwennote
share_url: https://...
---

# AI 摘要
...
```

## 本地编辑、删除与恢复

- **保护本地修改**：已落盘的 Markdown 文件绝不会被覆盖，本地修改不会回传云端。
- **保持删除不再同步**：在目标目录删除听记后，`.obsidian/plugins/qwennote-sync/synced-uuids.json` 会阻止后续同步重新下载。
- **误删恢复**：优先从 Obsidian `.trash`、系统回收站或云盘历史版本恢复；也可在设置页点击 **Reset sync history**（清空账本与本机水位线，不删除任何已有 Markdown 文件）后重新同步。

## 本地开发与验证

```bash
npm install
npm run typecheck       # TypeScript 严格类型检查
npm run lint            # ESLint v9 类型感知静态检查
npm run test:coverage   # Vitest 单元测试（核心非 UI 模块语句与分支覆盖率 ≥ 85%）
npm run build           # esbuild 生产打包生成 main.js
```

## 安全与隐私

请参阅 [SECURITY.md](SECURITY.md) 了解凭证隔离架构、OAuth 安全校验与漏洞反馈方式。

## 参与贡献

请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) 了解开发环境配置与提交流程。

## 开源协议

[MIT](LICENSE) © 2026 lj5409
