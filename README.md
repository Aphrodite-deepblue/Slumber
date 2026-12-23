<div align="center">

<img src="docs/images/logo.png" alt="Slumber Logo" width="84" height="84" />

# Slumber

**Modern, lightweight Windows 10/11 power, sleep & battery diagnostics.**

Built with **Rust + Tauri 2 + Native Win32 IOCTL** — fast, low-overhead, Windows 11 Fluent 2 aesthetic, **zero telemetry**.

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
  <img src="https://img.shields.io/badge/Installer-2.46%20MB-8b7cf6?style=flat-square" alt="2.46 MB Installer" />
  <img src="https://img.shields.io/badge/Telemetry-Zero-2ea043?style=flat-square" alt="Zero Telemetry" />
</p>

<p>
  <a href="https://github.com/Aphrodite-deepblue/Slumber/releases/latest"><strong>⬇️ Download Installer (Windows x64)</strong></a>
  &nbsp;·&nbsp;
  <a href="#features">✨ Features</a>
  &nbsp;·&nbsp;
  <a href="#why-slumber">🔍 Why Slumber</a>
  &nbsp;·&nbsp;
  <a href="#development">🛠️ Build from Source</a>
</p>

<br />

<!-- Automatically switches between dark & light screenshots based on your GitHub theme -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/overview-light.png" />
  <img src="docs/images/overview-dark.png" alt="Slumber Real-Time Power & Battery Overview" width="100%" />
</picture>

</div>

---

## Why Slumber?

Windows laptops hide rich hardware telemetry behind cryptic command-line utilities (`powercfg /sleepstudy`, `powercfg /batteryreport`, `powercfg /requests`) and raw XML event logs. When your laptop **drains 20% overnight in your backpack**, **refuses to turn off the display**, or **loses battery health**, diagnosing the root cause shouldn't feel like forensic archaeology.

| Pain Point | Native Windows Experience | With **Slumber** |
| :--- | :--- | :--- |
| **Overnight sleep drain & phantom wakes** | Manually run `powercfg /sleepstudy` and dig through raw HTML / Event Viewer XML | **Dual-mode S0ix & S3 engine**: interactive timeline, wake-duration breakdown, heatmapped drain rates & human-readable offender diagnosis |
| **Screen won't turn off / won't sleep** | Open Admin Terminal and repeatedly run `powercfg /requests` | **Power Requests Radar**: real-time 3s polling grouped by `DISPLAY`, `SYSTEM`, `AWAYMODE`, `EXECUTION` |
| **Real-time wattage & battery wear** | Not shown in Task Manager; `batteryreport` generates a flat table | **Native Win32 IOCTL telemetry** (<0.5 ms, near-0% CPU) + multi-year capacity & cycle degradation curves |
| **Admin elevation friction** | Commands silently fail or demand launching an elevated shell every time | **Graceful degradation**: instant launch in standard user mode + **one-click UAC restart** when admin telemetry is needed |

---

## Features

### 1. Real-Time Power & Battery Telemetry (`Overview`)
- Direct **Win32 `SetupAPI` + `IOCTL_BATTERY_QUERY_STATUS`** polling every 2 seconds with near-zero CPU overhead and zero console window flashing.
- Live charge/discharge wattage (**W**), terminal voltage (**V**), remaining / full-charge / design capacity (**mWh**), health percentage, cycle count, estimated time remaining / time to full, and active power scheme.
- Oscilloscope-style real-time power curve + unified KPI ribbon + right-hand diagnostic inspector.

---

### 2. Dual-Mode Sleep & Wake Diagnostics (`Modern Standby S0ix` + `Legacy S3`)
- Automatically detects system firmware capabilities via `powercfg /a` and adapts seamlessly:
  - **Modern Standby (`S0ix`)**: parses `powercfg /sleepstudy /xml` for DRIPS low-power residency, drain rates, and SW/HW Top Offenders.
  - **Traditional Sleep (`S3`)**: parses cross-language `wevtutil` `Power-Troubleshooter` & `Kernel-Power` XML logs, correlates battery drain segments, breaks down **BIOS / Driver resume latency**, and audits **wake-armed devices** (`powercfg /devicequery wake_armed`) & wake timers.
