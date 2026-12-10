use serde_json::{json, Map, Value};
use std::env;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;

#[cfg(unix)]
use std::os::unix::net::UnixStream;

#[derive(Debug, Clone)]
pub struct BridgeError {
    pub message: String,
    pub code: String,
    pub retry_after: Option<u64>,
    pub leased_by: Option<String>,
}

impl fmt::Display for BridgeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for BridgeError {}

impl BridgeError {
    pub fn simple(code: &str, msg: impl Into<String>) -> Self {
        Self {
            message: msg.into(),
            code: code.to_string(),
            retry_after: None,
            leased_by: None,
        }
    }

    pub fn to_json(&self) -> Value {
        let mut map = Map::new();
        map.insert("ok".into(), Value::Bool(false));
        map.insert("error".into(), Value::String(self.message.clone()));
        map.insert("code".into(), Value::String(self.code.clone()));
        if let Some(r) = self.retry_after {
            map.insert("retryAfter".into(), json!(r));
        }
        if let Some(ref l) = self.leased_by {
            map.insert("leasedBy".into(), Value::String(l.clone()));
        }
        Value::Object(map)
    }
}

pub fn local_app_data() -> PathBuf {
    if let Ok(v) = env::var("LOCALAPPDATA") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    home_dir().join("AppData").join("Local")
}

pub fn home_dir() -> PathBuf {
    if let Ok(v) = env::var("USERPROFILE") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Ok(v) = env::var("HOME") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    PathBuf::from(".")
}

pub fn configuration_root() -> PathBuf {
    if let Ok(v) = env::var("AUTOMATO_CONFIG_DIR") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    if cfg!(windows) {
        local_app_data().join("AuTomato")
    } else if cfg!(target_os = "macos") {
        home_dir()
            .join("Library")
            .join("Application Support")
            .join("AuTomato")
    } else if let Ok(xdg) = env::var("XDG_CONFIG_HOME") {
        PathBuf::from(xdg).join("AuTomato")
    } else {
        home_dir().join(".config").join("AuTomato")
    }
}

pub fn data_root() -> Result<PathBuf, BridgeError> {
    if let Ok(v) = env::var("AUTOMATO_DATA_DIR") {
        if !v.is_empty() {
            return Ok(PathBuf::from(v));
        }
    }
    let setting = configuration_root().join("storage-location.json");
    if setting.exists() {
        let text = fs::read_to_string(&setting).map_err(|e| {
            BridgeError::simple(
                "STORAGE_INVALID",
                format!("Failed reading storage-location.json: {e}"),
            )
        })?;
        let parsed: Value = serde_json::from_str(&text).map_err(|_| {
            BridgeError::simple(
                "STORAGE_INVALID",
                "AuTomato storage setting is invalid. Open the app to check its data folder.",
            )
        })?;
        if let Some(dir) = parsed.get("dataDir").and_then(|v| v.as_str()) {
            let p = PathBuf::from(dir);
            if p.is_absolute() {
                return Ok(p);
            }
            return Err(BridgeError::simple(
                "STORAGE_INVALID",
                "AuTomato storage setting has a non-absolute dataDir.",
            ));
        }
    }
    Ok(configuration_root())
}

pub fn discover_endpoint() -> Result<String, BridgeError> {
    let root = data_root()?;
    let discovery = root.join("bridge.json");
    let raw = fs::read_to_string(&discovery).map_err(|_| {
        BridgeError::simple(
            "UNREACHABLE",
            "AuTomato is not reachable. Run `automato start` first.",
        )
    })?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| {
        BridgeError::simple(
            "UNREACHABLE",
            "AuTomato bridge discovery file is invalid.",
        )
    })?;
    parsed
        .get("endpoint")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| BridgeError::simple("UNREACHABLE", "Missing bridge endpoint."))
}

enum PipeConn {
    #[cfg(windows)]
    Win(BufReader<File>),
    #[cfg(unix)]
    Unix(BufReader<UnixStream>),
}

