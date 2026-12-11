# 同页 · SamePage

简约、护眼、**纯前端零服务器**的好友实时共读 Web 电子书阅读应用，完整支持 **EPUB、PDF、TXT** 三种格式，可直接静态部署到 **GitHub Pages**，无需后端服务器或数据库。

## 核心特性

- **极简沉浸与 4 套护眼纸色**：暖纸米黄（默认 `#F6F1E7`）、柔和纸白（`#FAF9F6`）、豆沙护眼绿（`#E8F0E6`）、静谧暖夜（`#1E1D1B`），写入 `localStorage` 持久化；阅读时顶部与底部工具栏自动淡出收起，移至边缘或轻点空白处呼出。
- **PDF 护眼滤镜与原色切换**：为 PDF 画布叠加柔和纸色滤镜与暖夜反色，工具栏提供一键 **「保留原色」** 开关，方便查看彩色图表与插图。
- **三格式统一阅读器接口**：
  - **EPUB**：基于 `epubjs`，提取书名、作者、封面（无封面时生成极简文字封面）与目录；将护眼主题、宋体/黑体、字号、行距与最大宽度注入文档内部，并移除脚本/危险事件属性。
  - **PDF**：基于 `pdfjs-dist`，Worker（`pdf.worker.min.mjs?url`）与 `cmaps` / `standard_fonts` 全部本地打包，不依赖外部 CDN 或根路径；支持 HiDPI Canvas、透明可选中 `TextLayer`、连续滚动 `IntersectionObserver` 懒加载与释放、书签大纲（无大纲时自动生成页码目录）、首页缩略图封面、适应宽度/适应页面/50%–250% 缩放、单页/连续滚动与页码快速跳转。
  - **TXT**：`TextDecoder` 自动兼容 UTF-8（含 BOM）、UTF-16 与 GB18030/GBK，按常见中英文章节正则自动生成目录（无明显章节时智能分节）。
  - 统一支持键盘 `←` / `→` 翻页与 `Esc` 收起浮层。
- **零服务器 WebRTC P2P 建房与文件分发**：
  - 免注册登录，提供随机文艺默认昵称与 8 款低饱和莫兰迪协作色。
  - 基于 `peerjs` 实现房主星型拓扑，支持可选房间口令校验；邀请链接保留 `origin + pathname` 并使用 Hash 路由（`#/room/<roomId>`），适配 GitHub Pages 子路径且刷新不 404。
  - 按文件 SHA-256 作为 `bookHash` 与 `IndexedDB` 缓存比对：本地已有同书直接秒开；否则以 **64KB 分片 + `bufferedAmount` 发送流控** 传输，实时显示进度、分片数与速率；接收端支持 **「本地已有同一本书？拖入直接秒进」** 兜底。
  - 房主离线时不会清空访客的书籍与笔记，而是温和提示并无缝转为本地阅读模式。
- **实时阅读进度、光标与「看这里」提醒**：
  - 默认自由阅读，支持成员列表及底部细进度条上的莫兰迪进度圆点、点击一键跳转，以及跟随模式（手动翻页或大幅滚动自动解除）。
  - 跨屏幕归一化坐标同步同章/同页好友光标（EPUB/TXT 额外结合段落块索引对齐，PDF 基于页面画布宽高归一化），45ms 发送节流、平滑过渡、静止 3 秒自动淡出；工具栏支持一键显隐好友光标。
  - 按住 `Alt` 点击或双击空白处可向同章/同页好友发送同心圆波纹「看这里」提醒。
- **共享摘要（划线）、扫描版 PDF 框选与笔记讨论**：
  - 选中文本即弹出悬浮菜单（5 款低饱和高亮色、写笔记、复制原文），EPUB 使用 CFI、TXT 使用章节+段落+字符偏移量、PDF 使用归一化矩形数组稳健锚定。
  - PDF 工具栏内置 **「框选批注」** 开关，无文字层的扫描版 PDF 也可拖拽矩形框选写笔记。
  - 支持批注回复讨论、作者编辑/删除，以及可收起的「摘要与笔记」侧边栏（按位置/时间排序、仅看带笔记、按成员筛选、关键词搜索、点击跳转并短暂闪烁定位）。
  - 支持导出 **Markdown (`.md`)** 笔记、导出/导入 **JSON 共读备份**；所有数据按 `bookHash` 持久存储在 `IndexedDB`，加入或重连时按 `id + updatedAt`（含软删除标记与逐条回复）双向自动去重合并。

