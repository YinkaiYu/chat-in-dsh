# 架构与工程链路

## 组件

| 层 | 文件 | 职责 |
|---|---|---|
| 宿主入口 | `index.js` | 注册 `/webchat` 前缀路由（必须用 `handler`，`resource` 只接 GET/HEAD） |
| 宿主路由 | `src/webview.js` | 静态产物、自检、导入接口、Messages/Files 转发、TTS/ASR 转发 |
| 协议约定 | `src/protocol.js` | 端点根、令牌头、路径越界判断；纯函数，有测试 |
| 导入解析 | `src/dsh-import.js` | 只读解析 DSH 会话日志 → chat-demo 会话；暂存与确认；有测试 |
| 界面壳 | `client.js` | 左侧面板槽位、iframe、会话右键菜单、麦克风/头像桥 |
| 前端产物 | `webview/dist` | chat-demo v0.1.4 构建产物，随仓库分发 |
| 上游补丁 | `webview/patches/0001-dsh-integration.patch` | 对 chat-demo 的全部改动 |

上游基准：`cdf9617c5f265d58e0e1805635b2c10a3d41284d`（chat-demo v0.1.4，MIT）。

## 请求链路

1. 浏览器只访问同源宿主 `/webchat/*`，不持有 DeepSeek 凭据。
2. 宿主把 `/webchat/anthropic/v1/messages` 转发到官方 Messages：
   - 优先 DSH 账户令牌（`x-dsh-auth-token`）
   - 没有账户令牌时用 DSH 模型设置里的 API Key（`x-api-key`）
3. 附件走 `/webchat/anthropic/v1/files`：
   - 只有官方端点（hostname `api.deepseek.com`）改走 Files API 根路径 `/files`
   - 自定义兼容网关保留原 `/anthropic/v1/files`
   - 图片表单带 `purpose=user_data`，但仍先做客户端预缩放
   - 100MB 级上传必须流式转发，不能整包读内存
4. TTS/ASR 都经宿主 `/webchat/v1/tools/*` 转发，浏览器不接触凭据。

## 本轮消耗额度

- 回答操作行末尾的按钮与浮层按官网 chat 前端实现复刻：标题、徽标、金额、单价/用量/金额行、上下文进度环都来自同一份展示数据。
- **官网同步的回答**：`history_messages` 的 `usage_breakdown` 由宿主原样转交，前端只在 `webHistory` 里保留这个可选字段；展示时按官网规则校验，结构不合法时点击提示加载失败。该字段按网页客户端版本开放，同步请求因此带上与官网一致的 `x-client-version`（当前 2.10.0）、`x-client-locale` 和 `x-client-timezone-offset`；官网升级后要同步更新版本号。
- **插件本地生成的回答**：API 只返回 token 用量和 `service_tier`，没有计费档位和金额。前端按官方价目表（Flash/Pro，空闲价为高峰价一半）和请求开始时间估算；高峰时段为北京时间周一至周五 9:00–12:00、14:00–18:00，排除中国法定节假日，周末（含调休上班）全天空闲。节假日来自国务院办公厅 2026、2027 年通知，按年更新。
- 本地估算没有服务端「免费」标记，因此不显示；上下文环用官方文档的 1M 上下文长度和本轮 API 用量估算，和官网服务端的累计口径存在小幅差异。自定义 `baseURL` 指向非官方网关时，实际价格可能不同，估算仍按官方价目表。
- 展示字段只用于展示：同步摘要会剔除 `usageBreakdown` 和 `usageAt`；旧 ZIP 没有该字段，导出时原样带回归档。
- 插件自己导出的 ZIP 额外保留本地回答的 `usage`、`model` 和 `usage_at`，重新导入后仍能按原来的模型、时段和 token 数显示估算；旧 ZIP 没有这些字段时照常导入。
- 打开已同步但缺少明细的旧会话时，会按需读一次官网历史，只补内容能唯一对应的回答；补收在一个 IndexedDB 读写事务里读取最新会话并只补缺失项，不会把其他面板已删除或改名的旧缓存写回来，也不更新会话时间和基线。
- 浮层字体使用官网同款 Inter 子集（regular/medium/semibold，随 `webview/dist` 分发，许可证在 `webview/dist/licenses/INTER-LICENSE.txt`）；中文继续落到系统字体。字号、字重、行高和浅色文字色按官网浮层的计算样式取值。
- 浮层定位复用官网的 Floating UI 配置：`placement: top`、`offset(8)`、`flip/shift/size` 均 8px padding；`size` 把可用高度写进 `--dsl-floating-available-height`，面板再用它限制 `max-height`。DOM 结构也和官网一致：`position: fixed` 视口容器 + `position: absolute` wrapper，因此 DSH 面板的 CSS zoom（`html.style.zoom`）由 Floating UI 按 offsetParent 的缩放一起计算，80%/125% 下浮层仍贴着触发按钮并留在视口内。依赖固定在 `@floating-ui/dom`。
- 宿主改完 `html.style.zoom` 会立即向 iframe 派发 `chat-in-dsh:zoom`；浮层收到后重新计算，并先把坐标直接写到 wrapper 的 DOM 上再同步 React 状态，避免缩放瞬间先画旧位置。没有宿主事件时用 `documentElement` 的 style MutationObserver 兜底。
- 浮层外层容器声明 `container-type: inline-size`，面板宽度上限用 `100cqw - 16px`；根元素再叠加 CSS zoom 时 `100vw` 不再等于可见宽度，窄面板放大后靠容器查询宽度守住右边缘。

