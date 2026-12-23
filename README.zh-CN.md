<div align="center">

<img src="docs/images/logo.png" alt="Slumber Logo" width="84" height="84" />

# Slumber

**现代、轻量、高颜值的 Windows 10/11 电源、睡眠与电池诊断工具。**

基于 **Rust + Tauri 2 + 原生 Win32 IOCTL** 构建 —— 启动秒开、极低占用、Windows 11 Fluent 2 精密桌面质感、**零遥测**。

[English](README.md) · [简体中文](README.zh-CN.md)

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
  <img src="https://img.shields.io/badge/安装包体积-2.46%20MB-8b7cf6?style=flat-square" alt="2.46 MB 安装包" />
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

Windows 笔记本底层其实藏着非常丰富的电源和电池数据，但使用体验一直极其割裂：
- 合盖放进背包后**半夜莫名唤醒、发烫掉电**，只能手敲 `powercfg /sleepstudy` 或去事件查看器翻晦涩的 XML；
- 电脑放在桌上**死活不自动息屏**，却找不到到底是哪个网页标签、音频流或驱动在作祟；
- 想看看**实时充放电瓦数（W）**和**历年电池健康衰减曲线**，任务管理器压根不显示，`batteryreport` 生成的又是满屏枯燥表格。

**Slumber** 将这些分散的系统能力整合为一个启动秒开、开箱即用的现代 Windows 11 原生桌面诊断工具：

| 日常痛点 | Windows 原生体验 | 使用 **Slumber** |
| :--- | :--- | :--- |
| **睡眠发烫掉电 / 莫名唤醒** | 手敲 `powercfg /sleepstudy`、翻事件查看器 XML | **S0ix / S3 双模自适应引擎**：高密度时间轴、热力耗电率、BIOS/驱动唤醒耗时拆解、唤醒元凶人话翻译与排查建议 |
| **电脑不自动息屏 / 不休眠** | 开管理员终端反复敲 `powercfg /requests` | **防息屏雷达**：按 `DISPLAY` / `SYSTEM` / `AWAYMODE` / `EXECUTION` 分类，每 3 秒静默自动扫描 |
| **实时功耗与电池损耗** | 任务管理器看不到瓦数，报告是静态表格 | **原生 Win32 IOCTL 采集**（<0.5 ms、近零 CPU 占用）+ 跨年满充容量与循环次数双轴缩放曲线 |
| **权限弹窗烦人** | 无权限直接报错退出 | **优雅权限降级**：平时标准权限秒开即用，仅在需要时提供**一键 UAC 管理员重启** |

---

## 核心功能

### 1. 实时电源与功耗遥测（总览）
- Rust 直接调用 Windows 原生 **`SetupAPI` + `IOCTL_BATTERY_QUERY_STATUS`**，每 2 秒静默采集一次，无黑框闪烁、近零 CPU 开销。
- 顶部一体化 KPI 遥测带呈现当前电量、**实时充放电功率（W）**、端电压（V）、电池健康度、循环次数、预估剩余/充满时长及当前电源计划。
- 示波器级正交网格实时功耗曲线 + 无边框硬件规格矩阵 + 右侧睡眠与防息屏速报检查器。

---

### 2. S0ix / S3 双模睡眠与唤醒诊断（睡眠与唤醒）
- 启动自动通过 `powercfg /a` 识别固件睡眠模式并无缝切换引擎：
  - **Modern Standby (`S0ix`) 笔记本**：解析 `powercfg /sleepstudy /xml`，呈现 DRIPS 深度待机占比、耗电速率与软硬件 Top Offenders；
  - **传统待机 (`S3`) 笔记本**：拉取跨语言 `wevtutil` 电源事件 XML（`Power-Troubleshooter` / `Kernel-Power`），自动关联电池报告睡眠耗电段、拆解 **BIOS / 驱动恢复耗时**，并列出全部具唤醒权限的外设（`wake_armed`）与唤醒定时器。