- **本地 Codex AI 阅读助手**：直接调用你本机已登录的 `codex` CLI 担任阅读助手，支持 **自由提问 / 查询（自动检索全书出处并支持点击跳转）/ 总结 / 答疑** 四种模式；划选正文可一键点击 **「问 AI」** 带入摘录，并可将回答一键存为共享书摘笔记；自动读取当前章节/页面正文（无文字层的扫描版 PDF 自动附带当前页压缩截图），可选附带本书划线笔记与联网检索（`--search`），对话按书保存在本机 `IndexedDB`。
- **零服务器 GitHub Pages 部署不受影响**：AI 桥接完全作为可选的本机回环服务运行，静态构建产物依然 100% 零后端。

## 目录结构

```text
server/
├── codex-handler.mjs            # 可复用本地 Codex HTTP/SSE 处理器（只读沙箱、临时会话）
└── codex-bridge.mjs             # 独立回环桥接服务入口（npm run ai，仅绑定 127.0.0.1:4177）
src/
├── ai/codexClient.ts            # 前端健康检查、SSE 流式读取与书内关键词检索辅助
├── constants/themes.ts          # 护眼主题、莫兰迪配色、高亮色与默认网络参数
├── types/index.ts               # 全局 TypeScript 类型定义
├── p2p/
│   ├── protocol.ts              # PeerJS 二进制/消息通信协议定义
│   └── roomManager.ts           # 房主星型拓扑管理、口令握手、64KB 流控分片传输与重连
├── readers/
│   ├── types.ts                 # 统一阅读器抽象接口 (ReaderHandle / UnifiedReaderProps)
│   ├── pdfWorker.ts             # PDF.js 本地 Worker 与本地 CMap/字体路径配置
│   ├── txtParser.ts             # TXT 编码检测 (UTF-8/UTF-16/GB18030) 与章节目录生成
│   ├── bookParser.ts            # 三格式元数据提取、封面/首页缩略图生成与 SHA-256 指纹
│   ├── EpubReader.tsx           # EPUB 阅读器适配器
│   ├── PdfReader.tsx            # PDF 阅读器适配器（HiDPI、TextLayer、懒加载、框选）
│   └── TxtReader.tsx            # TXT 阅读器适配器（滚动/分栏翻页、精确字符高亮）
├── storage/
│   ├── db.ts                    # IndexedDB 封装 (books / bookFiles / positions / annotations)
│   ├── merge.ts                 # 摘要与回复的确定性 id + updatedAt 双向合并逻辑
│   └── prefs.ts                 # localStorage 用户偏好、名片与 sessionStorage 房主会话
├── utils/
│   ├── hash.ts                  # SHA-256（含非 HTTPS 局域网环境纯 JS 回退）与房间号生成
│   ├── format.ts                # 体积、速率、时间、剪贴板与下载辅助
│   ├── route.ts                 # Hash 路由解析与保留子路径的邀请链接拼接
│   └── export.ts                # Markdown 笔记导出与 JSON 备份导入/导出
├── components/                  # 封面、光标覆盖层、目录/笔记抽屉、悬浮批注、设置与门禁页
└── views/
    ├── HomeView.tsx             # 简约首页与 IndexedDB 本地书架
    └── ReaderView.tsx           # 阅读主舞台与自动收起工具栏
```

## 本地安装与运行

需要 **Node.js 18+**（推荐 Node 20/22）。

```bash
npm install
npm run dev
```

启动后在终端输出的地址（通常为 `http://localhost:5173/`）打开即可。

生产构建与本地预览：

```bash
npm run build
npm run preview
```

## 使用本地 Codex AI 阅读助手

由于浏览器沙箱禁止网页直接拉起本机命令行，项目内置了零第三方依赖的本地 Codex 桥接层（调用 `codex -a never exec --sandbox read-only --ephemeral --json`）：

- **本地开发（`npm run dev`）**：Vite 开发服务器已自动挂载 `/__samepage_codex` 中间件，**无需另开终端**，打开任意书籍点击右上角 **AI**（或快捷键 `⌘/Ctrl + J`）即可直接使用。
- **搭配本地预览（`npm run preview`）**：另开一个终端启动桥接服务（仅监听 `127.0.0.1:4177`）：
  ```bash
  npm run ai
  ```
- **搭配已部署的 GitHub Pages 页面**：出于安全考虑，桥接服务默认仅放行 `localhost` / `127.0.0.1`。若要在 GitHub Pages 上连接自己电脑的本地 Codex，启动时显式授权你的域名（可选加 `--token` 访问密钥，并在 AI 面板设置中填写）：
  ```bash
  npm run ai -- --allow-origin https://<你的用户名>.github.io --token your-secret
  ```
- **可选配置**：在 AI 助手面板右上角齿轮中可覆盖桥接地址、指定模型（留空则沿用本地 `~/.codex/config.toml` 默认模型）、填写访问令牌或勾选「允许联网检索（`--search`）」。
- **隐私与安全**：Codex 在系统临时空目录中以只读沙箱（`read-only`）与无痕会话（`--ephemeral`）运行，不修改项目文件，也不会污染你的 Codex 编码会话记录；AI 对话仅保存在本机浏览器 `IndexedDB`，不会同步给房间内的其他好友（除非你主动点击「存为笔记」）。

