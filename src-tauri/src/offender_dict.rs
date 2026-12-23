use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct TranslatedOffender {
    pub raw_name: String,
    pub friendly_name: String,
    pub category: String,
    pub advice: String,
}

fn make_translated(
    raw_name: &str,
    friendly_name: &str,
    category: &str,
    advice: &str,
) -> TranslatedOffender {
    TranslatedOffender {
        raw_name: raw_name.trim().to_string(),
        friendly_name: friendly_name.to_string(),
        category: category.to_string(),
        advice: advice.to_string(),
    }
}

/// Translate Windows Power-Troubleshooter Event ID 1 `WakeSourceType` and `WakeSourceText`
/// into user-friendly Chinese descriptions and actionable advice.
pub fn translate_wake_source(source_type: u32, raw_text: &str) -> TranslatedOffender {
    let trimmed = raw_text.trim();

    match source_type {
        1 => make_translated(
            if trimmed.is_empty() {
                "Power Button"
            } else {
                trimmed
            },
            "电源键唤醒",
            "user",
            "由手动按下电源键触发，属于正常用户操作。",
        ),
        2 => make_translated(
            if trimmed.is_empty() {
                "Sleep Button"
            } else {
                trimmed
            },
            "睡眠快捷键唤醒",
            "user",
            "由键盘睡眠快捷键触发，属于正常用户操作。",
        ),
        3 => make_translated(
            if trimmed.is_empty() {
                "ACPI Lid"
            } else {
                trimmed
            },
            "打开屏幕盖唤醒",
            "user",
            "由掀开笔记本屏幕盖触发，属于正常操作；若合盖时误触发请检查磁吸传感器。",
        ),
        4 => make_translated(
            if trimmed.is_empty() {
                "S4 Doze to Hibernate"
            } else {
                trimmed
            },
            "深度休眠转换（Doze to Hibernate）",
            "system",
            "系统在长时间待机后自动切换至休眠以节省电量，属正常省电策略。",
        ),
        5 => {
            if trimmed.is_empty() {
                make_translated(
                    "Device",
                    "未知硬件外设唤醒",
                    "hardware",
                    "可在“设备管理器”中检查外设的“电源管理”选项卡，取消勾选“允许此设备唤醒计算机”。",
                )
            } else {
                translate_offender_name(trimmed)
            }
        }
        6 => {
            if trimmed.is_empty() {
                make_translated(
                    "Wake Timer",
                    "系统唤醒定时器（Wake Timer）",
                    "timer",
                    "可在“控制面板 → 电源选项 → 高级电源设置 → 睡眠 → 允许使用唤醒定时器”中将其设为“禁用”。",
                )
            } else {
                let mut t = translate_offender_name(trimmed);
                if t.category == "other" {
                    t.friendly_name = format!("定时任务唤醒（{}）", trimmed);
                    t.category = "timer".to_string();
                    t.advice = "系统或应用注册的定时唤醒任务；可在任务计划程序取消“唤醒计算机运行此任务”，或在电源选项中禁用唤醒定时器。".to_string();
                }
                t
            }
        }
        7 => make_translated(
            if trimmed.is_empty() {
                "Fixed Feature / Power Button"
            } else {
                trimmed
            },
            "硬件电源开关/固定功能键唤醒",
            "user",
            "由电源按键或主板固定功能事件触发，通常为正常操作。",
        ),
        8 => make_translated(
            if trimmed.is_empty() {
                "Wake on LAN"
            } else {
                trimmed
            },
            "网络唤醒（Wake on LAN）",
            "network",
            "有线或无线网卡收到网络唤醒魔术包；若不需要远程唤醒，请在设备管理器网卡属性中关闭“允许此设备唤醒计算机”。",
        ),
        9 => make_translated(
            if trimmed.is_empty() {
                "AC/DC Power Change"
            } else {
                trimmed
            },
            "电源适配器插拔唤醒",
            "power",
            "插入或拔出充电器触发了电源状态变更，属于正常硬件事件。",
        ),
        10 => {
            if trimmed.is_empty() {
                make_translated(
                    "Input Device",
                    "键盘/鼠标输入唤醒",
                    "input",
                    "由外接鼠标或键盘输入触发；若背包中误触唤醒，建议在设备管理器关闭鼠标的唤醒权限。",
                )
            } else {
                translate_offender_name(trimmed)
            }
        }
        _ => {
            if trimmed.is_empty() {
                make_translated(
                    "Unknown",
                    "未知来源唤醒",
                    "other",
                    "Windows 未记录具体唤醒源；可查看下方“可唤醒设备列表”排查鼠标、USB 接收器或网卡。",
                )
            } else {
                translate_offender_name(trimmed)
            }
        }
    }
}

