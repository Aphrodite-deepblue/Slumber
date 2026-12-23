<div align="center">

<img src="docs/images/logo.png" alt="Slumber Logo" width="84" height="84" />

# Slumber

**现代、轻量、全品牌通用的 Windows 10/11 笔记本续航增强、睡眠治理与电源自动化中枢。**

基于 **Rust + Tauri 2 + 原生 Win32 API** 构建 —— 查出唤醒元凶并**一键治好**、**插拔电自动切刷新率与电源计划**、**系统托盘实时瓦数驻留**、**免提权 Keep Awake**，安装包仅 **2.94 MB**、**零内核驱动**、**零遥测**。

**简体中文** &nbsp;|&nbsp; [English](README.en.md)

<p>
  <a href="https://github.com/Aphrodite-deepblue/Slumber/releases/latest">
    <img src="https://img.shields.io/github/v/release/Aphrodite-deepblue/Slumber?style=flat-square&color=0067c0&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/Aphrodite-deepblue/Slumber/releases">
    <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078d4?style=flat-square" alt="Windows 10/11" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-3ecf8e?style=flat-square" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Built%20with-Rust%20%2B%20Tauri%202-f74c00?style=flat-square" alt="Rust + Tauri 2" />
  <img src="https://img.shields.io/badge/安装包体积-2.94%20MB-8b7cf6?style=flat-square" alt="2.94 MB 安装包" />
  <img src="https://img.shields.io/badge/Telemetry-零遥测-2ea043?style=flat-square" alt="Zero Telemetry" />
</p>

<p>
  <a href="https://github.com/Aphrodite-deepblue/Slumber/releases/latest"><strong>⬇️ 下载 Windows 安装包 (x64)</strong></a>
  &nbsp;·&nbsp;
  <a href="#核心功能">✨ 核心功能</a>
  &nbsp;·&nbsp;
  <a href="#为什么需要-slumber">🔍 解决什么痛点</a>
  &nbsp;·&nbsp;
  <a href="#本地开发与构建">🛠️ 从源码构建</a>
</p>

<br />

<!-- 根据你的 GitHub 深色 / 浅色主题自动切换对应截图 -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/overview-light.png" />
  <img src="docs/images/overview-dark.png" alt="Slumber 实时电源与功耗总览" width="100%" />
</picture>

</div>

---

## 为什么需要 Slumber？

Windows 笔记本用户长期被几类极其割裂的电源痛点折磨：
- **合盖放进背包变“暖手宝”**：现代待机（S0ix）联网保活、USB 鼠标/网卡幽灵唤醒、半夜定时更新诈尸，查完日志还得自己翻设备管理器、改注册表、敲一堆 `powercfg`；
- **非特定品牌本缺少“拔电自动省电套装”**：想实现“拔电自动降 60Hz + 关 CPU 睿频 + 切省电方案、插电恢复高刷全血性能”，全网教程还在教人拼凑 4 个小软件 + 写 `.bat` 任务计划；
- **防息屏与临时常亮割裂**：看到流氓进程阻止息屏没法一键忽略；挂下载/编译想临时保持常亮，又得另装几百 MB 的工具；
- **看不到实时充放电瓦数**：插上氮化镓充电头不知道实际充了多少 W、有没有边充边掉电。

**Slumber v0.2.0** 将「诊断 + 治理 + 自动化 + 托盘常驻」融为一体，不限笔记本品牌，开箱即用：

| 高频痛点 | Windows 原生 / 拼凑体验 | 使用 **Slumber** |
| :--- | :--- | :--- |
| **背包发烫 / 幽灵唤醒掉电** | 手敲 `powercfg`、翻设备管理器、手改隐藏注册表 | **睡眠医生 + 外设唤醒开关**：一键应用「防背包发烫方案」（含原始值自动备份与一键还原）、外设列表就地开关禁唤醒、醒来异常掉电主动弹窗告警 |
| **拔电自动 60Hz + 控睿频** | 拼凑 `QRes` + 任务计划 + `PowerSettingsExplorer` | **全品牌自动省电引擎**：Win32 原生无黑框切刷新率（支持全屏游戏防误切）、7 档 CPU 睿频 AC/DC 独立控制、插拔电自动切电源计划 |
| **流氓防息屏 & 挂机常亮** | 手敲 `powercfg /requestsoverride`，另装常亮工具 | **防息屏雷达 + 免提权 Keep Awake**：一键忽略/撤销顽固电源锁；内置定时 / 拔电自停 / **跟踪进程退出自动恢复休眠** |
| **托盘看瓦数 & 充电功率告警** | 任务管理器看不到瓦数，不知道氮化镓是否掉电 | **动态数字托盘图标 + 实时瓦数悬停**：右键一键切 60Hz/最高刷/常亮；插电净放电自动提醒「充电器功率不足」 |

