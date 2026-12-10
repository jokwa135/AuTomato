mod bridge;
mod mcp;

use bridge::{data_root, request, start_app, BridgeError};
use chrono::Utc;
use clap::{Parser, Subcommand};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process;

#[derive(Parser)]
#[command(
    name = "automato",
    version = "0.4.0",
    about = "Fast zero-dependency CLI & MCP server for AuTomato"
)]
struct Cli {
    /// Emit machine-readable JSON (default output format)
    #[arg(long = "json", global = true)]
    as_json: bool,

    /// Describe an action without modifying AuTomato
    #[arg(long = "dry-run", global = true)]
    dry_run: bool,

    /// Target studio ID
    #[arg(long, global = true)]
    studio: Option<String>,

    /// Target tab ID
    #[arg(long, global = true)]
    tab: Option<i64>,

    /// Agent owner name for studio/tab leasing
    #[arg(long, global = true)]
    owner: Option<String>,

    /// Read-only peek without acquiring or blocking a lease
    #[arg(long, global = true)]
    peek: bool,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Launch the local AuTomato desktop app
    Start,
    /// Show active studio, tabs, leases, auth states, and paths
    Status,
    /// List available studios and their live state
    Studios,
    /// Switch active studio (or background-ensure when AUTOMATO_AGENT is set)
    Switch { studio: String },
    /// Wake or ensure a studio tab in the background
    Ensure { studio: String },
    /// Inspect accessibility tree & hidden file inputs
    Inspect {
        #[arg(long)]
        query: Option<String>,
        #[arg(long, default_value_t = 250)]
        limit: u32,
        #[arg(long, default_value_t = 0)]
        offset: u32,
        #[arg(long)]
        frame: Option<String>,
        #[arg(long)]
        interactive: bool,
        #[arg(long)]
        selector: Option<String>,
        #[arg(long)]
        rects: bool,
    },
    /// Query DOM elements by CSS selector (returns live clickable refs)
    Dom {
        selector: String,
        #[arg(long, default_value_t = 50)]
        limit: u32,
    },
    /// Inspect recent network requests (and optionally captured JSON bodies)
    Net {
        #[arg(long)]
        contains: Option<String>,
        #[arg(long = "type")]
        res_type: Option<String>,
        #[arg(long)]
        since: Option<i64>,
        #[arg(long, default_value_t = 50)]
        limit: u32,
        #[arg(long)]
        body: bool,
    },
    /// List images and CSS background images on the page
    Images {
        #[arg(long, default_value_t = 0)]
        min: u32,
    },
    /// Click an element by ref or --selector
    Click {
        target: Option<String>,
        #[arg(long)]
        selector: Option<String>,
        #[arg(long, default_value_t = 0)]
        nth: u32,
    },
    /// Hover over an element by ref or --selector
    Hover {
        target: Option<String>,
        #[arg(long)]
        selector: Option<String>,
        #[arg(long, default_value_t = 0)]
        nth: u32,
    },
    /// Replace text in a field by ref or --selector
    Fill {
        target: Option<String>,
        text: Option<String>,
        #[arg(long)]
        selector: Option<String>,
        #[arg(long, default_value_t = 0)]
        nth: u32,
        #[arg(long = "value")]
        value_flag: Option<String>,
    },
    /// Type text character-by-character at the current caret
    Type {
        text: String,
        #[arg(long, default_value_t = 60)]
        delay: u32,
    },
    /// Press a keyboard key
    Press {
        key: String,
        #[arg(long, default_value_t = 0)]
        modifiers: u32,
    },
    /// Scroll vertically in pixels (negative scrolls up)
    Scroll {
        #[arg(default_value_t = 600, allow_hyphen_values = true)]
        delta: i32,
    },
    /// Attach local files to a file input ref or --selector
    Upload {
        #[arg(long)]
        selector: Option<String>,
        #[arg(long, default_value_t = 0)]
        nth: u32,
        /// First arg is element ref (unless --selector is provided), remaining args are file paths
        args: Vec<String>,
    },
    /// Click an upload button and intercept the OS file chooser with one file
    UploadPicker {
        #[arg(long)]
        selector: Option<String>,
        #[arg(long, default_value_t = 0)]
        nth: u32,
        args: Vec<String>,
    },
    /// Event-driven wait (idle, url-contains, text, text-gone, selector, selector-gone, download, network)
    Wait {
        until: String,
        value: Option<String>,
        #[arg(long, default_value_t = 20)]
        timeout: u32,
        #[arg(long)]
        since: Option<i64>,
        #[arg(long)]
        status: Option<u16>,
        #[arg(long)]
        no_inspect: bool,
    },
    /// Set minimum layout width for a studio tab
    Viewport { width: u32 },
    /// Manage studio tabs
    Tabs {
        #[command(subcommand)]
        action: TabsCmd,
    },
    /// Navigate active or targeted page
    Page {
        #[command(subcommand)]
        action: PageCmd,
    },
    /// Manage shared local asset shelf
    Assets {
        #[command(subcommand)]
        action: AssetsCmd,
    },
    /// Acquire a studio or shared-tab lease
    Lease {
        studio: String,
        owner: String,
        #[arg(long)]
        shared: bool,
    },
    /// Release a lease on a studio
    Release {
        studio: String,
        owner: Option<String>,
        #[arg(long)]
        force: bool,
        #[arg(long)]
        close: bool,
    },
    /// Release all active agent leases
    ReleaseAll,
    /// Pause all mutating agent bridge commands
    PauseAgents,
    /// Resume agent bridge commands
    ResumeAgents,
    /// Show recent bridge command activity
    Activity {
        #[arg(long, default_value_t = 40)]
        limit: u32,
    },
    /// Suspend an idle studio to free memory
    Suspend { studio: String },
    /// Wake a suspended studio
    Wake { studio: String },
    /// Show or update auto-suspend settings
    SuspendSettings {
        #[arg(long)]
        enabled: Option<bool>,
        #[arg(long)]
        idle_minutes: Option<u32>,
    },
    /// Show configured studios list
    StudiosConfig,
    /// Add or update a studio in studios.json
    StudioSave {
        #[arg(long)]
        id: String,
        #[arg(long)]
        name: String,
        #[arg(long)]
        url: String,
        #[arg(long)]
        shareable: Option<bool>,
        #[arg(long)]
        enabled: Option<bool>,
        #[arg(long)]
        idle_minutes: Option<u32>,
        #[arg(long)]
        icon: Option<String>,
    },
    /// Remove or disable a studio
    StudioRemove { id: String },
    /// Show storage configuration
    Storage,
    /// Show, hide, or resize workspace panels
    Panels {
        #[arg(long)]
        sidebar: Option<String>,
        #[arg(long)]
        bottom: Option<String>,
        #[arg(long)]
        sidebar_width: Option<u32>,
        #[arg(long)]
        bottom_height: Option<u32>,
        #[arg(long)]
        studios_height: Option<u32>,
    },
    /// Read or update theme preferences
    Appearance {
        #[arg(long)]
        mode: Option<String>,
        #[arg(long)]
        theme: Option<String>,
        #[arg(long)]
        accent: Option<String>,
        #[arg(long)]
        background: Option<String>,
        #[arg(long)]
        foreground: Option<String>,
        #[arg(long)]
        font: Option<String>,
        #[arg(long)]
        reset: bool,
    },
    /// Capture a PNG screenshot (optionally cropped or Set-of-Marks annotated)
    Screenshot {
        path: Option<String>,
        #[arg(long)]
        shell: bool,
        #[arg(long)]
        annotate: bool,
        #[arg(long = "ref")]
        ref_id: Option<String>,
        #[arg(long)]
        selector: Option<String>,
    },
    /// Preview bundle helpers (preview-bundle/v1)
    Preview {
        #[command(subcommand)]
        action: PreviewCmd,
    },
    /// Send a native Windows/OS toast notification via AuTomato
    Notify {
        title: String,
        body: String,
        #[arg(long)]
        silent: bool,
    },
    /// Toggle DevTools for the target studio tab
    Devtools,
    /// Check GitHub Releases for AuTomato updates
    CheckUpdates,
    /// Window actions (minimize, restore, show, maximize, close)
    Window { action: String },
    /// Run a JSON array of bridge steps in one round-trip (reads --file or stdin)
    Batch {
        #[arg(long)]
        file: Option<PathBuf>,
        #[arg(long)]
        continue_on_error: bool,
    },
    /// Run native MCP JSON-RPC 2.0 server over stdio
    Mcp,
    /// Quit the AuTomato instance for AUTOMATO_DATA_DIR
    Quit,
    /// Test-mode fixture inspection
    #[command(hide = true)]
    TestState,
}