- 内置常见唤醒源中文词典（如 `USB Composite Device`、有线/无线网卡、`MoUsoCoreWorker` 更新任务等），给出直接可执行的排查建议。
- 支持**导入外部 `sleepstudy-report.xml`** 文件进行离线分析预览。

<div align="center">
  <img src="docs/images/sleep-dark.png" alt="Slumber 睡眠与唤醒诊断" width="96%" />
</div>

---

### 3. 历年电池健康与衰减趋势（电池健康）
- 毫秒级解析 `powercfg /batteryreport /xml`，生成完整的电池硬件档案（型号、制造商、电芯化学类型、序列号、设计容量 vs 当前满充容量、满充/设计预估续航对比）。
- 交互式可缩放双轴曲线展示**多年满充容量衰减与累计循环次数**，下方辅以近 7 天电量与 **AC 插电 / DC 电池 / Suspend 睡眠** 状态轨迹。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/battery-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/battery-light.png" />
  <img src="docs/images/battery-dark.png" alt="Slumber 电池健康趋势" width="96%" />
</picture>
</div>

---

### 4. 防息屏雷达（Power Requests）
- 分段过滤查看 `DISPLAY`（阻止息屏）、`SYSTEM`（阻止睡眠）、`AWAYMODE`、`EXECUTION` 全部活跃电源锁，精准定位阻止息屏的进程、音频流或驱动。
- 标准权限下优雅展示权限说明与通道速查表，点击右上角即可无阻塞触发 UAC 提权重启解锁实时扫描。

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/requests-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/requests-light.png" />
  <img src="docs/images/requests-dark.png" alt="Slumber 防息屏雷达" width="96%" />
</picture>
</div>

---

## 下载与安装

1. 前往 [**GitHub Releases**](https://github.com/Aphrodite-deepblue/Slumber/releases/latest) 页面；
2. 下载最新的 **`Slumber_0.1.0_x64-setup.exe`**（或 `.msi` 安装包）双击安装即可；
3. 支持 Windows 10 / 11 x64（复用系统自带 WebView2，安装包仅数 MB，内存占用极低）。

> **关于 Windows SmartScreen 提示**：由于开源个人项目暂未购买商业代码签名证书，首次运行安装包可能出现“Windows 已保护你的电脑”提示，点击 **更多信息 → 仍要运行** 即可，也可自行拉取下方源码本地编译。

---

## 隐私与安全承诺

- **100% 纯本地运行**：所有采集与解析均在你的电脑本地完成，绝不上传任何硬件或日志数据；
- **零遥测、零广告**：没有任何统计埋点、自动上报或后台联网请求；
- **零内核驱动**：全部调用微软公开文档化的用户态标准 API 与系统诊断接口，安全无蓝屏风险。

---

## 技术栈

- **桌面框架**：[Tauri 2](https://v2.tauri.app/)（无边框自定义 Win11 一体化标题栏，深浅色 Mica 质感自适应）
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

# 运行 Rust 单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 打包发布版安装程序 (.exe / .msi)
npm run tauri build
```

---

## 迭代路线图（Roadmap）

- [x] **v0.1.0** — Win32 原生 IOCTL 实时功耗监测、S0ix/S3 双模睡眠与唤醒分析、防息屏雷达、跨年电池衰减趋势、无边框深浅双色 Win11 UI
- [ ] **v0.2.0** — 系统托盘实时瓦数驻留、一键禁用外设唤醒权限、异常睡眠掉电自动桌面通知
- [ ] **v0.3.0** — 本地只读 **MCP (Model Context Protocol)** 服务接口，让本机 AI 助手直接读取电源与睡眠报告协助排错

---

## 致谢与协议

界面设计语言与原生桌面质感致敬优秀开源项目 [Ray-lea/Argus](https://github.com/Ray-lea/Argus)。

本项目基于 [MIT License](LICENSE) 开源。