/// Translate raw hardware device names, drivers, Windows services, or SleepStudy offender names
/// into human-readable Chinese labels, categories, and troubleshooting advice.
pub fn translate_offender_name(raw_name: &str) -> TranslatedOffender {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return make_translated(
            "",
            "未知设备或后台组件",
            "other",
            "暂未识别具体元凶，建议结合时间轴与“可唤醒设备”列表排查。",
        );
    }

    let lower = trimmed.to_ascii_lowercase();

    // 1. Mouse / Touchpad
    if lower.contains("hid-compliant mouse")
        || lower.contains("ps/2 compatible mouse")
        || lower.contains("mouse")
        || trimmed.contains("鼠标")
    {
        return make_translated(
            trimmed,
            "外接鼠标 / 无线鼠标接收器",
            "input",
            "轻微震动或无线接收器信号极易误唤醒电脑；建议在“设备管理器 → 鼠标和其他指针设备 → 属性 → 电源管理”中取消“允许此设备唤醒计算机”。",
        );
    }

    if lower.contains("touchpad")
        || lower.contains("precision")
        || lower.contains("i2c hid")
        || trimmed.contains("触控板")
    {
        return make_translated(
            trimmed,
            "触控板 / I2C 输入设备",
            "input",
            "笔记本合盖不严或触控板误触可能触发唤醒，建议检查合盖间隙或更新主板 I2C 驱动。",
        );
    }

    // 2. Keyboard
    if lower.contains("hid keyboard")
        || lower.contains("keyboard")
        || trimmed.contains("键盘")
    {
        return make_translated(
            trimmed,
            "键盘设备",
            "input",
            "外接键盘按键或无线键盘信号可唤醒系统；若不需要键盘唤醒，可在设备管理器关闭其“允许此设备唤醒计算机”。",
        );
    }

    // 3. USB Composite / Hub / Controller
    if lower.contains("usb composite device") {
        return make_translated(
            trimmed,
            "USB 复合外设（常见于无线鼠标/键盘接收器、扩展坞）",
            "usb",
            "USB 复合设备是导致合盖误唤醒的头号常见原因；建议排查无线接收器或扩展坞，并在设备管理器中关闭对应 HID/USB 设备的唤醒权限。",
        );
    }
    if lower.contains("usb root hub")
        || lower.contains("xhci")
        || lower.contains("usb4")
        || lower.contains("usb host controller")
        || lower.contains("usb\\")
    {
        return make_translated(
            trimmed,
            "USB 控制器 / 根集线器",
            "usb",
            "外接 USB 设备（扩展坞、U盘、键鼠接收器）阻止了 USB 控制器进入低功耗或触发唤醒，建议休眠前拔除无关外设或开启 USB 选择性暂停。",
        );
    }

    // 4. Network / Ethernet / Wi-Fi / Bluetooth
    if lower.contains("realtek pcie gbe")
        || lower.contains("realtek gaming")
        || lower.contains("ethernet")
        || lower.contains("gigabit")
        || lower.contains("lan")
        || trimmed.contains("有线网卡")
    {
        return make_translated(
            trimmed,
            "有线网卡（Ethernet）",
            "network",
            "局域网广播包可能触发网络唤醒；请在“设备管理器 → 网络适配器 → 电源管理”中取消“允许此设备唤醒计算机”或仅勾选“只允许幻数据包唤醒”。",
        );
    }
    if lower.contains("wi-fi")
        || lower.contains("wifi")
        || lower.contains("wireless")
        || lower.contains("wlan")
        || lower.contains("ax200")
        || lower.contains("ax201")
        || lower.contains("ax210")
        || lower.contains("ax211")
        || lower.contains("be200")
        || lower.contains("mt792")
        || lower.contains("qualcomm")
        || trimmed.contains("无线网卡")
    {
        return make_translated(
            trimmed,
            "无线网卡（Wi-Fi）",
            "network",
            "现代待机期间 Wi-Fi 保持联网会显著增加耗电；若无需息屏收消息，建议关闭待机网络连接或更新无线网卡驱动。",
        );
    }
    if lower.contains("bluetooth") || trimmed.contains("蓝牙") {
        return make_translated(
            trimmed,
            "蓝牙适配器 / 蓝牙外设",
            "network",
            "蓝牙耳机或鼠标重连可能唤醒系统或阻止深度休眠；建议在设备管理器关闭蓝牙唤醒权限。",
        );
    }

    // 5. Power Button & Lid
    if lower.contains("power button") || lower.contains("pwrbtn") || trimmed.contains("电源按钮") {
        return make_translated(
            trimmed,
            "电源键唤醒",
            "user",
            "由按下电源键触发，属于正常操作。",
        );
    }
    if lower.contains("lid") || trimmed.contains("盖子") || trimmed.contains("合盖") {
        return make_translated(
            trimmed,
            "屏幕开合盖传感器（ACPI Lid）",
            "user",
            "由打开笔记本屏幕盖触发，属于正常操作。",
        );
    }

    // 6. Windows Update & Maintenance & Timers
    if lower.contains("mousocoreworker")
        || lower.contains("usoclient")
        || lower.contains("windows update")
        || lower.contains("updateorchestrator")
        || lower.contains("tiworker")
        || lower.contains("trustedinstaller")
        || lower.contains("wuauclt")
        || lower.contains("reboot")
    {
        return make_translated(
            trimmed,
            "Windows 更新后台任务（Update Orchestrator）",
            "timer",
            "系统更新在夜间自动唤醒安装补丁；可在“Windows 更新 → 高级选项”调整活跃时间，或在电源选项中禁用唤醒定时器。",
        );
    }
    if lower.contains("waketimer")
        || lower.contains("wake timer")
        || lower.contains("rtc")
        || lower.contains("task scheduler")
        || lower.contains("maintenance")
    {
        return make_translated(
            trimmed,
            "系统唤醒定时器 / 计划任务",
            "timer",
            "计划任务触发了定时唤醒；建议在电源高级设置中禁用“允许使用唤醒定时器”。",
        );
    }

    // 7. Audio
    if lower.contains("audio")
        || lower.contains("hdaud")
        || lower.contains("realtek(r) audio")
        || lower.contains("audiodg")
        || lower.contains("sound")
        || trimmed.contains("音频")
    {
        return make_translated(
            trimmed,
            "音频设备 / 后台音频流",
            "audio",
            "网页、播放器或通讯软件占用了音频流，阻止系统进入低功耗；关闭相关标签页或更新声卡驱动即可缓解。",
        );
    }

    // 8. PDC / Modern Standby Network & Push Notifications
    if lower.contains("pdc")
        || lower.contains("netbroker")
        || lower.contains("ncsi")
        || lower.contains("wpnservice")
        || lower.contains("dam")
        || lower.contains("bi_phase")
        || lower.contains("resiliency")
        || lower.contains("network connectivity")
    {
        return make_translated(
            trimmed,
            "现代待机网络保活 / 系统推送（PDC）",
            "network",
            "Modern Standby 在联网状态下持续唤醒网卡同步通知；若待机掉电严重，可考虑关闭待机联网（电源策略禁用待机网络连接）。",
        );
    }

    // 9. Storage / NVMe / GPU
    if lower.contains("nvme")
        || lower.contains("stornvme")
        || lower.contains("disk")
        || lower.contains("ahci")
        || lower.contains("ssd")
    {
        return make_translated(
            trimmed,
            "固态硬盘 / 存储控制器（NVMe）",
            "storage",
            "磁盘控制器未能进入最低功耗状态（D3），建议更新 SSD 固件、芯片组驱动，并在电源选项开启 PCIe 链接状态电源管理。",
        );
    }
    if lower.contains("nvidia")
        || lower.contains("radeon")
        || lower.contains("amd")
        || lower.contains("intel(r) iris")
        || lower.contains("intel(r) uhd")
        || lower.contains("graphics")
        || lower.contains("display")
        || lower.contains("dxgkrnl")
    {
        return make_translated(
            trimmed,
            "显卡 / 显示驱动子系统",
            "hardware",
            "独立显卡或核显在待机期间被高频唤醒会造成显著发烫与掉电；建议更新官方显卡驱动并排查外接显示器连接。",
        );
    }

    // 10. Indexing / Defender / Telemetry
    if lower.contains("searchindexer")
        || lower.contains("msmpeng")
        || lower.contains("defender")
        || lower.contains("compattelrunner")
    {
        return make_translated(
            trimmed,
            "系统后台索引 / 安全扫描服务",
            "software",
            "Windows 搜索索引或 Defender 安全扫描在待机期间占用 CPU，通常在插电空闲完成后自动恢复正常。",
        );
    }

    // 11. Biometric / Camera
    if lower.contains("biometric")
        || lower.contains("fingerprint")
        || lower.contains("camera")
        || lower.contains("hello")
    {
        return make_translated(
            trimmed,
            "生物识别 / 摄像头（Windows Hello）",
            "hardware",
            "指纹或红外人脸识别传感器活跃；若待机异常耗电，建议更新生物识别驱动。",
        );
    }

    // Fallback
    make_translated(
        trimmed,
        trimmed,
        "other",
        "该设备或组件在睡眠期间保持活跃或触发了唤醒，建议在设备管理器检查其电源管理设置或更新对应驱动。",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_translate_wake_source_types() {
        let pwr = translate_wake_source(1, "");
        assert_eq!(pwr.category, "user");
        assert!(pwr.friendly_name.contains("电源键"));

        let usb = translate_wake_source(5, "USB Composite Device");
        assert_eq!(usb.category, "usb");
        assert!(usb.friendly_name.contains("USB 复合外设"));

        let timer = translate_wake_source(6, "MoUsoCoreWorker.exe");
        assert_eq!(timer.category, "timer");
        assert!(timer.friendly_name.contains("Windows 更新"));
    }

    #[test]
    fn test_translate_offender_names() {
        let nic = translate_offender_name("Realtek PCIe GbE Family Controller");
        assert_eq!(nic.category, "network");
        assert!(nic.friendly_name.contains("有线网卡"));

        let mouse = translate_offender_name("HID-compliant mouse (005)");
        assert_eq!(mouse.category, "input");
        assert!(mouse.friendly_name.contains("鼠标"));

        let pdc = translate_offender_name("PDC Network Connectivity");
        assert_eq!(pdc.category, "network");
        assert!(pdc.friendly_name.contains("现代待机"));
    }
}
