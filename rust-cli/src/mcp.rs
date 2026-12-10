use crate::bridge::{start_app, PersistentClient};
use serde_json::{json, Map, Value};
use std::io::{self, BufRead, Write};

fn tool_def(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": properties,
            "required": required
        }
    })
}

fn tool_catalog() -> Value {
    json!([
        tool_def("automato_start", "Launch AuTomato if not running and return status.", json!({}), &[]),
        tool_def("automato_status", "Return active studio, tabs, leases, auth states, and paths.", json!({}), &[]),
        tool_def("automato_studios", "List studios with loaded, suspended, authState, and lease info.", json!({}), &[]),
        tool_def("automato_switch", "Switch on-screen studio (or background-ensure when AUTOMATO_AGENT is set).", json!({
            "studio": { "type": "string", "description": "Studio ID (e.g. higgsfield, flow, symphony, tiktok, capcut, clipscript, shop, shopee)" },
            "owner": { "type": "string" }
        }), &["studio"]),
        tool_def("automato_ensure", "Wake or open a studio in the background without changing what is on screen.", json!({
            "studio": { "type": "string" },
            "owner": { "type": "string" }
        }), &["studio"]),
        tool_def("automato_inspect", "Inspect accessibility tree and hidden file inputs; returns refs for clicking/filling.", json!({
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "query": { "type": "string" },
            "limit": { "type": "integer", "default": 250 },
            "offset": { "type": "integer", "default": 0 },
            "frame": { "type": "string" },
            "interactive": { "type": "boolean", "description": "Return only interactive controls + landmarks (70-85% smaller)" },
            "selector": { "type": "string", "description": "Scope inspection to a CSS selector container" },
            "rects": { "type": "boolean", "description": "Include bounding boxes" },
            "peek": { "type": "boolean", "description": "Read-only without acquiring or blocking a lease" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_dom", "Query DOM elements by CSS selector and return live clickable refs + rects.", json!({
            "selector": { "type": "string" },
            "limit": { "type": "integer", "default": 50 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "peek": { "type": "boolean" },
            "owner": { "type": "string" }
        }), &["selector"]),
        tool_def("automato_net", "Inspect recent network requests and optional captured JSON response bodies.", json!({
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "contains": { "type": "string" },
            "type": { "type": "string" },
            "since": { "type": "integer" },
            "limit": { "type": "integer", "default": 50 },
            "body": { "type": "boolean", "description": "Enable/return captured JSON/text response bodies" },
            "peek": { "type": "boolean" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_images", "List page images and CSS background image URLs with dimensions.", json!({
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "min": { "type": "integer", "default": 0 },
            "peek": { "type": "boolean" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_click", "Click an element by ref or CSS selector.", json!({
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "nth": { "type": "integer", "default": 0 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_hover", "Hover over an element by ref or CSS selector.", json!({
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "nth": { "type": "integer", "default": 0 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_fill", "Replace text in an input/textarea/contenteditable by ref or CSS selector.", json!({
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "nth": { "type": "integer", "default": 0 },
            "text": { "type": "string" },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["text"]),
        tool_def("automato_type", "Type text character-by-character at the caret (for hashtag pickers/editors).", json!({
            "text": { "type": "string" },
            "delay": { "type": "integer", "default": 60 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["text"]),
        tool_def("automato_press", "Send a keyboard key (Enter, Tab, Escape, Backspace, Delete, Space, Arrow*, or 1 char).", json!({
            "key": { "type": "string" },
            "modifiers": { "type": "integer", "default": 0 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["key"]),
        tool_def("automato_scroll", "Scroll vertically in pixels (negative scrolls up).", json!({
            "delta": { "type": "integer", "default": 600 },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_upload", "Attach local files to a file input by ref or CSS selector.", json!({
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "nth": { "type": "integer", "default": 0 },
            "files": { "type": "array", "items": { "type": "string" } },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["files"]),
        tool_def("automato_upload_picker", "Click an upload button and intercept the OS file chooser with one local file.", json!({
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "nth": { "type": "integer", "default": 0 },
            "files": { "type": "array", "items": { "type": "string" } },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["files"]),
        tool_def("automato_wait", "Event-driven wait for idle, url-contains, text, text-gone, selector, selector-gone, download, or network.", json!({
            "until": { "type": "string", "enum": ["idle", "url-contains", "text", "text-gone", "selector", "selector-gone", "download", "network"] },
            "value": { "type": "string" },
            "timeout": { "type": "integer", "default": 20 },
            "since": { "type": "integer" },
            "status": { "type": "integer" },
            "inspect": { "type": "boolean" },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["until"]),
        tool_def("automato_navigate", "Navigate a studio tab to an http/https URL.", json!({
            "url": { "type": "string" },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "owner": { "type": "string" }
        }), &["url"]),
        tool_def("automato_screenshot", "Capture PNG screenshot (full tab, cropped element, or Set-of-Marks annotated).", json!({
            "path": { "type": "string" },
            "shell": { "type": "boolean" },
            "annotate": { "type": "boolean", "description": "Draw numbered Set-of-Marks ref badges on interactive elements" },
            "ref": { "type": "string" },
            "selector": { "type": "string" },
            "studio": { "type": "string" },
            "tab": { "type": "integer" },
            "peek": { "type": "boolean" },
            "owner": { "type": "string" }
        }), &[]),
        tool_def("automato_batch", "Execute a sequence of bridge commands in one round-trip.", json!({
            "steps": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string" },
                        "args": { "type": "object" }
                    },
                    "required": ["command"]
                }
            },
            "stopOnError": { "type": "boolean", "default": true },
            "studio": { "type": "string" },
            "owner": { "type": "string" }
        }), &["steps"]),
        tool_def("automato_lease", "Acquire a studio or shared-tab lease for an agent.", json!({
            "studio": { "type": "string" },
            "owner": { "type": "string" },
            "shared": { "type": "boolean" }
        }), &["studio", "owner"]),
        tool_def("automato_release", "Release a held lease on a studio.", json!({
            "studio": { "type": "string" },
            "owner": { "type": "string" },
            "close": { "type": "boolean" }
        }), &["studio", "owner"]),
        tool_def("automato_notify", "Send a native desktop toast notification via AuTomato.", json!({
            "title": { "type": "string" },
            "body": { "type": "string" },
            "studio": { "type": "string" },
            "silent": { "type": "boolean" }
        }), &["title", "body"]),
        tool_def("automato_assets", "List files in AuTomato's assets and downloads folders.", json!({}), &[]),
        tool_def("automato_tabs", "List, select, open, or close studio tabs.", json!({
            "action": { "type": "string", "enum": ["list", "select", "close", "new"], "default": "list" },
            "id": { "type": "integer" },
            "studio": { "type": "string" },
            "url": { "type": "string" },
            "owner": { "type": "string" }
        }), &[])
    ])
}

fn dispatch_tool(client: &mut PersistentClient, name: &str, args: Map<String, Value>) -> Value {
    let result = match name {
        "automato_start" => start_app(),
        "automato_status" => client.call("status", args),
        "automato_studios" => client.call("studios", args),
        "automato_switch" => client.call("switch", args),
        "automato_ensure" => client.call("ensure", args),
        "automato_inspect" => client.call("inspect", args),
        "automato_dom" => client.call("dom", args),
        "automato_net" => client.call("net", args),
        "automato_images" => client.call("images", args),
        "automato_click" => client.call("click", args),
        "automato_hover" => client.call("hover", args),
        "automato_fill" => client.call("fill", args),
        "automato_type" => client.call("type", args),
        "automato_press" => client.call("press", args),
        "automato_scroll" => client.call("scroll", args),
        "automato_upload" => client.call("upload", args),
        "automato_upload_picker" => client.call("upload-picker", args),
        "automato_wait" => client.call("wait", args),
        "automato_navigate" => client.call("navigate", args),
        "automato_screenshot" => client.call("screenshot", args),
        "automato_batch" => client.call("batch", args),
        "automato_lease" => client.call("lease", args),
        "automato_release" => client.call("release", args),
        "automato_notify" => client.call("notify", args),
        "automato_assets" => client.call("assets", args),
        "automato_tabs" => {
            let action = args
                .get("action")
                .and_then(|v| v.as_str())
                .unwrap_or("list")
                .to_string();
            let cmd = match action.as_str() {
                "select" => "select-tab",
                "close" => "close-tab",
                "new" => "new-tab",
                _ => "tabs",
            };
            client.call(cmd, args)
        }
        _ => {
            return json!({
                "isError": true,
                "content": [{ "type": "text", "text": format!("Unknown MCP tool: {name}") }]
            });
        }
    };

    match result {
        Ok(val) => json!({
            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&val).unwrap_or_else(|_| "{}".into()) }]
        }),
        Err(err) => json!({
            "isError": true,
            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&err.to_json()).unwrap_or_else(|_| err.message.clone()) }]
        }),
    }
}

pub fn serve_stdio() -> i32 {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut client = PersistentClient::new_persistent();

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                let _ = writeln!(stdout, "{err}");
                let _ = stdout.flush();
                continue;
            }
        };

        let id = req.get("id").cloned();
        let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

        // Notifications have no id and require no response.
        if id.is_none() {
            continue;
        }

        let response = match method {
            "initialize" => {
                let proto = params
                    .get("protocolVersion")
                    .and_then(|v| v.as_str())
                    .unwrap_or("2024-11-05");
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": proto,
                        "capabilities": { "tools": {} },
                        "serverInfo": { "name": "automato", "version": env!("CARGO_PKG_VERSION") }
                    }
                })
            }
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            "tools/list" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": tool_catalog() }
            }),
            "tools/call" => {
                let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let tool_args = params
                    .get("arguments")
                    .and_then(|v| v.as_object())
                    .cloned()
                    .unwrap_or_default();
                let res = dispatch_tool(&mut client, tool_name, tool_args);
                json!({ "jsonrpc": "2.0", "id": id, "result": res })
            }
            _ => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {method}") }
            }),
        };

        if writeln!(stdout, "{response}").is_err() || stdout.flush().is_err() {
            break;
        }
    }
    0
}
