# SafeCode Progress

在允许用户插件运行的 Claude Desktop 本地 Code 会话或 Claude Code 终端中，查看 SafeCode 长任务的当前步骤、耗时和异常。进度栏位于输入框上方，展开「详情」可以查看最近的动态。插件使用 Claude Code Mods。

[下载最新版](https://github.com/anson111231/SafeCode-Progress/releases/latest) · [提交测试反馈](https://github.com/anson111231/SafeCode-Progress/issues/new?template=test-report.yml) · [MIT 许可](LICENSE)

> **试用前请确认会话允许个人插件运行。** 当 Claude Desktop 接入配置启用了 `allowManagedHooksOnly` 时，个人安装的进度组件会显示已添加，但引擎不会加载它。隔离测试和安装检查都可能通过。此时重复安装或重新加载无效。请保留安全策略，由配置管理员核对[受管插件部署条件](https://code.claude.com/docs/en/plugins/mods/admin#install-your-organizations-mods-and-set-the-order)。

**进度栏示例**　下面用模拟事件展示展开后的内容。实际步骤取决于网关发出的通知。

```text
任务进度   01:24    4 条动态    1 次异常   [收起] [隐藏]
00:00   ✓  已接收任务
00:02   ›  读取文件
00:18   !  执行命令失败
00:25   ·  后台任务运行中
```

## 下载与试用

| 0.2.0 安装包 | 适用环境 | 完整解压后 |
| --- | --- | --- |
| [Mac 版 ZIP](https://github.com/anson111231/SafeCode-Progress/releases/download/v0.2.0/SafeCode-Progress-0.2.0-macOS-arm64.zip) | Apple 芯片 Mac | 双击「安装与管理.command」 |
| [Windows 测试版 ZIP](https://github.com/anson111231/SafeCode-Progress/releases/download/v0.2.0/SafeCode-Progress-0.2.0-Windows-x64-TEST.zip) | **Windows x64，待真机验证** | 先看「Windows测试版-先读我.txt」，运行 `SafeCode-Progress.exe` |
| [纯插件 ZIP](https://github.com/anson111231/SafeCode-Progress/releases/download/v0.2.0/SafeCode-Progress-0.2.0-offline.zip) | 已有支持 Mods 的本地 Code | 把 `marketplace` 文件夹放在固定位置，从 Claude 添加本地市场 |

**Windows 请先看[测试步骤和反馈模板](docs/Windows测试说明.txt)。** 早期 Windows 测试通过了系统签名检查，管理工具没有识别到引擎。当前测试版调整了引擎识别和错误提示，尚未在 Windows 上复验。先选 **7**，看到「全部隔离测试通过」才可继续。测试失败请停止，无需提交完整日志。

1. 核对 [SHA-256 校验值](https://github.com/anson111231/SafeCode-Progress/releases/download/v0.2.0/SHA256SUMS.txt)。管理工具自带 .NET 运行时。Mac 工具使用本地签名，Windows 工具没有商业签名。遇到系统拦截请停止，不要关闭防护。
2. 在 Claude Desktop 里打开过一次本地 Code 会话后，运行管理工具，选择 **7** 做隔离测试。这一步只使用临时配置。只想帮忙验证引擎识别时，到这一步即可。
3. 通过后按需选择 **1** 安装并输入 Y，选择 **8** 核对安装。新开本地 Code 会话，或在已有会话中输入 `/reload-plugins`，再验证是否显示。选择 **2** 卸载。[安装和卸载说明](docs/安装说明.txt)
4. [反馈成功或失败的结果](https://github.com/anson111231/SafeCode-Progress/issues/new?template=test-report.yml)。请只提供版本、步骤和脱敏错误码。GitHub Issue 对所有人可见，请勿提交原始日志、配置、聊天内容、服务地址或客户资料。

### 直接从 GitHub 安装插件

也可以在 Claude Code 中逐条执行以下命令。该方式使用公开仓库，不安装管理工具。

```text
/plugin marketplace add anson111231/SafeCode-Progress
/plugin install safecode-progress@safecode-extensions
/reload-plugins
```

只选择一种来源。同名市场已经指向 GitHub 或其他本地目录时，管理工具会停止，避免接管别的安装。[Claude 官方插件安装说明](https://code.claude.com/docs/en/plugins/install)

## 试一试

在不含个人资料的测试目录里放三个文本文件。通过 SafeCode 的 CloudCLI 模型打开本地 Code 会话，发送以下任务。真实任务会使用自己的模型额度。

> 逐个读取这三个文本文件，分别统计行数，再给出总数。不要修改任何文件。

在输入框上方找到「任务进度」或「本轮已结束」才能确认界面已生效。只有聊天正文中的灰色 SafeCode 提示时，请单独检查插件加载情况。短任务可能很快结束。没有收到网关事件时不会显示具体步骤。

**目前验证到哪一步**　Apple 芯片 Mac 通过了安装管理测试、Claude Code 终端离线回放和模拟桌面组件测试。在启用了上述限制的实际桌面会话中，个人安装的插件未显示。未确认放行后的桌面实机效果，欢迎提供脱敏的测试结果。参见[验证方法和边界](docs/开发与验收.md)。

## 任务执行时能看到什么

- 在能识别的 SafeCode CloudCLI 路由上，输入框上方从等待首条通知开始计时。其他模型只有出现可识别的 SafeCode 通知才显示。
- 进度栏显示当前步骤、已用时间、动态条数和异常次数。点「详情」查看时间顺序、清单和最近 60 条动态，每页 5 条。「隐藏」不取消任务。
- 30 秒没有新进度就显示等待时间。授权请回原界面处理。收到工具失败后仍可能继续工作，后台完成和整轮结束都不代表结果已验证。
- 网关可能合并重复事件、截断清单或省略工具细节。动态条数是识别并去重的通知数，无法推算百分比或真实调用总数。
- 这类插件使用 Claude Code Mods。按 [官方运行范围](https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run)，桌面内置引擎从 2.1.286 开始支持，终端从 2.1.287 开始支持。管理工具还会实际运行插件测试。请使用 **本地 Code 标签页**，Chat、Cowork、WSL 和 SSH 远程会话不在本项目的支持范围内。

## 进度与会话历史

模块只在本轮任务中监听进度，在状态行和输入框上方显示动态。按原顺序透传数据块及最终结果，只把匹配的通知转为预设中文标签。它不展示原始推理、命令、文件路径或工具输出，不读取旧会话，不调用模型、外部程序、文件或网络。进度只留在当轮内存里。插件自己添加的时间和状态没有写进对话。SafeCode 已在原回复里发出的标记或内容仍由客户端按原逻辑处理。上游没有发来的内容无法补回。

[安装工具](companion/PluginManager.cs)会检查本机官方引擎的签名，再将市场和插件登记到当前用户账户。[进度插件源码](plugins/safecode-progress/hooks)可单独查看。即使只使用界面和时钟，插件仍属于可执行代码，只从可信来源安装。

## 更新与恢复

- **本地管理包**　下载新版，选择 7 在临时目录测试，选择 1 更新，选择 8 检查。插件已启用但未显示时先检查会话类型、当前引擎和网关通知，再尝试重载。
- **GitHub 或手动目录安装**　在原市场更新，再更新 `safecode-progress@safecode-extensions`。不要叠加不同来源。手动目录请保持路径固定。
- **移除与退回**　管理包选择 2，仅移除本工具安装的插件和市场。需退回旧版时先移除再使用旧包。
- **兼容性**　SafeCode 更新不会直接覆盖独立插件目录。Claude 变更插件接口、管理策略或网关改变通知格式仍可能使功能失效。新版本应重新测试。当前工具不在后台常驻，不自动下载或执行仓库代码。

## 贡献与许可

欢迎[提交问题](https://github.com/anson111231/SafeCode-Progress/issues/new/choose)或改进代码。请用模拟数据复现，附上通过的测试和未验证的平台。开发方法见[构建与验证](docs/开发与验收.md)。

本项目由社区独立维护，与 Anthropic 和 Safe Code 官方无隶属关系。插件和管理工具使用 [MIT 许可](LICENSE)。管理工具随附的 .NET 组件保留[第三方声明](NOTICE)。