---

## 核心功能

### 1. 插拔电自动省电与 CPU 睿频控制（自动省电）
- **屏幕刷新率自动联动**：Rust 直接调用 Win32 `EnumDisplaySettingsW` / `ChangeDisplaySettingsExW`，**无需管理员权限、零黑框闪烁**；拔电自动降 `60Hz`、插电恢复最高刷（如 `120Hz` / `144Hz` / `165Hz` / `180Hz` / `240Hz`），内置**全屏应用/游戏防误切保护**。
- **CPU 睿频（`PERFBOOSTMODE`）7 档独立配置**：分别调整插电（AC）与电池（DC）下的睿频策略（如拔电设为 `0 · 已禁用` 或 `3 · 高效率` 立降温度与风扇噪音），首次修改前**自动备份原始策略**。
- **电源计划插拔电自动联动 & 一键切换**：跨中英文识别系统全部电源方案，支持拔电自动切安静/省电方案、插电恢复高性能方案。
- **主动异常桌面通知 & 轻常驻守护**：支持睡眠异常掉电阈值提醒、边充边掉电提醒、开机静默自启（免提权 `HKCU\...\Run`）与关闭隐藏到托盘。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/automation-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/automation-light.png" />
  <img src="docs/images/automation-dark.png" alt="Slumber 自动省电与刷新率联动" width="96%" />
</picture>
</div>

---

### 2. S0ix / S3 双模睡眠诊断 + 睡眠医生 + 外设唤醒控制（睡眠与唤醒）
- **双模自适应诊断引擎**：自动识别 **Modern Standby (`S0ix`)** 与 **传统待机 (`S3`)**，呈现高密度会话时间轴、耗电速率热力底色、DRIPS 占比、BIOS/驱动唤醒耗时拆解与常见唤醒源中文翻译；支持导入外部 `sleepstudy-report.xml`。
- **就地开关「唤醒外设」**：合并 `wake_programmable` 与 `wake_armed` 列表，直接在界面开关 `powercfg /devicedisablewake` / `/deviceenablewake`，彻底告别设备管理器。
- **「睡眠医生」一键防背包发烫**：集中可视化控制 **待机网络连接性**、**睡眠后自动转休眠（含一键开启 S4 休眠）**、**唤醒定时器** 与 **合盖动作**；支持**一键应用防背包发烫方案**，并在首次写入前自动快照备份至 `%APPDATA%\Slumber\policy_backup.json`，随时**一键无损恢复默认**。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sleep-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/sleep-light.png" />
  <img src="docs/images/sleep-dark.png" alt="Slumber 睡眠诊断、外设唤醒控制与睡眠医生" width="96%" />
</picture>
</div>

---

### 3. 防息屏雷达 + 免提权 Keep Awake 临时常亮（防息屏雷达）
- **Keep Awake 临时常亮（完全免管理员权限）**：采用独立 Win32 `SetThreadExecutionState` 守护线程，支持 **无限期 / 30 分钟 / 1 小时 / 2 小时 / 直到指定进程退出** 5 种模式，支持「同时阻止息屏」与「拔电自动停止」开关，底部状态栏实时显示倒计时。
- **活跃电源锁扫描与一键忽略**：每 3 秒扫描 `DISPLAY` / `SYSTEM` / `AWAYMODE` / `EXECUTION` 四大内核通道，支持点击「忽略此锁」写入 `powercfg /requestsoverride`，并可在「已忽略规则」视图中随时一键撤销。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/requests-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/requests-light.png" />
  <img src="docs/images/requests-dark.png" alt="Slumber 防息屏雷达与 Keep Awake 临时常亮" width="96%" />
