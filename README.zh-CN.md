# Obsidian QwenNote Sync

[English](README.md) | 简体中文

面向桌面端 Obsidian 的**单向只读同步插件**，用于将个人通义听悟（QwenNote Minutes）听记的 AI 摘要自动同步到指定 Vault 目录。

## 核心特性

- **直连 OAuth 2.1（无需外部常驻服务）**：插件直接连接远程 Streamable-HTTP MCP 端点 `https://minutes.qwennote.cn/mcp`，采用 PKCE S256、动态客户端注册与 `refresh_token` 自动续期，仅申请最小只读范围 `qwennote:read`。
- **适配云同步的凭证安全隔离**：全部 OAuth 凭证通过 Obsidian 原生加密存储 `app.secretStorage`（Windows DPAPI / 系统密钥链，按 Vault ID 命名空间隔离）保存在 Vault 之外，绝不写入 `data.json` 或 `synced-uuids.json`，可安全用于坚果云、OneDrive、iCloud、Dropbox 或 Git 同步的 Vault。
- **零运行时第三方依赖**：基于 Obsidian `requestUrl` 封装专用 Streamable-HTTP MCP 客户端，自动遵循 Windows 系统代理，生产打包体积小（约 47 KB）。
- **可控的首次全量补齐与启动增量同步**：首次历史补齐由用户在设置页手动点击触发（支持起始日期过滤与中途取消）；完成后每次打开 Obsidian 将在索引就绪后自动执行 30 天滚动回看窗口增量同步。
- **跳过空摘要且永不覆盖**：AI 摘要尚未生成（为空或 `null`）的听记会跳过且不记入账本，待摘要生成后由后续同步自动补拉；已落地文件永不覆盖，本地手动删除的听记受 `synced-uuids.json` 抑制不再重复拉取。
- **规范 Frontmatter 与安全文件名**：统一输出标准本地日期时间（`YYYY-MM-DD HH:mm:ss`）、AI 关键词、时长、分享链接与静态来源标签，使用 Obsidian `stringifyYaml()` 序列化，并内置 Windows/Obsidian 文件名清洗、路径长度保护与重名消歧。

## 前置要求

- **Obsidian 桌面端 `>= 1.11.4`**（已在 Windows Obsidian `1.15.1` 实机验证）。
- 仅支持桌面端（`isDesktopOnly: true`，不支持移动端）。
- 仅同步个人自建的非企业/组织听记 AI 摘要（不同步原文逐段转写、待办事项、通义听悟远端标签或语音备忘 `audio_memos`）。

## 安装方式

### 从源码构建安装

```bash
git clone https://github.com/lj5409/Obsidian-QwenNote-Sync.git
cd Obsidian-QwenNote-Sync
npm install
npm run build
```

将根目录生成的 3 个文件复制到你的 Vault 插件目录：

```text
<你的Vault目录>/.obsidian/plugins/obsidian-qwennote-sync/
├── manifest.json
├── main.js
└── styles.css
```

打开 Obsidian **设置 -> 第三方插件**，刷新列表并启用 **QwenNote Sync**。

## 使用步骤

1. 打开 **设置 -> QwenNote Sync**。
2. 设置 **目标同步目录**（默认 `QwenNote`）与 **静态来源标签**（默认 `qwennote`）。
3. 点击 **连接 QwenNote 账号**，在系统浏览器完成只读授权后关闭标签页返回 Obsidian。
4. 按需填写 **首次同步起始日期**（`YYYY-MM-DD`），然后手动点击 **开始首次同步**。
5. 首次同步完成后，后续打开 Obsidian 将在索引就绪并延迟 8 秒后自动执行增量同步；也可随时通过命令面板或侧栏图标触发 **立即增量同步**、**全量对账补漏** 或 **取消当前同步**。

### 多设备云同步说明

由于 OAuth 登录凭证仅保存在当前电脑的 `app.secretStorage` 中且不随 Vault 同步，在其他同步了该 Vault 的电脑上首次打开 Obsidian 时，插件会静默跳过启动同步并在状态栏提示“需在本机登录”，在该设备授权一次即可正常增量同步。

## 落地文件格式

默认文件名格式为 `YYYY-MM-DD <清洗后标题>.md`（重名自动追加 `- <短UUID>`），YAML Frontmatter 示例：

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
- **保持删除不再同步**：在目标目录删除听记后，`.obsidian/plugins/obsidian-qwennote-sync/synced-uuids.json` 会阻止后续同步重新下载。
- **误删恢复**：优先从 Obsidian `.trash`、系统回收站或云盘历史版本恢复；也可在设置页点击 **重置同步记录**（清空账本与本机水位线，不删除任何已有 Markdown 文件）后重新同步。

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