impl PipeConn {
    fn connect(endpoint: &str) -> Result<Self, BridgeError> {
        #[cfg(windows)]
        {
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .open(endpoint)
                .map_err(|e| {
                    BridgeError::simple(
                        "UNREACHABLE",
                        format!("AuTomato is not reachable ({e}). Run `automato start` first."),
                    )
                })?;
            Ok(PipeConn::Win(BufReader::new(file)))
        }
        #[cfg(unix)]
        {
            let stream = UnixStream::connect(endpoint).map_err(|e| {
                BridgeError::simple(
                    "UNREACHABLE",
                    format!("AuTomato is not reachable ({e}). Run `automato start` first."),
                )
            })?;
            let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
            let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
            Ok(PipeConn::Unix(BufReader::new(stream)))
        }
    }

    fn send_and_recv(&mut self, line: &str) -> Result<String, BridgeError> {
        #[cfg(windows)]
        {
            let PipeConn::Win(ref mut reader) = self;
            reader.get_mut().write_all(line.as_bytes()).map_err(|e| {
                BridgeError::simple("UNREACHABLE", format!("Pipe write failed: {e}"))
            })?;
            let _ = reader.get_mut().flush();
            let mut out = String::new();
            let n = reader.read_line(&mut out).map_err(|e| {
                BridgeError::simple("UNREACHABLE", format!("Pipe read failed: {e}"))
            })?;
            if n == 0 {
                return Err(BridgeError::simple(
                    "UNREACHABLE",
                    "AuTomato closed the connection",
                ));
            }
            Ok(out)
        }
        #[cfg(unix)]
        {
            let PipeConn::Unix(ref mut reader) = self;
            reader.get_mut().write_all(line.as_bytes()).map_err(|e| {
                BridgeError::simple("UNREACHABLE", format!("Socket write failed: {e}"))
            })?;
            let _ = reader.get_mut().flush();
            let mut out = String::new();
            let n = reader.read_line(&mut out).map_err(|e| {
                BridgeError::simple("UNREACHABLE", format!("Socket read failed: {e}"))
            })?;
            if n == 0 {
                return Err(BridgeError::simple(
                    "UNREACHABLE",
                    "AuTomato closed the connection",
                ));
            }
            Ok(out)
        }
    }
}

pub struct PersistentClient {
    conn: Option<PipeConn>,
    next_id: u64,
    default_owner: Option<String>,
    default_studio: Option<String>,
    long_lived: bool,
}

impl PersistentClient {
    pub fn new() -> Self {
        Self::with_mode(false)
    }

    pub fn new_persistent() -> Self {
        Self::with_mode(true)
    }

    fn with_mode(long_lived: bool) -> Self {
        let default_owner = env::var("AUTOMATO_AGENT").ok().filter(|s| !s.is_empty());
        let default_studio = env::var("AUTOMATO_STUDIO").ok().filter(|s| !s.is_empty());
        Self {
            conn: None,
            next_id: 1,
            default_owner,
            default_studio,
            long_lived,
        }
    }

    fn resolved_owner_pid(&self) -> Option<u32> {
        if let Ok(v) = env::var("AUTOMATO_OWNER_PID") {
            if let Ok(pid) = v.trim().parse::<u32>() {
                if pid > 0 {
                    return Some(pid);
                }
            }
        }
        if self.long_lived {
            Some(std::process::id())
        } else {
            None
        }
    }

    fn apply_env_defaults(&self, command: &str, args: &mut Map<String, Value>) -> String {
        let mut effective_cmd = command.to_string();
        if let Some(ref agent) = self.default_owner {
            if !args.contains_key("owner") {
                args.insert("owner".into(), Value::String(agent.clone()));
            }
            if !args.contains_key("ownerPid") {
                if let Some(pid) = self.resolved_owner_pid() {
                    args.insert("ownerPid".into(), json!(pid));
                }
            }
            if effective_cmd == "switch" {
                effective_cmd = "ensure".to_string();
            }
        } else if args.contains_key("owner") && !args.contains_key("ownerPid") {
            if let Some(pid) = self.resolved_owner_pid() {
                args.insert("ownerPid".into(), json!(pid));
            }
        }
        if let Some(ref studio) = self.default_studio {
            if !args.contains_key("studio")
                && !args.contains_key("tab")
                && !args.contains_key("ref")
                && !matches!(
                    effective_cmd.as_str(),
                    "status"
                        | "studios"
                        | "tabs"
                        | "assets"
                        | "storage"
                        | "quit"
                        | "panels"
                        | "appearance"
                        | "release-all"
                        | "pause-agents"
                        | "resume-agents"
                        | "activity"
                        | "studios-config"
                        | "check-updates"
                )
            {
                args.insert("studio".into(), Value::String(studio.clone()));
            }
        }
        effective_cmd
    }

