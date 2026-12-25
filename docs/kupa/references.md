# 参考项目

许可证于 2026-12-25 通过 GitHub 接口核对，功能依据各项目 README。除 Alma 的两组缓动曲线数值外，本仓库**没有**复制下列任何项目的代码，只参考做法。以后要复用代码，先重新核对当时的许可证，并保留版权声明。

| 项目                                                                                                                    | 许可证                   | 可取之处                                                                           | 结论                                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [parallel-code](https://github.com/johannesjo/parallel-code)                                                            | MIT                      | 任务按“等你处理、已停止、进行中”排序；由另一个模型给第二意见，智能体不审自己的产出 | **采用思路**：会话列表区分等待处理和未读；协作互审由其他成员完成。看板暂不做 |
| [orca](https://github.com/stablyai/orca)                                                                                | MIT                      | 图片、PDF、Markdown 直接在产出它的智能体旁边预览；一个快捷键跳到任意位置           | **采用思路**：群内预览面板                                                   |
| [vibe-kanban](https://github.com/BloopAI/vibe-kanban)                                                                   | Apache-2.0               | 差异上的行内评论直接发回智能体；内置浏览器预览                                     | **部分采用**：预览已做；群内行内评论列入下一步                               |
| [paseo](https://github.com/getpaseo/paseo)                                                                              | 未能自动识别，需人工核对 | 默认无遥测、无强制登录；智能体之间可以互相派活                                     | **采用原则**：默认不向上游发送数据。许可证未核清前不复用代码                 |
| [emdash](https://github.com/generalaction/emdash)                                                                       | Apache-2.0               | 每个任务独立分支和工作树                                                           | **暂不采用**：群成员目前共用项目文件夹，隔离方案由后端定                     |
| [crystal](https://github.com/stravu/crystal)                                                                            | MIT                      | 并行会话对比                                                                       | **不采用**：已停止维护                                                       |
| [Alma](https://github.com/yetone/alma)                                                                                  | MIT                      | 动效的快慢曲线；各家智能体分开设置；对话里的操作集中在右键菜单                     | **采用思路**：两条缓动曲线的数值取自 Alma 的公开样式，其余自己实现           |
| [zulip](https://github.com/zulip/zulip)                                                                                 | Apache-2.0               | 成熟的团队聊天，可作引用和搜索的参照                                               | **仅作参照**                                                                 |
| [element-web](https://github.com/element-hq/element-web)、[Signal-Desktop](https://github.com/signalapp/Signal-Desktop) | AGPL-3.0                 | 成熟的桌面聊天                                                                     | **不复用代码**：AGPL 会约束整个产品的分发                                    |
| [Telegram Desktop](https://github.com/telegramdesktop/tdesktop)                                                         | GPL-3.0                  | 同上                                                                               | **不复用代码**：GPL 与本产品的分发方式冲突                                   |

交互习惯参照微信桌面版的通用做法（左右气泡、右键菜单、撤回后可重新编辑、引用显示在气泡下方），未使用其代码、图标或素材。