- Translates cryptic device & driver names (e.g. `USB Composite Device`, `Realtek PCIe GbE`, `MoUsoCoreWorker`) into clear explanations with actionable troubleshooting advice.
- Supports **importing external `sleepstudy-report.xml`** files for inspection on any machine.

<div align="center">
  <img src="docs/images/sleep-dark.png" alt="Slumber Sleep & Wake Diagnostics" width="96%" />
</div>

---

### 3. Multi-Year Battery Health & Degradation Trends (`Battery Health`)
- Parses `powercfg /batteryreport /xml` into a crisp hardware profile (Battery ID, manufacturer, chemistry, serial number, design vs. full-charge capacity, estimated runtime comparison).
- Interactive zoomable dual-axis chart tracking **full-charge capacity degradation vs. cycle count** across years of historical records, plus a 7-day charge trajectory highlighting **AC / DC / Suspend** states.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/battery-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/battery-light.png" />
  <img src="docs/images/battery-dark.png" alt="Slumber Battery Health Trends" width="96%" />
</picture>
</div>

---

### 4. Power Requests Radar (`Anti-Sleep / Anti-Screen-Off`)
- Categorizes active kernel power locks across `DISPLAY`, `SYSTEM`, `AWAYMODE`, and `EXECUTION` with live 3-second silent polling and instant filtering.
- Clearly indicates when administrator privileges are needed and offers a non-blocking one-click **Restart as Administrator (UAC)** button.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/requests-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/requests-light.png" />
  <img src="docs/images/requests-dark.png" alt="Slumber Power Requests Radar" width="96%" />
</picture>
</div>

---

## Installation

### Option 1: Download Prebuilt Installer (Recommended)
1. Go to the [**GitHub Releases**](https://github.com/Aphrodite-deepblue/Slumber/releases/latest) page.
2. Download `Slumber_0.1.0_x64-setup.exe` (or the `.msi` installer).
3. Run the installer — requires Windows 10/11 (WebView2 is built into Windows 11).

> **Note on Windows SmartScreen**: Since v0.1.0 is an unsigned open-source indie release, Windows Defender SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway**, or verify and compile from source below.

---

## Privacy & Security

- **100% Local**: Every query runs strictly on your machine against native Windows APIs and local system logs.
- **Zero Telemetry**: No analytics, no crash reporters, no background network calls, no ads.
- **No Kernel Drivers**: Uses standard documented Windows user-mode APIs (`SetupAPI`, `IOCTL_BATTERY_*`, `powercfg`, `wevtutil`).

---

## Architecture & Tech Stack

- **Desktop Shell**: [Tauri 2](https://v2.tauri.app/) (reuses system WebView2, ultra-small footprint, borderless Fluent 2 custom title bar)
- **Backend**: **Rust** (`windows` crate, `quick-xml`, `tokio`, `chrono`, `encoding_rs`)
- **Frontend**: **React 19 + TypeScript + Vite + Tailwind CSS v4 + ECharts + Lucide**

---

## Development

### Prerequisites
- Windows 10 / 11 (x64)
- [Node.js](https://nodejs.org/) (v20+ / v24 LTS)
- [Rust toolchain](https://rustup.rs/) (`stable-x86_64-pc-windows-msvc`)
- Visual Studio C++ Build Tools (Desktop development with C++)

### Run Locally
```powershell
git clone https://github.com/Aphrodite-deepblue/Slumber.git
cd Slumber

# Install frontend dependencies
npm install

# Start desktop dev mode (with HMR)
npm run tauri dev

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build production installer (.exe / .msi)
npm run tauri build
```

---

## Roadmap

- [x] **v0.1.0** — Real-time Win32 IOCTL battery telemetry, S0ix/S3 dual-mode sleep & wake diagnostics, Power Requests Radar, multi-year battery degradation charts, borderless dark/light Win11 UI
- [ ] **v0.2.0** — System tray live wattage indicator, one-click toggle to disable wake-armed devices, overnight abnormal drain toast notifications
- [ ] **v0.3.0** — Local read-only **MCP (Model Context Protocol)** server so local AI assistants can inspect sleep & battery health reports directly

---

## Acknowledgements

UI architecture and native Windows 11 craft inspired by [Ray-lea/Argus](https://github.com/Ray-lea/Argus).

## License

Released under the [MIT License](LICENSE).
