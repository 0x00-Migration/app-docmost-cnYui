# Docmost for Dopame OS

本地协作文档工作区，可编辑图文和表格、调整页面树、搜索正文和恢复历史。首次打开时，使用者自行创建工作区和管理员账户。

## 原项目

采用 [Docmost Community v0.8.4](https://github.com/docmost/docmost/tree/72f64e7b107be45e93000ee70a16098aa450dfb6)，固定提交 `72f64e7b107be45e93000ee70a16098aa450dfb6`。这版的客户端、服务器和编辑器可从社区源码独立构建。本仓库保留上游的 [AGPL-3.0 许可证](LICENSE)，构建时应用的全部源码改动见 [patches/dopame.patch](patches/dopame.patch)。

## 安装与打开

下载本仓库 Actions 成功运行里的 `package-<提交 SHA>` 并解压。把包含 `package.json` 和 `backend/` 的应用包目录安装到 Dopame OS 的应用目录，例如当前用户的 `~/.local/share/acde/packages/docmost/`。从桌面打开 Docmost。第一次需要初始化数据库并创建工作区。关闭后重新打开可继续使用已有数据。

## 改了什么

Bun 启动器从 `backend.files` 解包校验过的离线运行时，启动 Node 服务，代理 HTTP 和 WebSocket。编译后的浏览器模块和字体还会进入包内的 web 目录，供 Dopame 的模块加载器直接读取。所有窗口共享一套数据库、实时编辑服务器和缓存。编辑器从本机协作服务读取 Yjs 文档；这样两个 Dopame 窗口同时打开页面时，无需竞争同一个浏览器 IndexedDB 对象存储。文档变更通常在 0.5 秒后写入 PostgreSQL，连续编辑最多等待 2 秒。密码哈希和校验使用同接口的 bcryptjs 3.0.3。附件写入 `ACDE_APP_DATA/storage`，应用密钥在本机随机生成。

源码补丁将 Redis 连接转到私有套接字，并让历史记录间隔读取 `PAGE_HISTORY_INTERVAL`。此包设置为 `1m`。历史快照由协作内容变更触发，页面建立满一分钟后继续编辑可看到历史条目。

在采用 Nix 的 Dopame 桌面上，数据库和服务套接字保存在该应用独占的持久化目录中。首次启动时，随包的 [PatchELF 0.18.0](https://github.com/NixOS/patchelf/tree/0.18.0) 将私有运行时中的可执行文件适配到系统 glibc 加载器。其许可证随包提供，见 [PATCHELF-COPYING](third-party/PATCHELF-COPYING)。

在 12 月 4 日的 x86-64 镜像上，用两个原生窗口验证了双向编辑、图片和表格同步、正文搜索及历史恢复。退出桌面再登录后，原有工作区、文档正文和表格仍然可用。


## 服务

随包提供 PostgreSQL 16、Redis 7.2.4 和 Node.js 22。PostgreSQL 使用 `.s.PGSQL.5432`，Redis 使用 `redis.sock`，Docmost HTTP、Socket.IO 和协作服务使用 `docmost.sock`。这些套接字位于 acdev 分配的私有目录中。现场无需安装数据库、缓存或 Node.js。此包面向 Linux x86-64。

## 核心功能怎么验

1. 首次打开后填写工作区名、管理员名、邮箱与密码。进入工作区后新建空间，例如 Notebook。
2. 在空间新建 Minutes 和 Agenda 两个页面。在 Minutes 输入正文，插入一张本地图像和一个表格。重新打开页面，图像和表格应仍可见。
3. 从桌面再打开一个 Docmost 窗口，进入同一工作区和同一页。在第一个窗口输入一句话，第二个窗口应自动出现；在第二个窗口继续输入，回到第一个窗口检查。
4. 在左侧页面树拖动 Agenda 调整位置，再打开空间核对顺序。建立页面满一分钟后继续编辑，等待保存。在右上角菜单打开 **Page history**，选择一个历史版本，继续编辑当前正文以作对照。点击 **Restore this version** 并确认，另一窗口也应更新到恢复后的内容。
5. 在正文里写入一个标题中没有的英文词，例如 `pomegranate`，等待协作保存后通过搜索查找该词，打开结果核对正文。

## 新功能与总管

上游这一版提供历史预览。迁移增加了页面内的历史恢复按钮，通过当前可编辑文档的协作事务恢复正文，并同步恢复标题。点击后需确认。启动页向辅助技术报告状态，编辑器保留上游的交互和可访问性语义。未声明独立的总管 action。

## 已知范围与开发工具

本版面向一台 Dopame OS 的多个窗口。第三方邮件服务、企业订阅功能和跨机器的公网部署不在项目卡的验收范围。开发工具使用 OpenAI Codex。

构建需要 Linux x86-64、Git、Docker、Node.js 22.23.5、Bun 和 acdev 1.2.3。运行 `bun install --frozen-lockfile`、`bash scripts/package-runtime.sh`、`acdev check --platform linux` 和 `acdev build`。打包后可用 `bash scripts/test-package.sh` 启动临时数据库，以两个独立 Chromium 会话测试真实协作、图片、表格、历史和搜索。可通过 `CHROME_BIN` 指定本机的 Chrome 程序。另在 Dopame 原生桌面用 acdev 打开同一文档的两个窗口，验证了双向编辑，以及上传图片、插入表格后在另一窗口显示。