    pub fn call(&mut self, command: &str, mut args: Map<String, Value>) -> Result<Value, BridgeError> {
        let cmd = self.apply_env_defaults(command, &mut args);
        let req_id = self.next_id;
        self.next_id += 1;
        let payload = format!(
            "{}\n",
            serde_json::to_string(&json!({
                "id": req_id,
                "keepAlive": true,
                "command": cmd,
                "args": args
            }))
            .map_err(|e| BridgeError::simple("BAD_ARGS", format!("JSON encode error: {e}")))?
        );

        for attempt in 0..2 {
            if self.conn.is_none() {
                let endpoint = discover_endpoint()?;
                self.conn = Some(PipeConn::connect(&endpoint)?);
            }
            let res = self.conn.as_mut().unwrap().send_and_recv(&payload);
            match res {
                Ok(raw) => return parse_response(&raw),
                Err(err) if attempt == 0 && err.code == "UNREACHABLE" => {
                    self.conn = None;
                    continue;
                }
                Err(err) => {
                    self.conn = None;
                    return Err(err);
                }
            }
        }
        Err(BridgeError::simple("UNREACHABLE", "AuTomato is not reachable."))
    }
}

pub fn request(command: &str, args: Map<String, Value>) -> Result<Value, BridgeError> {
    let mut client = PersistentClient::new();
    client.call(command, args)
}

fn parse_response(raw: &str) -> Result<Value, BridgeError> {
    let parsed: Value = serde_json::from_str(raw.trim()).map_err(|e| {
        BridgeError::simple("ERROR", format!("Invalid JSON response from AuTomato: {e}"))
    })?;
    if parsed.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        return Ok(parsed.get("result").cloned().unwrap_or(Value::Null));
    }
    let message = parsed
        .get("error")
        .and_then(|v| v.as_str())
        .unwrap_or("AuTomato command failed")
        .to_string();
    let code = parsed
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("ERROR")
        .to_string();
    let retry_after = parsed.get("retryAfter").and_then(|v| v.as_u64());
    let leased_by = parsed
        .get("leasedBy")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    Err(BridgeError {
        message,
        code,
        retry_after,
        leased_by,
    })
}

fn is_automato_running() -> bool {
    #[cfg(windows)]
    {
        if let Ok(output) = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq AuTomato.exe", "/NH"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            return text.contains("AuTomato.exe");
        }
        false
    }
    #[cfg(not(windows))]
    {
        Command::new("pgrep")
            .args(["-x", "AuTomato"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }
}

#[cfg(windows)]
fn windows_install_location() -> Option<PathBuf> {
    let output = Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\AuTomato",
            "/v",
            "InstallLocation",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        if let Some(pos) = line.find("REG_SZ") {
            let val = line[pos + 6..].trim();
            let p = PathBuf::from(val);
            if p.is_absolute() {
                return Some(p);
            }
        }
    }
    None
}

fn app_candidates(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(explicit) = env::var("AUTOMATO_APP_EXECUTABLE") {
        if !explicit.is_empty() {
            out.push(PathBuf::from(explicit));
            return out;
        }
    }
    if let Ok(exe) = env::current_exe() {
        // Bundled at <install>/resources/bin/automato.exe -> <install>/AuTomato.exe
        if let Some(install_dir) = exe
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
        {
            out.push(install_dir.join("AuTomato.exe"));
        }
        if let Some(dir) = exe.parent() {
            out.push(dir.join("AuTomato.exe"));
        }
    }
    #[cfg(windows)]
    {
        if let Some(inst) = windows_install_location() {
            out.push(inst.join("AuTomato.exe"));
        }
        out.push(local_app_data().join("Programs").join("AuTomato").join("AuTomato.exe"));
        out.push(root.join("dist").join("automato").join("win-unpacked").join("AuTomato.exe"));
        out.push(root.join("dist").join("installers").join("build").join("win-unpacked").join("AuTomato.exe"));
    }
    #[cfg(target_os = "macos")]
    {
        out.push(home_dir().join("Applications/AuTomato.app/Contents/MacOS/AuTomato"));
        out.push(PathBuf::from("/Applications/AuTomato.app/Contents/MacOS/AuTomato"));
    }
    out
}

