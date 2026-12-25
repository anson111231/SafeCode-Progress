# SafeCode Progress

在允许用户插件运行的 Claude Desktop 本地 Code 标签页和 Claude Code 终端中，可在输入框上方查看中文动态。

如果会话启用 `allowManagedHooksOnly`，个人安装的组件即使在列表里显示已添加，也不会运行。请保留安全策略，向管理员确认能否部署。只看到聊天正文里的 SafeCode 提示，无法判断进度栏是否生效。

- 使用 SafeCode CloudCLI 模型时，首条通知到达前就开始计时。其他模型收到可识别的 SafeCode 通知时才显示。
- 点击「详情」查看本轮动态和清单，点击「更早」或「更新」翻页，最多保留最近 60 条。点击「隐藏」只隐藏本轮进度。
- 30 秒没有新通知时显示等待时长。后台任务完成和本轮结束都不能证明结果正确。
- 新一轮开始时清空上一轮。授权仍由 Claude 或 CloudCLI 原有界面处理。

只把已知标记转成固定中文标签。进度栏不展示命令、路径、任务标题、密钥和输出。模块不读取历史或本机文件，不持久化进度，不联网，不调用模型，不执行工具，原有回复原样通过。上游原本发出的文字仍可能保存在 Claude 自己的会话中。丢失或被上游合并的步骤无法补全。

## 安装

可在 Claude Code 中逐条执行以下命令，从 GitHub 公开仓库安装。

```text
/plugin marketplace add anson111231/SafeCode-Progress
/plugin install safecode-progress@safecode-extensions
/reload-plugins
```

也可使用离线安装包。两种方式只选其一。可通过 Claude 的插件管理禁用或卸载。插件以当前用户权限运行，安装前请检查来源。本模块只负责当前会话的进度展示。

本插件采用 [MIT 许可](LICENSE)。由社区独立维护，与 Anthropic 和 Safe Code 官方无隶属关系。

[下载和安装说明](https://github.com/anson111231/SafeCode-Progress) · [公开反馈](https://github.com/anson111231/SafeCode-Progress/issues/new/choose) · [Claude Code Mods 说明](https://code.claude.com/docs/en/plugins/mods/overview)

提交反馈前请移除用户名、路径、账号、客户资料、服务地址和密钥，不要粘贴原始日志或会话。