#[derive(Subcommand)]
enum TabsCmd {
    List,
    Select { id: i64 },
    Close { id: i64 },
    New {
        studio: String,
        #[arg(long)]
        url: Option<String>,
    },
}

#[derive(Subcommand)]
enum PageCmd {
    Navigate { url: String },
    Reload,
    Back,
    Forward,
}

#[derive(Subcommand)]
enum AssetsCmd {
    List,
    Import { files: Vec<PathBuf> },
}

#[derive(Subcommand)]
enum PreviewCmd {
    Recipes,
    Capture {
        #[arg(long)]
        out: Option<PathBuf>,
    },
    Latest,
}

fn abs_path(p: &Path) -> String {
    if p.is_absolute() {
        p.to_string_lossy().to_string()
    } else {
        env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(p)
            .to_string_lossy()
            .to_string()
    }
}

fn base_args(cli: &Cli) -> Map<String, Value> {
    let mut m = Map::new();
    if let Some(ref s) = cli.studio {
        m.insert("studio".into(), Value::String(s.clone()));
    }
    if let Some(t) = cli.tab {
        m.insert("tab".into(), json!(t));
    }
    if let Some(ref o) = cli.owner {
        m.insert("owner".into(), Value::String(o.clone()));
    }
    if cli.peek {
        m.insert("peek".into(), Value::Bool(true));
    }
    if cli.dry_run {
        m.insert("dryRun".into(), Value::Bool(true));
    }
    m
}

