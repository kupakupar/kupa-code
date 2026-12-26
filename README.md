<p align="center">
  <img src="./assets/kupa/kupa-192.png" width="80" height="80" alt="Kupa Code" />
</p>

<h1 align="center">Kupa Code</h1>

<p align="center">让多个编程智能体在一个群里协作的桌面应用。</p>

把 Claude Code、Codex、Antigravity 等智能体拉进同一个群，像聊天一样派活、看进度、批准操作和互相审查。每位成员都用你电脑上原生安装的命令行工具，沿用你自己的登录和套餐。

## 能做什么

- **群聊协作**：发给全体或 @ 某位成员，每位成员的送达状态分别显示，没送达的可以单独补发。
- **引用和撤回**：引用任意消息让其他成员接着处理；还在排队的消息可以撤回。
- **当场审查**：在群里直接打开成员做出来的网页、文档、表格和代码改动。网页默认静态预览，自己的项目可以在隔离环境里运行。
- **审批**：智能体需要授权时，在群里批准或拒绝。
- **长任务**：显示每位成员工作了多久，可以单独停止、继续或重试。
- **看懂过程**：智能体公开的英文思考和进度在本机译成中文，随时可以看原文。

## 开发

环境与命令见[开发说明](./docs/operations/00_development.md)。界面架构见 [Kupa 前端架构](./docs/kupa/frontend.md)，各家智能体支持哪些功能见[原生能力对照](./docs/kupa/capabilities.md)，验收进度见[验收清单](./docs/kupa/acceptance.md)，发布步骤见[发布 Windows 版](./docs/kupa/release.md)。

## 来源与许可

Kupa Code 是独立的非官方项目，基于 T3 Tools Inc. 以 [MIT 许可](./LICENSE)发布的 T3 Code v0.1.17 源代码开发。T3 Tools Inc. 不参与本项目，也不提供背书或支持。`docs/internals`、`docs/user` 和 `docs/operations` 中的多数文档仍沿用上游内容。

参考过的其他开源项目见[参考项目](./docs/kupa/references.md)。