## 本机双窗口测试共读流程

可以在同一台电脑上使用「一个普通窗口 + 一个无痕窗口」（或两个不同浏览器，确保拥有各自独立的 `localStorage` 与 `IndexedDB`）完整测试三格式共读：

1. **窗口 A（房主）**：打开 `http://localhost:5173/`，右上角可修改昵称与协作色；拖入或选择一本 `.epub` / `.pdf` / `.txt` 文件（可选填房间口令），自动进入 `#/room/<房间号>` 页面。
2. 点击窗口 A 右上角的「复制邀请链接」按钮（或点击成员状态胶囊内的「复制邀请链接」）。
3. **窗口 B（好友）**：在无痕窗口中粘贴该链接（或打开首页粘贴链接/房间号）。
   - 若设置了口令，先输入口令完成 WebRTC 握手校验。
   - 首次加入会通过 64KB 分片接收书籍并显示实时进度与传输速率；也可在等待页直接拖入同一本地文件测试「SHA-256 校验秒进」。
   - 关闭窗口 B 再重新打开同一链接，会直接命中 `IndexedDB` 本地缓存秒开。
4. **测试实时协作**：
   - 在窗口 A/B 分别切换不同字号、窗宽或 PDF 缩放比例，移动鼠标确认归一化光标仍对齐同一段落/位置；静止 3 秒后光标自动变淡。
   - 按住 `Alt` 点击或双击空白处，验证「看这里」同心圆波纹提醒。
   - 翻页或滚动观察底部细进度条上的彩色圆点，在成员面板点击「前往」或开启「跟随」，再主动翻页验证自动解除跟随。
   - 在 EPUB / PDF / TXT 中分别划词高亮、写笔记与回复；在 PDF 顶部尝试切换「保留原色」与「框选批注」。
   - 关闭窗口 A，确认窗口 B 保留书籍与笔记并提示切换为本地阅读模式；双方分别离线新增笔记后重新开房并打开同一本书（或重连），验证自动双向合并，并在笔记侧边栏测试导出 Markdown 与 JSON 备份。

## 部署到 GitHub Pages

仓库已内置 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)，且 `vite.config.ts` 已配置 `base: './'` 与本地 PDF Worker/CMap 拷贝，支持任意仓库子路径访问。

1. 将本项目代码初始化并推送到 GitHub 仓库的 `main` 分支：
   ```bash
   git init
   git add .
   git commit -m "feat: initial SamePage zero-server co-reader"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```
2. 打开 GitHub 仓库页面，进入 **Settings → Pages**。
3. 在 **Build and deployment → Source** 下拉框中选择 **GitHub Actions**。
4. 切换到仓库的 **Actions** 标签页，等待 `Deploy SamePage to GitHub Pages` 工作流执行完成（后续每次推送至 `main` 均会自动重新构建发布）。
5. 访问工作流输出的链接 `https://<你的用户名>.github.io/<仓库名>/` 即可使用。

## 常见问题说明

- **为什么房主不能关闭页面？**  
  同页采用纯前端零服务器的房主星型 P2P 架构，没有云端数据库托管房间。房主浏览器负责中继实时同步与向新访客分发文件；若房主关闭页面，已加入的好友不会丢失电子书或笔记，会自动转入本地离线阅读模式。
- **大体积 PDF 传输较慢怎么办？**  
  建议单本电子书不超过 **80MB**。若需共读较大的扫描版 PDF 或学术书籍，可先通过网盘/聊天工具把同一份文件发给好友，好友在进入房间的等待下载界面直接拖入该本地文件，校验 SHA-256 一致后即可跳过 WebRTC 传输秒进房间。
- **校园网、公司内网或手机流量下连接失败怎么办？**  
  严格对称 NAT 或防火墙可能阻断浏览器直连。点击首页右上角齿轮图标，或阅读页设置面板底部折叠的 **「高级网络设置（信令 / TURN）」**，即可填入可用的 TURN 中继服务器 JSON 配置（如 `{ "urls": "turn:...", "username": "...", "credential": "..." }`）或自建 PeerJS 信令服务器地址。
- **为什么不需要配置外部 PDF.js CDN？**  
  构建时 Vite 会将 `pdf.worker.min.mjs` 直接打入 `dist/assets/`，并将 `pdfjs-dist` 的 `cmaps` 与 `standard_fonts` 复制到 `dist/pdfjs/`，通过相对路径按需加载，在 GitHub Pages 子路径与国内网络环境下均可稳定渲染中文 PDF。
