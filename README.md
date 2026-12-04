# 双人对译 · 面对面语音翻译

> 已上线：<https://mr-fang0515.github.io/duiyi/>（GitHub Pages，HTTPS，可添加到 iPhone 主屏幕）

把手机往两人中间一放：你说中文，对面的人说英语（可换任何一种语言），
手机自动识别、翻译、在上半屏显示译文并念出来。装到 iPhone 主屏幕后就像一个 App。

![主界面](docs/shot-main.jpg)

## 它做什么

- **面对面双向对话**：上下两块屏，各配一个麦克风。你说完停顿一下，自动断句 → 翻译 → 对方那半屏出译文并朗读。
- **连续听译**（中栏「听译」）：一直听同一语言，说一句翻一句，适合看视频、听课、开会。可开每句朗读。
- **对坐模式**：上半屏旋转 180°，坐在对面的人不用歪头也能读（可一键关闭）。
- **14 种语言**：中（简/繁）、英、日、韩、西、法、德、俄、泰、越、意、葡、阿。
- **离线常用语**：42 句分 7 类，断网也能翻、也能念，点一下进大字模式把屏幕直接给对方看。
- **键盘兜底**：环境太吵、对方口音重时，直接打字翻译。
- **自动朗读 / 语速 / 大字模式 / 历史记录**，全部本地保存。

<p>
  <img src="docs/shot-empty.jpg" width="260" alt="空状态引导">
  <img src="docs/shot-settings.jpg" width="260" alt="设置">
</p>

## 快速开始（电脑上先看效果）

双击 `serve.cmd`（或 `.\serve.ps1`），它会打印电脑和手机可访问的地址并起服务。

浏览器打开 `http://127.0.0.1:8765/index.html?demo=1` 可以看到带示例对话的界面。

> 局域网 `http://` 只是"看一眼"。**语音识别、离线缓存、装到主屏幕都需要 HTTPS**，
> 真正在手机上用请按下一节部署。

## 装到 iPhone（必须 HTTPS，三种方式任选）

iPhone 上的 Safari 只有在 **HTTPS** 页面才允许麦克风识别 + Service Worker 离线缓存。
三种方式都是免费的：

### 方式一：GitHub Pages（推荐，一次配置长期可用）

发布用的干净文件已经准备好，在 `dist/` 里（15 个文件，不含源码/测试/截图，已验证在子路径下也能正常运行）。

1. 打开 <https://github.com/new>，Repository name 填 `duiyi`（或任意英文名），可见性选 **Public**（免费账号的 Pages 不支持私有仓库），不要勾选 README/gitignore/license，点 Create repository。
2. 新仓库页面点 **uploading an existing file**（或 Add file → Upload files）。
3. 资源管理器打开 `D:\多语言实时翻译\dist`，**Ctrl+A 全选里面的内容**（是内容，不是 dist 文件夹本身），拖进浏览器上传区；确认出现 `index.html`、`js/`、`icons/` 等 15 个文件。
4. 页面底部点 **Commit changes**。
5. 仓库 **Settings → 左侧 Pages** → Source 选 `Deploy from a branch`，Branch 选 `main`、目录 `/ (root)`，Save。
6. 等 1～2 分钟，访问 `https://<你的用户名>.github.io/duiyi/`。首次 HTTPS 证书可能要再等几分钟，期间提示"不安全"是正常的。
7. iPhone Safari 打开这个地址 → 分享 → 添加到主屏幕。

以后改代码：把 `dist` 里改动过的文件重新上传覆盖即可（Service Worker 有版本号，用户下次打开会自动更新）。

### 方式二：Cloudflare Pages / Netlify（拖拽上传，不用命令行）

把整个文件夹拖进 Cloudflare Pages 或 Netlify 的部署面板，拿到 `https://xxx.pages.dev` 之类的地址即可，
后续步骤同上。

### 方式三：临时隧道（不注册账号，电脑要开着）

双击 `tunnel.cmd`（先确保 `serve.cmd` 在跑），它会打印一个 `https://xxx.trycloudflare.com` 地址，
手机直接打开就能用——**不需要同一个 Wi-Fi，也不需要放行防火墙**。
关掉窗口地址就失效，适合临时试用。

> 手机打不开 `http://127.0.0.1:8765/...` 是正常的：`127.0.0.1` 在手机上指手机自己。
> 手机要用 `serve.cmd` 打印的局域网地址（`http://192.168.x.x:8765/...`），并且电脑防火墙要放行 8765；
> 但局域网 http 下 Safari 通常不给麦克风权限，所以真正试用请走隧道或 HTTPS 托管。

## 手机上怎么用

### 面对面双向对话（默认）

