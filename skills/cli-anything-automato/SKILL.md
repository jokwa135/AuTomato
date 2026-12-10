---
name: cli-anything-automato
description: Navigate and automate the local AuTomato desktop workspace (Higgsfield, Flow, Symphony, TikTok Studio, CapCut Web, ClipScript, TikTok Shop, Shopee, plus custom studios) using the fast Rust CLI (`automato.exe`) or native MCP server (`automato mcp`).
---

# AuTomato Local App (v0.4.0)

Control the local AuTomato Electron workspace through its standalone Rust CLI (`automato.exe`) or native MCP server (`automato mcp`). No Python runtime is required.

## Setup and discovery

`automato.exe` is bundled inside AuTomato at `<install>\resources\bin\automato.exe` (with `<install>\automato.cmd` beside `AuTomato.exe`).

- Discovers the active workspace automatically via `AUTOMATO_DATA_DIR`, `AUTOMATO_CONFIG_DIR`, or `%LOCALAPPDATA%\AuTomato\storage-location.json`.
- `AUTOMATO_APP_ROOT` selects a source checkout; `AUTOMATO_APP_EXECUTABLE` overrides the app executable.
- Set `AUTOMATO_AGENT=<name>` for multi-agent background operation (`switch` automatically becomes background `ensure`, and every command carries `owner` + `ownerPid`).

## Key Commands

```powershell
automato start
automato status
automato studios
automato switch flow
automato inspect --interactive --rects
automato dom "button"
automato click REF
automato click --selector "button[type=submit]"
automato fill REF "Your text"
automato fill --selector "textarea" "Your text"
automato type "#hashtag" --delay 60
automato wait text "Completed" --timeout 30
automato wait selector ".result-card" --timeout 20
automato wait download --timeout 120
automato net --contains "/api/" --body
automato screenshot /path/to/annotated.png --annotate
automato notify "Batch complete" "All clips ready"
automato batch --file /path/to/steps.json
automato mcp
```

### Multi-Agent Concurrency & Safety

- `--peek` executes read-only commands (`inspect`, `dom`, `net`, `images`, `screenshot`) without acquiring or blocking another agent's lease.
- Leases store `ownerPid` and auto-release if the owning process exits.
- `pause-agents` / `resume-agents` and `release-all` let users or coordinators pause mutating commands cleanly.
- `studios-config`, `studio-save`, and `studio-remove` manage studios stored in `studios.json`.

### Native MCP Server

Run `automato mcp` over stdio to expose typed tools (`automato_status`, `automato_inspect`, `automato_dom`, `automato_net`, `automato_click`, `automato_fill`, `automato_wait`, `automato_batch`, `automato_screenshot`, `automato_notify`, etc.) over a persistent NDJSON pipe connection.

## Version

0.4.0
