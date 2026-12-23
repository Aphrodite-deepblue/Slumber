# Slumber

一款面向 Windows 10/11（尤其是笔记本电脑）的现代、轻量、高颜值电源、睡眠（Modern Standby / S3）与电池诊断桌面工具。

> 设计理念参考 [Ray-lea/Argus](https://github.com/Ray-lea/Argus)：高性能、低内存占用、Win11 现代原生质感、零遥测，把晦涩的系统电源诊断数据可视化并翻译成人话。

## 核心规划（MVP v0.1）

- **总览仪表盘（Overview）**：实时电量、充放电状态、实时功率（W）、电压、电池健康度、循环次数与异常速报。
- **睡眠与唤醒诊断（Sleep Study）**：支持 **Modern Standby (S0ix) 与传统待机 (S3) 双模自适应**，可视化睡眠时间轴、待机掉电速率与唤醒元凶排行（Top Offenders）。
- **防息屏雷达（Power Requests）**：实时监测 `powercfg /requests`，一眼定位阻止系统息屏或睡眠的进程、音频流与外设。
- **电池健康与趋势（Battery Health）**：解析 `powercfg /batteryreport /xml`，绘制电池容量衰减曲线与近期充放电趋势。

## 技术栈

- **桌面框架**：Tauri 2（WebView2，轻量低占用）
- **后端**：Rust + `quick-xml` + `tokio` + Windows 原生电源/WMI/事件日志数据采集
- **前端**：React 19 + TypeScript + Vite + Tailwind CSS v4 + ECharts

## 本地开发

```powershell
# 安装前端依赖
npm.cmd install

# 启动开发环境
npm.cmd run tauri dev

# 构建发布版
npm.cmd run tauri build
```

更多详细架构与开发路线见 [DESIGN.md](./DESIGN.md)。