1. 点**你这一侧**（下半屏）的麦克风，等提示从「正在打开麦克风…」变成「请说话」再开口（iOS 开麦要 1 秒左右，抢话会吞掉第一个字）。
2. 说完停顿约 1.5 秒，自动断句 → 翻译 → 对方那半屏出译文并朗读。
3. 中途想打断：再点一次麦克风。
4. 「互换」交换两侧语言；「对坐」开关上半屏旋转；「记录」看历史。

### 连续听译（中栏「听译」）

适合看视频、听课、开会：一直听同一语言，说一句翻一句。

1. 点「听译」→ 顶部选好「听到的语言 → 翻译成」。
2. 点「开始听译」，之后不用管，字幕会逐句往上滚（原文小字 + 译文大字）。
3. **双向常驻**：两种语言书写系统不同时（中↔英、中↔俄…）会同时开两路识别，谁说话都能出字幕，每行右侧标注方向；书写系统相同（英↔西）仍为单向，用中间 ⇄ 手动切换。
4. 换语言/互换**不打断**当前会话：本次仍按原方向跑，停止后重新开始才生效。
3. 右上角喇叭可开每句朗读——**开朗读时建议戴耳机**，否则手机念出来的声音会被自己的麦克风收进去，造成重复翻译。
4. iOS 每 45 秒会重建一次识别会话，可能听到一声"叮"，这是为了长时不断流。

## 技术实现

| 环节 | 做法 |
| --- | --- |
| 语音识别 | 浏览器 `webkitSpeechRecognition`（iOS 由 Safari 提供，**需联网**） |
| 翻译 | 浏览器内置 Translator API（Chrome）→ Google 免费接口 → MyMemory，自动降级 |
| 朗读 | 系统 `speechSynthesis`，iOS 自带离线语音 |
| 离线 | Service Worker 缓存应用外壳 + 内置常用语，断网仍可打开、可朗读常用语 |
| 数据 | 对话与设置只存在本机 `localStorage`，没有后端、不上传记录 |

翻译链路的实测延迟约 1 秒，接口都带 CORS 头，浏览器可直连（已在本机验证）：

- `translate.googleapis.com/translate_a/single?client=gtx` — 免费、无需 Key
- `api.mymemory.translated.net/get` — 免费、匿名有每日额度

## 已知限制

- **说话必须联网**：iPhone 的网页语音识别由 Safari 送 Apple 服务器完成，断网时只能用键盘或常用语。
  想真正离线说话翻译，只能做原生 App（苹果 `SFSpeechRecognizer` 端上识别 + `Translation` 框架端上翻译），需要 Mac 编译。
- 免费接口有配额/限流，量大时可能失败，失败的那条会显示「翻译失败，点这里重试」。
- 首次使用需要允许麦克风权限；如果误点了拒绝，去 Safari 地址栏左侧的「ᴀA」→ 网站设置里重新允许。
- 系统没装某语言的语音包时只显示文字（设置里能看到提示）。

## 开发

```powershell
npm test        # 纯逻辑单元测试（19 项）
npm run serve   # 本地静态服务
npm run shot -- "http://127.0.0.1:8765/index.html?demo=1" docs/x.png 390 844   # iPhone 视口截图
python tools\make_icons.py   # 重新生成图标
```

回归检查（需要服务在跑，用 CDP 精确模拟 iPhone 视口并读回结果）：

```powershell
# 控制台报错 / Service Worker / 静态资源
node tools/shot.mjs "http://127.0.0.1:8765/index.html" .shots/health.png 390 844 "@tools/checks/health.js"
# 真实翻译链路端到端
node tools/shot.mjs "http://127.0.0.1:8765/index.html" .shots/e2e.png 390 844 "@tools/checks/e2e.js"
# 断网失败与重试
$env:SHOT_OFFLINE='1'; node tools/shot.mjs "http://127.0.0.1:8765/index.html" .shots/off.png 390 844 "@tools/checks/offline.js"; Remove-Item Env:\SHOT_OFFLINE
```

目录：

```
index.html            单页外壳（含内联 SVG 图标精灵）
app.css               全部样式（iPhone 优先、深色）
js/core.js            语言表 / 接口 URL / 分块 / 缓存（可在 Node 里测）
js/translate.js       翻译多源降级
js/asr.js             语音识别封装（iOS 自动续听、静音断句）
js/tts.js             朗读与语音选择
js/phrases.js         离线常用语数据
js/app.js             界面与流程编排
sw.js                 离线缓存
manifest.webmanifest  PWA 清单
tests/                Node 单元测试
tools/                图标生成、CDP 截图脚本
docs/                 文档截图
```

## 下一步可以做

- 自定义翻译接口（填自建代理或 API Key，绕开免费接口限流）
- 连续听译模式：同一语言一直听，实时出字幕
- 对话导出（txt / 分享）
- 原生 iOS 壳：用 `SFSpeechRecognizer` + `Translation` 框架真正离线
