# Claude Usage Bar

Real-time Claude Code token usage in your VSCode status bar.

![Screenshot](images/screenshot.png)

## What it shows

- **Session usage** — how much of your 5-hour rate limit block you've used
- **Weekly usage** — 7-day rolling usage across all models
- **Context window** — how full Claude's memory is
- **Active model** — Opus 4.6, Sonnet 4.5, etc.
- **Color alerts** — yellow at 70%, red at 90%

Updates every 30 seconds. Click the status bar item to force refresh.

## Prerequisites

This extension is a VSCode wrapper for [claude-pulse](https://github.com/NoobyGains/claude-pulse). Install it first:

```bash
curl -fsSL https://raw.githubusercontent.com/NoobyGains/claude-pulse/main/install.sh | sh
```

You also need:
- Python 3.9+ (auto-detected)
- Claude Code CLI installed and authenticated

## Install

### From VSIX (pre-release)

```bash
# Download the .vsix from Releases, then:
code --install-extension claude-usage-bar-0.1.0.vsix
```

### From source

```bash
git clone https://github.com/olegische/claude-usage-bar.git
cd claude-usage-bar
npm install
npx vsce package --allow-missing-repository
code --install-extension claude-usage-bar-0.1.0.vsix
```

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `claudeUsageBar.refreshInterval` | `30` | Refresh interval in seconds (10–300) |
| `claudeUsageBar.alignment` | `left` | Status bar position: `left` or `right` |
| `claudeUsageBar.pythonPath` | auto | Path to Python 3 binary |
| `claudeUsageBar.scriptPath` | auto | Path to `claude_status.py` |

## How it works

1. Extension starts when VSCode finishes loading
2. Finds `claude_status.py` (installed by claude-pulse) and Python 3
3. Runs the script every N seconds, parses ANSI output into clean text
4. Displays result in the status bar with color-coded alerts

The script reads usage data from Anthropic's OAuth API using your existing Claude Code credentials. No API keys needed.

## License

MIT
