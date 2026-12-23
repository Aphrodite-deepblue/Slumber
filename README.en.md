<div align="center">

<img src="docs/images/logo.png" alt="Slumber Logo" width="84" height="84" />

# Slumber

**Modern, lightweight, cross-brand Windows 10/11 laptop power automation, sleep remediation & battery diagnostics.**

Built with **Rust + Tauri 2 + Native Win32 APIs** — diagnose & **fix** Modern Standby drain in one click, **auto-switch refresh rate & power scheme on AC/DC**, live wattage system tray, and no-admin **Keep Awake** — all in a **2.94 MB** installer with **zero kernel drivers** and **zero telemetry**.

[简体中文](README.md) &nbsp;|&nbsp; **English**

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
  <img src="https://img.shields.io/badge/Installer-2.94%20MB-8b7cf6?style=flat-square" alt="2.94 MB Installer" />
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

Windows laptop owners have long dealt with fragmented power management:
- **Laptops baking in backpacks**: Modern Standby (S0ix) network wakes, USB mouse/NIC phantom wakes, and overnight update timers — leaving you digging through Device Manager, registry keys, and `powercfg` commands.
- **No universal "unplug to save battery" engine**: While ASUS has G-Helper and Legion has LLT, owners of ThinkPad, Dell XPS, HP, Surface, Razer, Framework, and other laptops still stitch together `QRes` + Task Scheduler + batch scripts just to drop to 60Hz and tame CPU Turbo Boost on battery.
- **Disconnected anti-sleep & Keep Awake tools**: Finding stubborn wake locks requires CLI commands, ignoring them requires `powercfg /requestsoverride`, and staying awake during downloads/builds means installing another heavy utility.

**Slumber v0.2.0** unifies diagnostics, one-click remediation, AC/DC power automation, and live system tray telemetry in a single native 2.94 MB app that works on **any Windows 10/11 laptop**:

| Everyday Pain Point | Native Windows / DIY Workaround | With **Slumber** |
| :--- | :--- | :--- |
| **Backpack overheating & phantom wakes** | Run `powercfg`, hunt through Device Manager & hidden registry keys | **Sleep Doctor + Wake Device Toggles**: one-click anti-overheating preset (with automatic backup & restore), inline device wake toggles, and wake-up drain Toast alerts |
| **Auto 60Hz + CPU Boost on battery** | Glue together `QRes`, Task Scheduler & `PowerSettingsExplorer` | **Universal AC/DC Automation**: flicker-free native Win32 refresh-rate switching (with fullscreen game guard), 7-mode CPU Boost AC/DC controls, and auto power-scheme switching |
| **Stubborn wake locks & Keep Awake** | Manual `powercfg /requestsoverride` + separate Awake apps | **Power Requests Radar + No-Admin Keep Awake**: one-click ignore/revoke overrides + timed / stop-on-battery / **until-process-exits** Keep Awake |
| **Live wattage & weak charger alerts** | Task Manager hides wattage; no warning when draining on AC | **Dynamic Tray Icon + Live Wattage Tooltip**: right-click quick switches (60Hz/MaxHz/Keep Awake) + underpowered charger alerts |

---

## Features

### 1. Universal AC/DC Power Automation & CPU Turbo Boost (`Automation`)
- **Auto Refresh-Rate Switching**: Direct Win32 `EnumDisplaySettingsW` / `ChangeDisplaySettingsExW` — **no admin required, zero console flash**. Automatically drops to `60Hz` on battery and restores max Hz (`120Hz` / `144Hz` / `165Hz` / `180Hz` / `240Hz`) on AC, with a built-in **fullscreen app/game guard**.
- **7-Mode CPU Turbo Boost (`PERFBOOSTMODE`)**: Independently configure AC and DC boost behavior (e.g., `Disabled` or `Efficient Enabled` on battery to cut heat and fan noise), with automatic original-value backup before first edit.
- **AC/DC Power Scheme Automation & Quick Switcher**: Detects all system power schemes across locales and switches automatically on plug/unplug.
- **Proactive Alerts & Tray Residency**: Configurable sleep-drain threshold alerts, underpowered charger alerts, non-elevated HKCU autostart, start-minimized, and close-to-tray.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/automation-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/automation-light.png" />
  <img src="docs/images/automation-dark.png" alt="Slumber AC/DC Automation & Refresh Rate Control" width="96%" />
</picture>
</div>

---

### 2. Dual-Mode Sleep Diagnostics + Sleep Doctor + Wake Device Toggles (`Sleep & Wake`)
- **Adaptive S0ix & S3 Engine**: Auto-detects Modern Standby (`S0ix`) vs. Traditional Sleep (`S3`), displaying a high-density session timeline, heatmapped drain rates, DRIPS residency, BIOS/driver resume breakdown, human-readable offender dictionary, and offline `sleepstudy-report.xml` import.
- **Inline Wake-Armed Device Toggles**: Merges `wake_programmable` and `wake_armed` hardware devices with one-click `devicedisablewake` / `deviceenablewake` switches.
- **Sleep Doctor Remediation**: Visual AC/DC controls for **Standby Network Connectivity**, **Hibernate After Sleep** (including one-click S4 Hibernate enable), **Wake Timers**, and **Lid Close Action**, plus a **one-click Anti-Overheating Preset** backed by `%APPDATA%\Slumber\policy_backup.json` for lossless one-click restore.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/sleep-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/sleep-light.png" />
  <img src="docs/images/sleep-dark.png" alt="Slumber Sleep Diagnostics, Wake Devices & Sleep Doctor" width="96%" />