fn emit_ok(val: &Value) {
    println!(
        "{}",
        serde_json::to_string_pretty(val).unwrap_or_else(|_| "{}".into())
    );
}

fn emit_err(err: &BridgeError) -> ! {
    eprintln!(
        "{}",
        serde_json::to_string_pretty(&err.to_json()).unwrap_or_else(|_| err.message.clone())
    );
    process::exit(1);
}

fn run_call(cli: &Cli, command: &str, mut args: Map<String, Value>) -> Value {
    if cli.dry_run
        && !matches!(
            command,
            "status" | "inspect" | "assets" | "tabs" | "studios"
        )
    {
        return json!({ "dryRun": true, "command": command });
    }
    for (k, v) in base_args(cli) {
        args.entry(k).or_insert(v);
    }
    match request(command, args) {
        Ok(val) => val,
        Err(err) => emit_err(&err),
    }
}

fn main() {
    let cli = Cli::parse();

    if matches!(cli.command, Commands::Mcp) {
        process::exit(mcp::serve_stdio());
    }

    let result: Value = match &cli.command {
        Commands::Start => {
            if cli.dry_run {
                json!({ "dryRun": true, "command": "start" })
            } else {
                match start_app() {
                    Ok(v) => v,
                    Err(e) => emit_err(&e),
                }
            }
        }
        Commands::Status => run_call(&cli, "status", Map::new()),
        Commands::Studios => run_call(&cli, "studios", Map::new()),
        Commands::Switch { studio } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            run_call(&cli, "switch", a)
        }
        Commands::Ensure { studio } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            run_call(&cli, "ensure", a)
        }
        Commands::Inspect {
            query,
            limit,
            offset,
            frame,
            interactive,
            selector,
            rects,
        } => {
            let mut a = Map::new();
            if let Some(q) = query {
                a.insert("query".into(), json!(q));
            }
            a.insert("limit".into(), json!(limit));
            if *offset > 0 {
                a.insert("offset".into(), json!(offset));
            }
            if let Some(f) = frame {
                a.insert("frame".into(), json!(f));
            }
            if *interactive {
                a.insert("interactive".into(), json!(true));
            }
            if let Some(s) = selector {
                a.insert("selector".into(), json!(s));
            }
            if *rects {
                a.insert("rects".into(), json!(true));
            }
            run_call(&cli, "inspect", a)
        }
        Commands::Dom { selector, limit } => {
            let mut a = Map::new();
            a.insert("selector".into(), json!(selector));
            a.insert("limit".into(), json!(limit));
            run_call(&cli, "dom", a)
        }
        Commands::Net {
            contains,
            res_type,
            since,
            limit,
            body,
        } => {
            let mut a = Map::new();
            if let Some(c) = contains {
                a.insert("contains".into(), json!(c));
            }
            if let Some(t) = res_type {
                a.insert("type".into(), json!(t));
            }
            if let Some(s) = since {
                a.insert("since".into(), json!(s));
            }
            a.insert("limit".into(), json!(limit));
            if *body {
                a.insert("body".into(), json!(true));
            }
            run_call(&cli, "net", a)
        }
        Commands::Images { min } => {
            let mut a = Map::new();
            a.insert("min".into(), json!(min));
            run_call(&cli, "images", a)
        }
        Commands::Click {
            target,
            selector,
            nth,
        } => {
            let mut a = Map::new();
            if let Some(sel) = selector {
                a.insert("selector".into(), json!(sel));
                a.insert("nth".into(), json!(nth));
            } else if let Some(r) = target {
                a.insert("ref".into(), json!(r));
            } else {
                emit_err(&BridgeError::simple("BAD_ARGS", "click requires a ref or --selector"));
            }
            run_call(&cli, "click", a)
        }
        Commands::Hover {
            target,
            selector,
            nth,
        } => {
            let mut a = Map::new();
            if let Some(sel) = selector {
                a.insert("selector".into(), json!(sel));
                a.insert("nth".into(), json!(nth));
            } else if let Some(r) = target {
                a.insert("ref".into(), json!(r));
            } else {
                emit_err(&BridgeError::simple("BAD_ARGS", "hover requires a ref or --selector"));
            }
            run_call(&cli, "hover", a)
        }
        Commands::Fill {
            target,
            text,
            selector,
            nth,
            value_flag,
        } => {
            let mut a = Map::new();
            if let Some(sel) = selector {
                a.insert("selector".into(), json!(sel));
                a.insert("nth".into(), json!(nth));
                let val = value_flag
                    .as_ref()
                    .or(text.as_ref())
                    .or(target.as_ref())
                    .cloned()
                    .unwrap_or_default();
                a.insert("text".into(), json!(val));
            } else if let (Some(r), Some(t)) = (target, value_flag.as_ref().or(text.as_ref())) {
                a.insert("ref".into(), json!(r));
                a.insert("text".into(), json!(t));
            } else {
                emit_err(&BridgeError::simple(
                    "BAD_ARGS",
                    "fill requires <REF> <TEXT> or --selector <CSS> <TEXT>",
                ));
            }
            run_call(&cli, "fill", a)
        }
        Commands::Type { text, delay } => {
            let mut a = Map::new();
            a.insert("text".into(), json!(text));
            a.insert("delay".into(), json!(delay));
            run_call(&cli, "type", a)
        }
        Commands::Press { key, modifiers } => {
            let mut a = Map::new();
            a.insert("key".into(), json!(key));
            a.insert("modifiers".into(), json!(modifiers));
            run_call(&cli, "press", a)
        }
        Commands::Scroll { delta } => {
            let mut a = Map::new();
            a.insert("delta".into(), json!(delta));
            run_call(&cli, "scroll", a)
        }
        Commands::Upload {
            selector,
            nth,
            args,
        } => {
            let mut a = Map::new();
            let files: Vec<String> = if let Some(sel) = selector {
                a.insert("selector".into(), json!(sel));
                a.insert("nth".into(), json!(nth));
                args.iter().map(|p| abs_path(Path::new(p))).collect()
            } else {
                if args.len() < 2 {
                    emit_err(&BridgeError::simple(
                        "BAD_ARGS",
                        "upload requires <REF> <FILE...>",
                    ));
                }
                a.insert("ref".into(), json!(args[0]));
                args[1..].iter().map(|p| abs_path(Path::new(p))).collect()
            };
            a.insert("files".into(), json!(files));
            run_call(&cli, "upload", a)
        }
        Commands::UploadPicker {
            selector,
            nth,
            args,
        } => {
            let mut a = Map::new();
            let files: Vec<String> = if let Some(sel) = selector {
                a.insert("selector".into(), json!(sel));
                a.insert("nth".into(), json!(nth));
                args.iter().map(|p| abs_path(Path::new(p))).collect()
            } else {
                if args.len() != 2 {
                    emit_err(&BridgeError::simple(
                        "BAD_ARGS",
                        "upload-picker requires <REF> <FILE>",
                    ));
                }
                a.insert("ref".into(), json!(args[0]));
                vec![abs_path(Path::new(&args[1]))]
            };
            a.insert("files".into(), json!(files));
            run_call(&cli, "upload-picker", a)
        }
        Commands::Wait {
            until,
            value,
            timeout,
            since,
            status,
            no_inspect,
        } => {
            let mut a = Map::new();
            a.insert("until".into(), json!(until));
            if let Some(v) = value {
                a.insert("value".into(), json!(v));
            }
            a.insert("timeout".into(), json!(timeout));
            if let Some(s) = since {
                a.insert("since".into(), json!(s));
            }
            if let Some(st) = status {
                a.insert("status".into(), json!(st));
            }
            if *no_inspect {
                a.insert("inspect".into(), json!(false));
            }
            run_call(&cli, "wait", a)
        }
        Commands::Viewport { width } => {
            let mut a = Map::new();
            a.insert("width".into(), json!(width));
            run_call(&cli, "viewport", a)
        }
        Commands::Tabs { action } => match action {
            TabsCmd::List => run_call(&cli, "tabs", Map::new()),
            TabsCmd::Select { id } => {
                let mut a = Map::new();
                a.insert("id".into(), json!(id));
                run_call(&cli, "select-tab", a)
            }
            TabsCmd::Close { id } => {
                let mut a = Map::new();
                a.insert("id".into(), json!(id));
                run_call(&cli, "close-tab", a)
            }
            TabsCmd::New { studio, url } => {
                let mut a = Map::new();
                a.insert("studio".into(), json!(studio));
                if let Some(u) = url {
                    a.insert("url".into(), json!(u));
                }
                run_call(&cli, "new-tab", a)
            }
        },
        Commands::Page { action } => match action {
            PageCmd::Navigate { url } => {
                let mut a = Map::new();
                a.insert("url".into(), json!(url));
                run_call(&cli, "navigate", a)
            }
            PageCmd::Reload => run_call(&cli, "reload", Map::new()),
            PageCmd::Back => run_call(&cli, "back", Map::new()),
            PageCmd::Forward => run_call(&cli, "forward", Map::new()),
        },
        Commands::Assets { action } => match action {
            AssetsCmd::List => run_call(&cli, "assets", Map::new()),
            AssetsCmd::Import { files } => {
                let mut a = Map::new();
                let resolved: Vec<String> = files.iter().map(|p| abs_path(p)).collect();
                a.insert("files".into(), json!(resolved));
                run_call(&cli, "import", a)
            }
        },
        Commands::Lease {
            studio,
            owner,
            shared,
        } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            a.insert("owner".into(), json!(owner));
            if *shared {
                a.insert("shared".into(), json!(true));
            }
            run_call(&cli, "lease", a)
        }
        Commands::Release {
            studio,
            owner,
            force,
            close,
        } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            if let Some(o) = owner {
                a.insert("owner".into(), json!(o));
            }
            if *force {
                a.insert("force".into(), json!(true));
            }
            if *close {
                a.insert("close".into(), json!(true));
            }
            run_call(&cli, "release", a)
        }
        Commands::ReleaseAll => run_call(&cli, "release-all", Map::new()),
        Commands::PauseAgents => run_call(&cli, "pause-agents", Map::new()),
        Commands::ResumeAgents => run_call(&cli, "resume-agents", Map::new()),
        Commands::Activity { limit } => {
            let mut a = Map::new();
            a.insert("limit".into(), json!(limit));
            run_call(&cli, "activity", a)
        }
        Commands::Suspend { studio } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            run_call(&cli, "suspend", a)
        }
        Commands::Wake { studio } => {
            let mut a = Map::new();
            a.insert("studio".into(), json!(studio));
            run_call(&cli, "wake", a)
        }
        Commands::SuspendSettings {
            enabled,
            idle_minutes,
        } => {
            let mut a = Map::new();
            if let Some(e) = enabled {
                a.insert("enabled".into(), json!(e));
            }
            if let Some(m) = idle_minutes {
                a.insert("idleMinutes".into(), json!(m));
            }
            run_call(&cli, "suspend-settings", a)
        }
        Commands::StudiosConfig => run_call(&cli, "studios-config", Map::new()),
        Commands::StudioSave {
            id,
            name,
            url,
            shareable,
            enabled,
            idle_minutes,
            icon,
        } => {
            let mut a = Map::new();
            a.insert("id".into(), json!(id));
            a.insert("name".into(), json!(name));
            a.insert("url".into(), json!(url));
            if let Some(s) = shareable {
                a.insert("shareable".into(), json!(s));
            }
            if let Some(e) = enabled {
                a.insert("enabled".into(), json!(e));
            }
            if let Some(m) = idle_minutes {
                a.insert("idleMinutes".into(), json!(m));
            }
            if let Some(i) = icon {
                a.insert("icon".into(), json!(i));
            }
            run_call(&cli, "studio-save", a)
        }
        Commands::StudioRemove { id } => {
            let mut a = Map::new();
            a.insert("id".into(), json!(id));
            run_call(&cli, "studio-remove", a)
        }
        Commands::Storage => run_call(&cli, "storage", Map::new()),
        Commands::Panels {
            sidebar,
            bottom,
            sidebar_width,
            bottom_height,
            studios_height,
        } => {
            let mut a = Map::new();
            if let Some(s) = sidebar {
                a.insert("sidebar".into(), json!(s == "show"));
            }
            if let Some(b) = bottom {
                a.insert("bottom".into(), json!(b == "show"));
            }
            if let Some(w) = sidebar_width {
                a.insert("sidebarWidth".into(), json!(w));
            }
            if let Some(h) = bottom_height {
                a.insert("bottomHeight".into(), json!(h));
            }
            if let Some(h) = studios_height {
                a.insert("studiosHeight".into(), json!(h));
            }
            run_call(&cli, "panels", a)
        }
        Commands::Appearance {
            mode,
            theme,
            accent,
            background,
            foreground,
            font,
            reset,
        } => {
            let mut a = Map::new();
            if let Some(m) = mode {
                a.insert("mode".into(), json!(m));
            }
            if let Some(t) = theme {
                a.insert("theme".into(), json!(t));
                a.insert("accent".into(), accent.clone().map(Value::String).unwrap_or(Value::Null));
                a.insert("background".into(), background.clone().map(Value::String).unwrap_or(Value::Null));
                a.insert("foreground".into(), foreground.clone().map(Value::String).unwrap_or(Value::Null));
            } else {
                if let Some(v) = accent {
                    a.insert("accent".into(), json!(v));
                }
                if let Some(v) = background {
                    a.insert("background".into(), json!(v));
                }
                if let Some(v) = foreground {
                    a.insert("foreground".into(), json!(v));
                }
            }
            if let Some(f) = font {
                a.insert("font".into(), json!(f));
            }
            if *reset {
                a.insert("reset".into(), json!(true));
            }
            run_call(&cli, "appearance", a)
        }
        Commands::Screenshot {
            path,
            shell,
            annotate,
            ref_id,
            selector,
        } => {
            let mut a = Map::new();
            if let Some(p) = path {
                a.insert("path".into(), json!(abs_path(Path::new(p))));
            }
            if *shell {
                a.insert("shell".into(), json!(true));
            }
            if *annotate {
                a.insert("annotate".into(), json!(true));
            }
            if let Some(r) = ref_id {
                a.insert("ref".into(), json!(r));
            }
            if let Some(s) = selector {
                a.insert("selector".into(), json!(s));
            }
            run_call(&cli, "screenshot", a)
        }
        Commands::Preview { action } => match action {
            PreviewCmd::Recipes => json!({
                "recipes": [{ "id": "website", "source": "Electron native WebContents.capturePage" }],
                "modes": ["static"]
            }),
            PreviewCmd::Capture { out } => {
                if cli.dry_run {
                    json!({ "dryRun": true, "command": "preview capture" })
                } else {
                    let root = match data_root() {
                        Ok(r) => r,
                        Err(e) => emit_err(&e),
                    };
                    let stamp = format!("{:x}", Utc::now().timestamp_nanos_opt().unwrap_or(0));
                    let bundle = out
                        .clone()
                        .unwrap_or_else(|| root.join("previews").join(format!("bundle-{}", &stamp[stamp.len().saturating_sub(12)..])));
                    if bundle.exists() {
                        emit_err(&BridgeError::simple(
                            "BAD_ARGS",
                            "Bundle directory already exists; choose a new path.",
                        ));
                    }
                    let art_dir = bundle.join("artifacts");
                    if let Err(e) = fs::create_dir_all(&art_dir) {
                        emit_err(&BridgeError::simple("IO_ERROR", e.to_string()));
                    }
                    let shot_path = art_dir.join("website.png");
                    let mut sa = Map::new();
                    sa.insert("path".into(), json!(abs_path(&shot_path)));
                    let capture = run_call(&cli, "screenshot", sa);
                    let st = run_call(&cli, "status", Map::new());
                    let bytes = fs::read(&shot_path).unwrap_or_default();
                    let fp = hex::encode(Sha256::digest(&bytes));
                    let active = st.get("active").and_then(|v| v.as_str()).unwrap_or("unknown");
                    let summary = json!({
                        "headline": "Native AuTomato website capture",
                        "facts": {
                            "active": active,
                            "width": capture["width"],
                            "height": capture["height"]
                        },
                        "warnings": []
                    });
                    let manifest = json!({
                        "protocol_version": "preview-bundle/v1",
                        "bundle_id": bundle.file_name().and_then(|n| n.to_str()).unwrap_or("bundle"),
                        "bundle_kind": "capture",
                        "software": "automato",
                        "recipe": "website",
                        "status": "ok",
                        "created_at": Utc::now().to_rfc3339(),
                        "generator": {
                            "entry_point": "automato",
                            "harness_version": env!("CARGO_PKG_VERSION"),
                            "command": "preview capture",
                            "backend": "Electron WebContents.capturePage"
                        },
                        "source": { "capture_fingerprint": format!("sha256:{fp}"), "studio": active },
                        "artifacts": [{
                            "artifact_id": "website",
                            "role": "hero",
                            "path": "artifacts/website.png",
                            "kind": "image",
                            "media_type": "image/png",
                            "width": capture["width"],
                            "height": capture["height"],
                            "bytes": capture["bytes"]
                        }],
                        "summary_path": "summary.json"
                    });
                    let _ = fs::write(
                        bundle.join("manifest.json"),
                        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
                    );
                    let _ = fs::write(
                        bundle.join("summary.json"),
                        serde_json::to_string_pretty(&summary).unwrap_or_default(),
                    );
                    let mut out_obj = capture.as_object().cloned().unwrap_or_default();
                    out_obj.insert("_bundle_dir".into(), json!(abs_path(&bundle)));
                    out_obj.insert("_manifest_path".into(), json!(abs_path(&bundle.join("manifest.json"))));
                    out_obj.insert("summary_path".into(), json!(abs_path(&bundle.join("summary.json"))));
                    Value::Object(out_obj)
                }
            }
            PreviewCmd::Latest => {
                let root = match data_root() {
                    Ok(r) => r,
                    Err(e) => emit_err(&e),
                };
                let previews = root.join("previews");
                let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
                if let Ok(entries) = fs::read_dir(&previews) {
                    for entry in entries.flatten() {
                        let m = entry.path().join("manifest.json");
                        if let Ok(meta) = fs::metadata(&m) {
                            if let Ok(mtime) = meta.modified() {
                                if best.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
                                    best = Some((mtime, m));
                                }
                            }
                        }
                    }
                }
                match best {
                    Some((_, manifest)) => json!({
                        "_bundle_dir": abs_path(manifest.parent().unwrap_or(Path::new("."))),
                        "_manifest_path": abs_path(&manifest)
                    }),
                    None => emit_err(&BridgeError::simple(
                        "NOT_FOUND",
                        "No preview bundle. Run `automato preview capture` first.",
                    )),
                }
            }
        },
        Commands::Notify {
            title,
            body,
            silent,
        } => {
            let mut a = Map::new();
            a.insert("title".into(), json!(title));
            a.insert("body".into(), json!(body));
            if *silent {
                a.insert("silent".into(), json!(true));
            }
            run_call(&cli, "notify", a)
        }
        Commands::Devtools => run_call(&cli, "devtools", Map::new()),
        Commands::CheckUpdates => run_call(&cli, "check-updates", Map::new()),
        Commands::Window { action } => {
            let mut a = Map::new();
            a.insert("action".into(), json!(action));
            run_call(&cli, "window", a)
        }
        Commands::Batch {
            file,
            continue_on_error,
        } => {
            let raw = if let Some(path) = file {
                fs::read_to_string(path).unwrap_or_else(|e| {
                    emit_err(&BridgeError::simple("IO_ERROR", format!("Failed reading batch file: {e}")))
                })
            } else {
                let mut buf = String::new();
                let _ = io::stdin().read_to_string(&mut buf);
                buf
            };
            let cleaned = raw.trim_start_matches('\u{feff}').trim();
            let steps: Value = serde_json::from_str(cleaned).unwrap_or_else(|e| {
                emit_err(&BridgeError::simple("BAD_ARGS", format!("Batch input must be a JSON array of steps: {e}")))
            });
            let mut a = Map::new();
            a.insert("steps".into(), steps);
            a.insert("stopOnError".into(), json!(!continue_on_error));
            run_call(&cli, "batch", a)
        }
        Commands::Quit => run_call(&cli, "quit", Map::new()),
        Commands::TestState => run_call(&cli, "test-state", Map::new()),
        Commands::Mcp => unreachable!(),
    };

    emit_ok(&result);
}
