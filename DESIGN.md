# Slumber — Windows 现代电源、睡眠与电池诊断工具

> 一款面向 Windows 10/11（尤其是笔记本电脑）的现代、轻量、高颜值电源与睡眠诊断桌面工具。  
> 设计理念参考开源项目 [Ray-lea/Argus](https://github.com/Ray-lea/Argus)：**高性能、低占用、Win11 原生质感、零遥测、把晦涩的系统诊断数据可视化并翻译成人话。**

---

## 1. 背景与定位

Windows 原生提供了极其丰富的电源和电池底层数据，但使用体验非常割裂且反人类：
- `powercfg /sleepstudy` 和 `powercfg /batteryreport` 只能手动敲命令，生成晦涩难懂的原始 HTML。
- 笔记本合盖放进背包后经常因为 **Modern Standby（现代待机）** 莫名唤醒、发烫掉电，普通用户根本找不到元凶。
- 电脑放在桌上不自动息屏，很难一眼看出是哪个软件或设备阻止了系统进入空闲状态。

**Slumber** 将这些分散的系统能力整合为一个启动秒开、开箱即用的现代桌面应用。

---

## 2. 技术栈

- **桌面框架**：**Tauri 2**（复用系统原生 WebView2，安装包约 4~8 MB，内存占用极低）
- **后端**：**Rust**
  - `windows` crate：调用原生电源、电池、事件日志 API
  - `quick-xml` / `serde`：毫秒级解析 `powercfg` 生成的结构化 XML 报告
  - `tokio`：异步采集与定时刷新
- **前端**：**React + TypeScript + Vite**
  - 样式：**Tailwind CSS**（支持 Win11 深色/浅色主题自适应，极简现代卡片设计）
  - 图表：**ECharts**（睡眠时间轴、电池容量衰减曲线、实时功耗折线）
  - 图标：**Lucide React**

---

## 3. 本机环境现状（截至建项时）

- **设备类型**：Windows 笔记本（可直接使用真实电池与 Modern Standby 数据开发测试）
- **已安装**：
  - Git `2.45.1`
  - Node.js `v24.15.0`（注：在 PowerShell 中直接调用 `npm` 可能受执行策略限制，可优先使用 `npm.cmd` 或调整当前用户执行策略）
- **待安装（第一步任务）**：
  - Rust 工具链：`winget install -e --id Rustlang.Rustup`
  - Visual Studio C++ Build Tools（桌面 C++ 开发工作负载，供 Rust MSVC 链接器使用）

---

## 4. MVP 功能范围（v0.1 四大核心页面）

### 页面 1：总览仪表盘（Overview）
- **实时电源与电池状态**：当前电量（%）、充电/放电状态、**实时充放电功率（W）**、电压（V）、设计容量 / 满充容量 / 当前剩余容量（mWh）、**电池健康度（%）**、循环次数。
- **实时功耗曲线**：近几分钟的充放电功率实时波动小折线图。
- **异常速报卡片**：
  - 最近一次睡眠时长、耗电量、每小时耗电率（%/h）以及是否发生异常唤醒；
  - 当前是否有活跃的防息屏/电源锁（Power Requests）。

### 页面 2：睡眠与唤醒诊断（Sleep Study）—— 核心亮点（S0ix / S3 双模自适应）
- **双模自动检测**：启动时调用 `powercfg /a` 自动识别当前设备支持 **Modern Standby (S0 低电量待机)** 还是 **传统待机 (S3)**，并自动切换对应解析策略。
- **数据源**：
  - **S0ix (Modern Standby) 模式**：`powercfg /sleepstudy /xml` + Windows 电源事件日志（`Kernel-Power` / `Power-Troubleshooter`）。
  - **S3 (传统睡眠) 模式**：Windows 电源事件日志（`Kernel-Power` Event 42/107、`Power-Troubleshooter` Event 1 含精确睡眠/唤醒时间与 Wake Source）+ `powercfg /batteryreport /xml` 睡眠耗电段 + `powercfg /devicequery wake_armed`（具唤醒权限的外设）+ `powercfg /waketimers`。
- **核心视图**：
  - **睡眠会话时间轴**：直观展示近期每次睡眠/现代待机的持续时间、入睡原因、掉电量、耗电速率（%/h）、（S0ix 下）深度低功耗（DRIPS）占比；
  - **唤醒元凶排行（Top Offenders）**：列出在睡眠期间导致高耗电或唤醒设备的硬件外设、驱动、进程与定时任务，并映射为易懂的中文说明与排查建议；
  - **S0ix XML 导入预览**：支持在 S3 设备上导入外部 `sleepstudy-report.xml` 进行分析与调试。

### 页面 3：防息屏雷达（Power Requests）
- **数据源**：`powercfg /requests`。
- **核心视图**：
  - 分类展示 `DISPLAY`（阻止息屏）、`SYSTEM`（阻止睡眠）、`AWAYMODE`、`EXECUTION` 下的全部活跃电源锁；
  - 标明具体进程、驱动或音频流，支持手动/自动轮询刷新，快速定位“为什么电脑不自动黑屏”。

### 页面 4：电池健康与趋势（Battery Health）
- **数据源**：`powercfg /batteryreport /xml`。
- **核心视图**：
  - 电池硬件档案（名称、厂商、化学类型、序列号、设计容量、当前满充容量、健康度、循环次数）；
  - **容量衰减趋势图**：设计容量 vs 历史满充容量变化折线；
  - **近 3~7 天电量使用曲线**与历史续航估算。

---

## 5. 权限与降级体验设计

Windows 电源诊断命令有不同的权限要求，产品必须做到**普通权限可用、管理员权限全开**：
- **无需管理员权限**：实时电池信息（Win32/WMI）、`powercfg /batteryreport /xml`、部分系统电源事件。
- **需要管理员权限**：`powercfg /sleepstudy /xml`、`powercfg /requests`。
- **优雅降级**：若当前以普通权限启动，总览与电池健康页正常展示完整数据；在「睡眠诊断」和「防息屏雷达」页显示清晰提示，并提供**“以管理员身份重启 Slumber”**一键按钮（触发 UAC 提权重启）。

---

## 6. 后续版本规划（v1.1+，MVP 完成后迭代）

- **系统托盘轻量驻留**：托盘图标/悬浮提示实时显示当前充放电瓦数（W）与电量。
- **睡眠掉电自动提醒**：唤醒后若检测到本次睡眠每小时耗电超过阈值，主动弹出系统通知并定位元凶。
- **本地只读 MCP Server**（借鉴 Argus）：提供标准 MCP 工具接口，让本机 AI 助手直接查询电源状态、睡眠报告与防息屏记录来协助排查问题。

---

## 7. 下一步执行路线（在新工作区按此顺序推进）

1. **安装编译环境**：通过 WinGet 安装 Rust（`Rustlang.Rustup`）与 VS C++ Build Tools，验证 `rustc`、`cargo`、`cl.exe` 可用。
2. **探查真机数据**：在当前笔记本上分别运行测试 `powercfg /batteryreport /xml`、`powercfg /sleepstudy /xml`、`powercfg /requests`，确认真实 XML schema 与字段格式。
3. **初始化项目骨架**：在 `K:\Slumber` 初始化 Tauri 2 + React + TypeScript + Tailwind CSS + ECharts 项目并确保 `npm.cmd run tauri dev` 成功跑起空白窗口。
4. **开发 Rust 后端采集与解析模块**：按模块实现 `battery.rs`、`sleepstudy.rs`、`requests.rs`、`elevation.rs`，暴露 Tauri Commands。
5. **开发前端 4 大页面**：实现侧边栏导航、深浅色 Win11 视觉风格与真实数据可视化。
6. **联调与打包**：真机验证全部页面（含提权流程），打出 Release 安装包测试体积与内存占用。