</picture>
</div>

---

### 3. Power Requests Radar + No-Admin Keep Awake (`Power Requests`)
- **Keep Awake (No Admin Needed)**: Powered by a dedicated Win32 `SetThreadExecutionState` worker thread with **Indefinite / 30m / 1h / 2h / Until Process Exits** modes, optional display-on lock, stop-on-battery protection, and a live footer countdown.
- **Live Kernel Wake Locks & Overrides**: Polls `DISPLAY`, `SYSTEM`, `AWAYMODE`, and `EXECUTION` locks every 3 seconds with one-click `powercfg /requestsoverride` ignore rules and a dedicated Overrides tab to revoke anytime.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/requests-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/requests-light.png" />
  <img src="docs/images/requests-dark.png" alt="Slumber Power Requests Radar & Keep Awake" width="96%" />
</picture>
</div>

---

### 4. Real-Time Wattage Telemetry, Dynamic Tray & Multi-Year Battery Health
- **Native Win32 IOCTL Telemetry**: 2-second silent polling for wattage (**W**), voltage (**V**), capacity (**mWh**), cycle count, and ETA, paired with right-hand quick controls for Hz & Keep Awake.
- **Dynamic System Tray Icon**: Crisp 32×32 numeric percentage icon with status bar, live wattage hover tooltip (`+63.5W Charging` / `-9.8W Discharging`), and right-click quick menu.
- **Multi-Year Battery Degradation**: Fast `batteryreport` XML parser with zoomable dual-axis capacity vs. cycle curves and 7-day **AC / DC / Suspend** charge trajectories.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/battery-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/images/battery-light.png" />
  <img src="docs/images/battery-dark.png" alt="Slumber Battery Health Trends" width="96%" />
</picture>
</div>

---

## Installation

1. Go to [**GitHub Releases**](https://github.com/Aphrodite-deepblue/Slumber/releases/latest).
2. Download **`Slumber_0.2.0_x64-setup.exe`** (2.94 MB NSIS installer), the **`.msi`** installer, or the standalone **`Slumber_0.2.0_x64_portable.exe`**.
3. Requires Windows 10 / 11 x64 (reuses built-in WebView2 for ultra-low footprint).

> **Note on Windows SmartScreen**: As an unsigned open-source indie release, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway**, or verify and build from source below.

---

## Privacy & Security

- **100% Local**: Every query, policy tweak, and automation rule runs locally on your machine.
- **Zero Telemetry**: No analytics, no crash reporters, no background network calls, no ads.
- **No Kernel Drivers & Lossless Rollback**: Strictly uses documented Windows user-mode APIs (`SetupAPI`, `IOCTL_BATTERY_*`, `ChangeDisplaySettingsExW`, `SetThreadExecutionState`, `powercfg`, `wevtutil`), with automatic pre-edit policy backup and one-click restore.

---

## Tech Stack

- **Desktop Shell**: [Tauri 2](https://v2.tauri.app/) (borderless Fluent 2 title bar, dynamic system tray, native Windows Toast notifications, dark/light Mica surfaces)
- **Backend**: **Rust** (`windows` crate, `quick-xml`, `tokio`, `chrono`, `encoding_rs`)
- **Frontend**: **React 19 + TypeScript + Vite + Tailwind CSS v4 + ECharts + Lucide**

---

## Development

```powershell
git clone https://github.com/Aphrodite-deepblue/Slumber.git
cd Slumber

# Install frontend dependencies
npm install

# Start desktop dev mode (with HMR)
npm run tauri dev

# Run Rust unit tests (30 tests)
cargo test --manifest-path src-tauri/Cargo.toml

# Build production installers (.exe / .msi)
npm run tauri build
```

---

## Roadmap

- [x] **v0.1.0** — Real-time Win32 IOCTL battery telemetry, S0ix/S3 dual-mode sleep & wake diagnostics, Power Requests Radar, multi-year battery degradation charts, borderless dark/light Win11 UI
- [x] **v0.2.0** — Sleep Doctor (anti-overheating preset + backup/restore), inline wake-armed device toggles, AC/DC auto refresh-rate & power-scheme automation, 7-mode CPU Turbo Boost controls, no-admin Keep Awake (with process tracking), power-request overrides, dynamic wattage tray & abnormal sleep-drain alerts
- [ ] **v0.3.0** — Win11 background EcoQoS efficiency throttling, Hidden Power Settings Lab (modern open-source PowerSettingsExplorer), per-app performance profiles, local read-only **MCP** server

---

## Acknowledgements & License

UI architecture and native Windows 11 craft inspired by [Ray-lea/Argus](https://github.com/Ray-lea/Argus).

Released under the [MIT License](LICENSE).