## 长文档链路

- 官方 API 的扩展模式（请求里带 `safety_check`、`tools`、`title` 任一）限制输入 32k tokens。
- 前端命中 400 `user input too long ... max 32768` 时：
  1. 去掉扩展字段，用普通模式带完整附件/历史重发；
  2. 回答完成后单独发一个小标题请求（提问 + 文件名 + 粘贴原文截断 + 主回复摘要）。
- 普通短消息仍走扩展模式，不主动降级。
- 服务端仍有 20 个文档引用、每个请求 600 张图片、图片总量 200MiB、8MiB 文档文字、1M 上下文等硬限制；前端不能绕过。
- 附件额度按请求实际引用计算：草稿附件计入下一次请求；历史附件只统计实际进入上下文完整轮次的 `serverId`。
  图片和文档分别计数；导入的文档卡片没有原件/`serverId` 时不占用文档额度。
- 图片总量按**服务端实际接收的上传文件**字节数预检；原图被客户端缩放时不能用原图 `size`，旧记录未知时交给服务端判定。
  Files 上传回包兼容官方 `bytes`、Anthropic `size_bytes`；两者都缺失时用真正放入表单的 `File.size` 兜底。
- 补传完成后按最终请求内容再做一次文档/图片/总量校验。
- 文件分类优先信 MIME；`application/octet-stream` 或空类型按扩展名回退，`.jpg` / `.jfif` 等图片不能误判成文档。

## 存储与导入

- 左侧面板由 `slots` 和 `layout` 注册。会话导入优先接入 `contextMenus`；旧宿主在 `sidebar.workspaces.session.menu.item` 渲染宿主自带的菜单按钮。两个入口共用同一次暂存请求，菜单服务就绪或卸载时切换注册。
- 主数据库：chat-demo IndexedDB，**保持 v11**，不要无必要升级。
- 导入回执：独立数据库 `chat-demo-import-receipts`，避免主库升级阻塞多个面板。
- 导入操作：
  - 每次主动导入一个 `importId`；
  - 回执先 pending，会话保存成功后 done；
  - ACK 按 `importId` 精确匹配，旧/无标识确认不能删新暂存；
  - 已有本地会话时只做前缀更新/追加，本地续聊、分支、标题、置顶优先保留；
  - ZIP 导出/回导保留消息原始 ID，以便之后继续从 DSH 导入。
- 保存失败：
  - 连接失效先重开连接并补存一次；
  - 手动「重试」先丢弃失效句柄；
  - 未打开会话改名失败进入待重试队列。
- ZIP 导入/导出/清空与待导入共用 Web Locks，防止多个同源面板同时提交暂存。
- 手动 ZIP 导入沿用上游 v0.1.4 的覆盖语义，并采用其导入进度与图片附件随会话导入；
  设置页仍保留本插件的错误分类、关闭后结果可见等行为。

## 旧内核与导入状态

- DSH Go / Android WebView 可能停留在 Chromium 110 之前。上游 v0.1.4 已把
  `Array.prototype.toSorted` / `toReversed` 改为不依赖 ES2023 的写法；`frontend-compat`
  测试继续守住源码和构建产物，禁止重新引入这些方法。
- 设置页的导入 hook 挂在 `SettingsDialog`，关闭设置不会卸载导入任务；导入中显示上游进度条，
  结果和错误在重新打开设置后仍可见，避免用户以为点了没反应而重复操作。
- 导入错误按原因区分：归档格式/版本错误用 `BackupError.key`；`QuotaExceededError` 提示存储空间不足；
  `NotReadableError` 提示重新选择 ZIP；未知错误用中性重试提示。不要把具体对话内容写进错误。

## 桌面壳与旧版 DSH

- `engines.dsh` / 可选 peer 最低兼容 `0.1.7-alpha.1`，当前已验证到 `0.3.0-rc.1`；不能只靠降低版本号，插件必须在新旧宿主都能挂载。
- 新版宿主用 `contextMenus` 注册会话导入；旧版没有该服务时，用宿主自带的
  `sidebar.workspaces.session.menu.item` 渲染同一条导入按钮。两个入口共用一次暂存请求，
  `contextMenus` 迟到或卸载时切换注册，不会同时出现两份。
- macOS 的窗口控制悬浮在窗口内容上方。非全屏时，插件作为 global main panel
  按 `--dsh-frame-top-clearance` 减去 DSH main panel 已有的 padding，避开红绿灯；
  全屏时红绿灯隐藏但 `shell.leading` 的侧栏/新会话按钮仍在左上，插件按
  `--dsh-frame-leading-clearance` 留出左边，避免压住网页版自己的顶部按钮。

## 前端构建

上游前端不能用“直接改 vendor”作为交付方式。流程固定：

```bash
cd webview/vendor/chat-demo
git add -A
git diff --cached --binary --output=../../patches/0001-dsh-integration.patch
git reset

cd ../../..
pwsh scripts/build-webview.ps1
```

`scripts/build-webview.ps1` 会 fetch 上游、`git reset --hard`、`git clean -fd` 再应用补丁，最后构建并同步 `webview/dist`。只改 `webview/dist` 或 `client.js` 时通常刷新页面即可；宿主 `index.js` / `src/*` 改动需要重新安装插件。

## 测试

- 宿主纯函数：`node --test test/protocol.test.js test/dsh-import.test.js`
- 系统自检与人工 gate：见 [testing.md](testing.md)
- 发布门槛与版本策略：见 [release.md](release.md)