pub fn start_app() -> Result<Value, BridgeError> {
    if let Ok(st) = request("status", Map::new()) {
        return Ok(st);
    }
    if is_automato_running() && env::var("AUTOMATO_TEST_MODE").ok().as_deref() != Some("1") {
        return Err(BridgeError::simple(
            "ALREADY_RUNNING",
            "AuTomato.exe is already running, but its bridge is unreachable. Check AUTOMATO_DATA_DIR or bridge.json instead of launching a second instance.",
        ));
    }
    let explicit_root = env::var("AUTOMATO_APP_ROOT").ok().filter(|s| !s.is_empty());
    let root = explicit_root
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let dev_exe = if cfg!(target_os = "macos") {
        root.join("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron")
    } else {
        root.join("node_modules/electron/dist/electron.exe")
    };
    let explicit_exe = env::var("AUTOMATO_APP_EXECUTABLE").ok().filter(|s| !s.is_empty()).map(PathBuf::from);
    let (executable, extra_arg) = if let Some(exe) = explicit_exe.filter(|p| p.is_file()) {
        let is_electron = exe.file_name().and_then(|n| n.to_str()).map(|n| n.eq_ignore_ascii_case("electron.exe") || n == "Electron").unwrap_or(false);
        (exe, if is_electron { Some(root.join("desktop/main.cjs")) } else { None })
    } else if explicit_root.is_some() && dev_exe.is_file() {
        (dev_exe, Some(root.join("desktop/main.cjs")))
    } else if let Some(pkg) = app_candidates(&root).into_iter().find(|p| p.is_file()) {
        (pkg, None)
    } else if dev_exe.is_file() {
        (dev_exe, Some(root.join("desktop/main.cjs")))
    } else {
        return Err(BridgeError::simple(
            "NOT_FOUND",
            "AuTomato executable not found. Set AUTOMATO_APP_EXECUTABLE or AUTOMATO_APP_ROOT.",
        ));
    };

    let temp_dir = data_root()
        .map(|d| d.join("temp"))
        .unwrap_or_else(|_| configuration_root().join("temp"));
    let _ = fs::create_dir_all(&temp_dir);
    let mut cmd = Command::new(&executable);
    if let Some(arg) = extra_arg {
        cmd.arg(arg);
    }
    cmd.env_remove("ELECTRON_RUN_AS_NODE")
        .env("TEMP", &temp_dir)
        .env("TMP", &temp_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        // Prevent AuTomato.exe / electron.exe from inheriting the CLI's stdout/stderr pipes
        // (otherwise `automato start | jq` or `ConvertFrom-Json` waits for the GUI app to exit).
        extern "system" {
            fn GetStdHandle(n_std_handle: u32) -> *mut core::ffi::c_void;
            fn SetHandleInformation(
                h_object: *mut core::ffi::c_void,
                dw_mask: u32,
                dw_flags: u32,
            ) -> i32;
        }
        const HANDLE_FLAG_INHERIT: u32 = 1;
        for h in [0xFFFF_FFF6u32, 0xFFFF_FFF5u32, 0xFFFF_FFF4u32] {
            unsafe {
                let handle = GetStdHandle(h);
                if !handle.is_null() {
                    SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0);
                }
            }
        }
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn()
        .map_err(|e| BridgeError::simple("SPAWN_FAILED", format!("Failed to start AuTomato: {e}")))?;

    for _ in 0..100 {
        thread::sleep(Duration::from_millis(200));
        if let Ok(st) = request("status", Map::new()) {
            return Ok(st);
        }
    }
    Err(BridgeError::simple(
        "TIMEOUT",
        "AuTomato is still starting. Complete storage setup or recovery in the app, then retry.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_success_and_error_responses() {
        let ok = parse_response(r#"{"id":1,"ok":true,"result":{"active":"flow"}}"#).unwrap();
        assert_eq!(ok["active"], "flow");

        let err = parse_response(
            r#"{"id":2,"ok":false,"error":"Studio busy","code":"STUDIO_LEASED","retryAfter":42,"leasedBy":"worker-1"}"#,
        )
        .unwrap_err();
        assert_eq!(err.code, "STUDIO_LEASED");
        assert_eq!(err.retry_after, Some(42));
        assert_eq!(err.leased_by.as_deref(), Some("worker-1"));
    }
}
