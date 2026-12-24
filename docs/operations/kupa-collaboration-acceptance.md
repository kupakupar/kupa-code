# Kupa Code 多成员会话和文件审查验收

本页定义复测方法。每次验收记录 Windows 版本、安装包 SHA-256、各分支提交、客户端语言和缩放、提供方版本、实际模型与结果。每项分别记录通过、失败、受阻或未测。只保留合成数据和脱敏日志，禁止记录凭据、完整签名地址或真实私聊。自动测试、回放和安装包实测分开记。

## 设计来源和边界

| 一手资料                                                                                                         | 项目许可                                                                                | 采用的思路与放弃的做法                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Matrix 事务标识](https://spec.matrix.org/latest/client-server-api/#transaction-identifiers)                     | [规范 Apache-2.0](https://github.com/matrix-org/matrix-spec/blob/main/LICENSE)          | 重试识别同一次操作。Kupa 以项目、群、发送线程、收件线程和请求键确定一份投递，避免同群多收件人争用回执。原生进程重启时保留身份，不沿用设备访问令牌作为边界。 |
| [Zed 外部 Agent](https://zed.dev/docs/ai/external-agents)                                                        | [编辑器 GPL，服务端 AGPL，GPUI Apache-2.0](https://zed.dev/blog/zed-is-now-open-source) | 会话调度和原生进程分工。保留各自审批、模型选项和恢复能力，拒绝用统一参数覆盖三家默认值。未引入其运行时或 UI 代码。                                          |
| [Zulip 引用](https://zulip.com/help/quote-or-forward-a-message)                                                  | [服务端与 Web 源码 Apache-2.0](https://github.com/zulip/zulip/blob/main/LICENSE)        | 引用可回到原消息。引用中的提及不重复唤醒成员，跨群、撤回或无权查看时不显示原文。避免无限嵌套复制。                                                          |
| [VS Code 的 Markdown 安全预览](https://code.visualstudio.com/docs/languages/markdown#_markdown-preview-security) | [Code - OSS 源码 MIT](https://github.com/microsoft/vscode/blob/main/LICENSE.txt)        | 默认禁脚本，预览和源码并列。未知 HTML 不允许任意外部 HTTPS 资源，也不采用全局关闭保护的开关。                                                               |

只借鉴思路。现有服务、客户端和兼容协议仍含 T3 Code 衍生实现，保留仓库许可证、版权和第三方归属。群投递策略由 Kupa 模块管理，现阶段复用已有事件存储和原生适配器。协议标识、历史记录和本机配置不能通过品牌改名迁移。

## 两条发送路径

- [ ] 在空白测试工作区建三个不同提供方的成员，按原生默认配置启动。检查成员列表、当前身份、同名其他群、退出和归档。一个群不能读取另一个群的内容。覆盖只读、计划和审批模式，禁止借接收方提权。工作尚未入库时下调发送者权限，应拒绝投递且无成功回执。
- [ ] **用户群发**。给三个成员发同一段中文及附件，中断一个成员的连接，核对每个成员线程和合并后的时间线。只补发未确认者，重试沿用原收件人映射、命令 ID 和消息 ID。服务端已接收但响应丢失也只执行一次。关闭客户端后重开，检查失败项能再次定位和重试。
- [ ] **成员互发**。先列出本群成员，同一请求键发给两人。一人权限不兼容时，另一人应独立排队。恢复兼容后只补发失败项。并发重试和更换原生会话后重试应返回原运行 ID，换正文复用同一键应报告冲突。每人每轮最多一次主动互审，禁止回复引发无限互发。
- [ ] **撤回和引用**。排队、已开始、已完成三种状态逐人核对。排队撤回后重启和重发均不执行，运行中只能报告实际中断结果，已经送达的上下文与外部副作用不能承诺抹除。引用支持跳转，原文被撤回或无权限时用占位。超限编辑应整体拒绝，原队列项保持不变。
- [ ] **暂停和长任务**。在独立工作树中运行可观察进度的长任务，期间排队两条消息，暂停、恢复、等待审批、取消各测一次。分别在运行中、暂停中和撤回后重启服务。核对运行顺序、会话标识、审批与重复副作用。分开记录进程丢失后的继续执行和原生会话恢复。两个并行工作树中取消一个，另一个及用户原有分支必须保持不变。
- [ ] **会话呈现**。在群聊、单聊、历史和搜索中定位同一条消息。折叠长对话、展开、跳转和返回均保留阅读位置。折叠不触发模型调用。只有提供方报告真实压缩时才展示原生上下文压缩结果。

## 文件和网页

- [ ] 使用群内非当前成员生成的 QA 页面和附件。由时间线、文件列表、代码链接和差异视图进入，核对来源工作区。并列检查静态预览、只读源码、下载原件和显式外部打开。禁止自动外部启动，外部打开前说明可能执行脚本。
- [ ] 新建含中文标题、相对 CSS、子目录图片、内联与外部脚本、事件属性、表单和远端图片的本地样本。用受控测试地址记录请求。检查可见正文和样式、禁止脚本和外发、无表单提交、禁止弹窗。检查 [CSP 沙箱](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)、无引用来源、相同修改时间的刷新和超大文件响应。动态网页缺少静态内容时必须解释原因并提供源码。
- [ ] 用同一工作区预览授权尝试父目录、隐藏文件、链接越界、脚本、过期和篡改地址，应拒绝。下载 HTML 必须为附件。MCP 应用单独校验其签名文档与框架导航，普通 HTML 和全屏查询参数不可获得该能力。
- [ ] 逐类记录实际预览、只读文本、仅原件或明确失败。覆盖 HTML、Markdown、Mermaid、代码和差异、JSON、CSV/TSV、PDF、图片、音视频、字体、DOCX/XLSX/PPTX、ODT/ODS/ODP、RTF、EPUB、Notebook、归档与 SQLite。识别扩展名不代表所有内容可解码。普通文本按 1 MiB 上限核验截断提示，损坏、加密、超大或未知二进制应说明原因并提供安全退路。
- [ ] 在窄窗和宽窗、浅深主题、100% 和 150% 缩放下检查中英文混排、字号、行高、等宽代码、超宽表格、长链接、代码复制与差异行号。仅内容区域横向滚动。走通导航、成员、审批、设置、快捷键、焦点返回和关闭入口，空态、加载、失败与重试都要可操作。

## 复测命令

在隔离的仓库根目录执行，测试使用临时数据库和适配器夹具。安装包仍需在隔离的 Windows 环境以真实提供方完成以上人工路径。

```powershell
vp test run apps/server/src/mcp/linkOrigin.test.ts apps/server/stories/QueueAndHolds.story.ts apps/server/stories/RestartAndRecovery.story.ts apps/server/replays/Recovery.replay.test.ts
vp test run apps/server/src/http.test.ts apps/server/src/assets/AssetAccess.test.ts packages/shared/src/filePreview.test.ts packages/shared/src/markdownLinks.test.ts packages/shared/src/fileLinks.test.ts
vp test run apps/server/src/vcs/GitVcsDriverCore.test.ts -t "worktree operations"
vp run check:changed
```