</picture>
</div>

---

### 4. 实时功耗遥测、动态托盘与历年电池健康（总览 & 电池健康）
- **原生 Win32 IOCTL 实时功耗**：每 2 秒静默采集电量、充放电功率（W）、端电压（V）、循环次数与预估续航；右侧内置快捷控制栏，一键切刷或开启 30 分钟常亮。
- **动态数字系统托盘**：32×32 高清像素电量图标 + 底部充放电状态色条，悬停查看实时瓦数（如 `+63.5W 充电中` / `-9.8W 放电中`），右键菜单随时快捷切换刷新率、Keep Awake 与开机自启。
- **多年电池健康与衰减曲线**：毫秒解析 `batteryreport`，交互式双轴缩放展示历年满充容量衰减与循环次数，下方呈现近 7 天 **AC / DC / Suspend** 电量状态轨。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/battery-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/battery-light.png" />
  <img src="docs/images/battery-dark.png" alt="Slumber 电池健康趋势" width="96%" />
</picture>
</div>

---

## 下载与安装

1. 前往 [**GitHub Releases**](https://github.com/Aphrodite-deepblue/Slumber/releases/latest) 页面；
2. 下载最新的 **`Slumber_0.2.0_x64-setup.exe`**（2.94 MB NSIS 安装包）、**`.msi`** 安装包，或免安装 **`Slumber_0.2.0_x64_portable.exe`** 便携单文件；
3. 支持 Windows 10 / 11 x64（复用系统自带 WebView2，体积极小、常驻内存占用极低）。

> **关于 Windows SmartScreen 提示**：开源个人项目暂未购买商业代码签名证书，首次运行安装包若弹出“Windows 已保护你的电脑”，点击 **更多信息 → 仍要运行** 即可，或自行拉取源码本地编译。

---

## 隐私与安全承诺

- **100% 纯本地运行**：所有采集、策略配置与自动化守护均在本地完成，绝不上传任何硬件或使用数据；
- **零遥测、零广告**：无统计埋点、无后台联网请求；
- **零内核驱动 & 自动备份可回滚**：100% 调用微软公开文档化的用户态标准 API 与 `powercfg` 接口，修改系统电源策略前自动留存原始快照，支持一键无损恢复默认，无蓝屏风险。

---

## 技术栈

- **桌面框架**：[Tauri 2](https://v2.tauri.app/)（无边框自定义 Win11 一体化标题栏、原生系统托盘、Windows 桌面通知、深浅色 Mica 质感自适应）
- **后端**：**Rust**（`windows` crate、`quick-xml`、`tokio`、`chrono`、`encoding_rs`）
- **前端**：**React 19 + TypeScript + Vite + Tailwind CSS v4 + ECharts + Lucide**

---

## 本地开发与构建

```powershell
git clone https://github.com/Aphrodite-deepblue/Slumber.git
cd Slumber

# 安装前端依赖
npm install

# 启动本地开发窗口
npm run tauri dev

# 运行 Rust 单元测试（30 项核心测试）
cargo test --manifest-path src-tauri/Cargo.toml

# 打包发布版安装程序 (.exe / .msi)
npm run tauri build
```

---

## 迭代路线图（Roadmap）

- [x] **v0.1.0** — Win32 原生 IOCTL 实时功耗监测、S0ix/S3 双模睡眠与唤醒分析、防息屏雷达、跨年电池衰减趋势、无边框深浅双色 Win11 UI
- [x] **v0.2.0** — 睡眠医生（一键防背包发烫 + 自动备份还原）、外设唤醒权限就地开关、插拔电自动切刷新率与电源计划、CPU 睿频 7 档控制、免提权 Keep Awake（含进程跟踪）、电源锁一键忽略/撤销、动态瓦数系统托盘与异常掉电桌面通知
- [ ] **v0.3.0** — Win11 后台进程 EcoQoS 效率模式节流、隐藏电源参数实验室（现代开源版 PowerSettingsExplorer）、按应用自动切换性能场景、本地只读 **MCP** 接口

---

## 致谢与协议

界面设计语言与原生桌面质感致敬优秀开源项目 [Ray-lea/Argus](https://github.com/Ray-lea/Argus)。

本项目基于 [MIT License](LICENSE) 开源。
