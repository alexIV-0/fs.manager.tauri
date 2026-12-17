//! Железо машины (design Р6) — командами ОС, без новых зависимостей:
//! macOS — `sysctl`, `sw_vers`, `system_profiler`, `df`; Windows — один вызов PowerShell
//! с ответом в JSON. Каждая команда с потолком по времени; не ответила — поле пустое.

use std::path::Path;
#[cfg(not(target_os = "windows"))]
use std::path::PathBuf;
use std::time::Duration;

use super::{run_cmd, Hardware};

fn round1(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

fn gb(bytes: f64) -> f64 {
    round1(bytes / 1024.0 / 1024.0 / 1024.0)
}

fn logical_cores() -> Option<u32> {
    std::thread::available_parallelism().ok().map(|n| n.get() as u32)
}

/// Папка, по которой считать свободное место: рабочая, иначе домашняя.
#[cfg(not(target_os = "windows"))]
fn disk_probe_dir(work_dir: Option<&str>) -> Option<PathBuf> {
    work_dir
        .map(str::trim)
        .filter(|d| !d.is_empty() && Path::new(d).exists())
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
}

/// `df -k <path>` → свободно, ГБ.
#[cfg(not(target_os = "windows"))]
fn df_free_gb(dir: &Path) -> Option<f64> {
    let d = dir.to_string_lossy().to_string();
    let out = run_cmd(Path::new("df"), &["-k", &d], Duration::from_secs(10)).ok()?;
    let line = out.stdout.lines().nth(1)?;
    let kb: f64 = line.split_whitespace().nth(3)?.parse().ok()?;
    Some(round1(kb / 1024.0 / 1024.0))
}

#[cfg(target_os = "macos")]
pub(super) fn collect(work_dir: Option<&str>) -> Hardware {
    let sysctl = |key: &str| -> Option<String> {
        let out = run_cmd(Path::new("/usr/sbin/sysctl"), &["-n", key], Duration::from_secs(5)).ok()?;
        let v = out.stdout.trim().to_string();
        (out.code == 0 && !v.is_empty()).then_some(v)
    };
    let os_version = run_cmd(Path::new("/usr/bin/sw_vers"), &["-productVersion"], Duration::from_secs(5))
        .ok()
        .map(|o| o.stdout.trim().to_string())
        .filter(|v| !v.is_empty());
    let gpu = run_cmd(
        Path::new("/usr/sbin/system_profiler"),
        &["SPDisplaysDataType", "-json"],
        Duration::from_secs(10),
    )
    .ok()
    .and_then(|o| serde_json::from_str::<serde_json::Value>(&o.stdout).ok())
    .and_then(|v| {
        let names: Vec<String> = v
            .get("SPDisplaysDataType")?
            .as_array()?
            .iter()
            .filter_map(|g| g.get("sppci_model").and_then(|m| m.as_str()).map(str::to_string))
            .collect();
        (!names.is_empty()).then(|| names.join(", "))
    });

    Hardware {
        os: "mac".into(),
        os_version,
        cpu: sysctl("machdep.cpu.brand_string"),
        cores: sysctl("hw.physicalcpu").and_then(|v| v.parse().ok()).or_else(logical_cores),
        ram_gb: sysctl("hw.memsize").and_then(|v| v.parse::<f64>().ok()).map(gb),
        gpu,
        disk_free_gb: disk_probe_dir(work_dir).and_then(|d| df_free_gb(&d)),
    }
}

#[cfg(target_os = "windows")]
pub(super) fn collect(work_dir: Option<&str>) -> Hardware {
    // Один вызов PowerShell: каждый запуск стоит около секунды.
    let disk_path = work_dir
        .map(str::trim)
        .filter(|d| !d.is_empty() && Path::new(d).exists())
        .map(str::to_string)
        .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().to_string()))
        .unwrap_or_else(|| "C:\\".into())
        .replace('\'', "''");
    let script = format!(
        "$c = Get-CimInstance Win32_Processor | Select-Object -First 1; \
         $m = Get-CimInstance Win32_ComputerSystem; \
         $o = Get-CimInstance Win32_OperatingSystem; \
         $g = (Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join ', '; \
         $d = $null; try {{ $d = ([System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot('{disk_path}'))).AvailableFreeSpace }} catch {{}}; \
         [pscustomobject]@{{ cpu = $c.Name; cores = $c.NumberOfCores; ram = $m.TotalPhysicalMemory; os = $o.Version; gpu = $g; disk = $d }} | ConvertTo-Json -Compress"
    );
    let v = run_cmd(
        Path::new("powershell"),
        &["-NoProfile", "-NonInteractive", "-Command", &script],
        Duration::from_secs(20),
    )
    .ok()
    .and_then(|o| serde_json::from_str::<serde_json::Value>(o.stdout.trim()).ok())
    .unwrap_or_default();
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::trim).filter(|x| !x.is_empty()).map(str::to_string);
    let n = |k: &str| v.get(k).and_then(|x| x.as_f64());
    Hardware {
        os: "win".into(),
        os_version: s("os"),
        cpu: s("cpu"),
        cores: n("cores").map(|c| c as u32).or_else(logical_cores),
        ram_gb: n("ram").map(gb),
        gpu: s("gpu"),
        disk_free_gb: n("disk").map(gb),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(super) fn collect(work_dir: Option<&str>) -> Hardware {
    let meminfo = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let ram_kb: Option<f64> = meminfo
        .lines()
        .find(|l| l.starts_with("MemTotal:"))
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|v| v.parse().ok());
    let cpu = std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("model name")).map(|l| l.split(':').nth(1).unwrap_or("").trim().to_string()))
        .filter(|s| !s.is_empty());
    Hardware {
        os: "linux".into(),
        os_version: None,
        cpu,
        cores: logical_cores(),
        ram_gb: ram_kb.map(|kb| round1(kb / 1024.0 / 1024.0)),
        gpu: None,
        disk_free_gb: disk_probe_dir(work_dir).and_then(|d| df_free_gb(&d)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn гигабайты() {
        assert_eq!(gb(68_719_476_736.0), 64.0);
        assert_eq!(round1(7.96), 8.0);
    }

    /// Железо этой машины.
    ///   cargo test --manifest-path src-tauri/Cargo.toml живое_железо -- --nocapture --ignored
    #[test]
    #[ignore]
    fn живое_железо() {
        eprintln!("{:#?}", collect(None));
    }
}
