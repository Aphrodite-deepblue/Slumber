#[cfg(windows)]
use std::ffi::c_void;
#[cfg(windows)]
use std::mem::size_of;
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;

#[cfg(windows)]
use windows::core::{w, PCWSTR};
#[cfg(windows)]
use windows::Win32::Foundation::{CloseHandle, HANDLE};
#[cfg(windows)]
use windows::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
#[cfg(windows)]
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
#[cfg(windows)]
use windows::Win32::UI::Shell::ShellExecuteW;
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// 检测当前进程是否具有管理员（UAC 提权）权限。
pub fn is_elevated() -> bool {
    #[cfg(windows)]
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }

        let mut elevation = TOKEN_ELEVATION::default();
        let mut return_length: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some(&mut elevation as *mut TOKEN_ELEVATION as *mut c_void),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut return_length,
        )
        .is_ok();

        let _ = CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }

    #[cfg(not(windows))]
    {
        false
    }
}

/// 通过 UAC (`runas`) 以管理员身份重新启动当前可执行文件。
/// 建议在后台阻塞线程调用，避免 UAC 确认框等待期间阻塞 UI 主线程。
pub fn restart_as_admin() -> Result<(), String> {
    #[cfg(windows)]
    {
        if is_elevated() {
            return Ok(());
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径: {}", e))?;

        let wide_exe: Vec<u16> = exe_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let result = unsafe {
            ShellExecuteW(
                None,
                w!("runas"),
                PCWSTR(wide_exe.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };

        // ShellExecuteW 返回值 > 32 表示成功
        let code = result.0 as isize;
        if code <= 32 {
            if code == 5 || code == 1223 {
                return Err("已取消管理员权限授权，应用将继续以标准权限运行。".to_string());
            }
            return Err(format!(
                "UAC 提权启动失败 (ShellExecuteW 错误码 {})",
                code
            ));
        }

        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err("仅 Windows 平台支持 UAC 提权重启".to_string())
    }
}
