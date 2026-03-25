const vscode = require("vscode");
const { exec, execFile } = require("child_process");
const { existsSync } = require("fs");
const path = require("path");
const os = require("os");

const SCRIPT_LOCATIONS = [
  path.join(os.homedir(), ".claude", "claude_status.py"),
  path.join(os.homedir(), ".claude-pulse", "claude_status.py"),
];

const PYTHON_CANDIDATES =
  process.platform === "win32"
    ? ["python3", "python", "py"]
    : [
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3",
        "/usr/bin/python3",
        "python3",
      ];

// Strip ANSI escape sequences from terminal output.
function stripAnsi(str) {
  return str.replace(
    /[\u001B\u009B][#();?[]*(?:\d{1,4}(?:;\d{0,4})*)?[\d<=>A-ORZcf-nqry]/g,
    ""
  );
}

// Remove progress-bar glyphs (box-drawing, block elements, symbols, emoji)
// so only human-readable text remains.
function cleanBarChars(str) {
  return str
    .replace(
      /[\u2500-\u257F\u2580-\u259F\u25A0-\u25FF\u2B1A-\u2B55\u23F9-\u23FA\u2B1B-\u2B1C\u2764]/g,
      ""
    )
    .replace(
      /[\u{1F534}\u{1F535}\u{1F7E0}-\u{1F7EB}\u{1F532}\u{1F533}\u{26AA}\u{26AB}\u{2B24}]/gu,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

// Remove unwanted segments: Context and update indicators.
function stripSegments(str) {
  return str
    .replace(/\|\s*C(ontext)?\s[^|]*/gi, "")
    .replace(/C(ontext)?\s+\d+(\.\d+)?%\s*(\|\s*)?/gi, "")
    .replace(/\u2191\s*Claude\s*(Update)?/gi, "")
    .replace(/\s*\|\s*$/, "")
    .replace(/^\s*\|\s*/, "")
    .replace(/\|\s*\|/g, "|")
    .replace(/\s+/g, " ")
    .trim();
}

// Format elapsed seconds into a short human-readable string.
function formatAge(seconds) {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

// Return a ThemeColor based on the highest percentage found in text.
function getColor(text) {
  const pcts = [...text.matchAll(/(\d+)%/g)].map((m) => parseInt(m[1], 10));
  const maxPct = pcts.length > 0 ? Math.max(...pcts) : 0;
  if (maxPct >= 90)
    return new vscode.ThemeColor("statusBarItem.errorForeground");
  if (maxPct >= 70)
    return new vscode.ThemeColor("statusBarItem.warningForeground");
  return undefined;
}

function findScript() {
  const config = vscode.workspace.getConfiguration("claudeUsageBar");
  const custom = config.get("scriptPath");
  if (custom && existsSync(custom)) return custom;

  for (const loc of SCRIPT_LOCATIONS) {
    if (existsSync(loc)) return loc;
  }
  return null;
}

function findPython(callback) {
  const config = vscode.workspace.getConfiguration("claudeUsageBar");
  const custom = config.get("pythonPath");
  if (custom) return callback(custom);

  let idx = 0;
  function tryNext() {
    if (idx >= PYTHON_CANDIDATES.length) return callback(null);
    const candidate = PYTHON_CANDIDATES[idx++];
    exec(`"${candidate}" --version`, { timeout: 5000 }, (err) => {
      if (!err) return callback(candidate);
      tryNext();
    });
  }
  tryNext();
}

let statusItem;
let timer;
let ageTimer;
let updating = false;
let lastGoodText = "";
let lastUpdateTime = 0;

// Refresh the age suffix on the status bar without re-running the script.
function refreshAge() {
  if (!lastGoodText || !lastUpdateTime) return;
  const age = (Date.now() - lastUpdateTime) / 1000;
  const display = `${lastGoodText} | ${formatAge(age)}`;
  statusItem.text = "$(pulse) " + display;
  statusItem.color = getColor(lastGoodText);
}

function applyText(raw) {
  const stripped = stripSegments(raw);
  if (stripped) {
    lastGoodText = stripped;
    lastUpdateTime = Date.now();
    refreshAge();
    statusItem.tooltip = "Claude Code usage (click to refresh)";
  } else {
    statusItem.text = "$(pulse) Claude: no data";
    statusItem.tooltip = "No usage data available yet";
  }
}

function update(pythonPath, scriptPath) {
  // Prevent overlapping invocations that can trigger 429 rate-limit errors.
  if (updating) return;
  updating = true;

  const env = Object.assign({}, process.env, { TERM: "xterm-256color" });

  const child = execFile(
    pythonPath,
    [scriptPath],
    { timeout: 15000, env },
    (err, stdout, stderr) => {
      updating = false;

      if (err) {
        // Fallback to last known good data on error (including 429).
        if (lastGoodText) {
          refreshAge();
          return;
        }
        statusItem.text = "$(warning) Claude: script error";
        statusItem.tooltip =
          "Error: " +
          (stderr || err.message || "unknown error").replace(/\n/g, " ").substring(0, 200);
        return;
      }

      const text = cleanBarChars(stripAnsi(stdout));
      // If the script returned an error line, fall back to cached data.
      if (!text || /API error|error|unavailable/i.test(text)) {
        if (lastGoodText) {
          refreshAge();
          return;
        }
      }
      applyText(text);
    }
  );

  // Feed empty JSON on stdin so the script doesn't hang waiting for input.
  child.stdin.write("{}");
  child.stdin.end();
}

function activate(context) {
  const config = vscode.workspace.getConfiguration("claudeUsageBar");
  const alignment =
    config.get("alignment") === "right"
      ? vscode.StatusBarAlignment.Right
      : vscode.StatusBarAlignment.Left;
  const intervalMs = (config.get("refreshInterval") || 60) * 1000;

  statusItem = vscode.window.createStatusBarItem(alignment, 0);
  statusItem.command = "claudeUsageBar.refresh";
  statusItem.text = "$(loading~spin) Claude usage...";
  statusItem.tooltip = "Claude Code usage - loading...";
  statusItem.show();
  context.subscriptions.push(statusItem);

  // Register the refresh command early so it never errors if invoked
  // before Python/script detection completes.
  const refreshCommand = vscode.commands.registerCommand(
    "claudeUsageBar.refresh",
    () => {
      // Will be replaced once pythonPath/scriptPath are resolved.
      statusItem.text = "$(loading~spin) Claude usage...";
    }
  );
  context.subscriptions.push(refreshCommand);

  const scriptPath = findScript();
  if (!scriptPath) {
    statusItem.text = "$(warning) claude-pulse not installed";
    statusItem.tooltip =
      "Install claude-pulse: curl -fsSL https://raw.githubusercontent.com/NoobyGains/claude-pulse/main/install.sh | sh";
    return;
  }

  findPython((pythonPath) => {
    if (!pythonPath) {
      statusItem.text = "$(warning) Python 3 not found";
      statusItem.tooltip =
        "Install Python 3 or set claudeUsageBar.pythonPath in settings";
      return;
    }

    const doUpdate = () => update(pythonPath, scriptPath);

    // Replace the placeholder refresh command with the real one.
    refreshCommand.dispose();
    context.subscriptions.push(
      vscode.commands.registerCommand("claudeUsageBar.refresh", doUpdate)
    );

    setTimeout(doUpdate, 1000);
    timer = setInterval(doUpdate, intervalMs);

    // Tick the age indicator every 10 seconds between real refreshes.
    ageTimer = setInterval(refreshAge, 10000);

    context.subscriptions.push({
      dispose() {
        if (timer) clearInterval(timer);
        if (ageTimer) clearInterval(ageTimer);
      },
    });
  });
}

function deactivate() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (ageTimer) {
    clearInterval(ageTimer);
    ageTimer = null;
  }
}

module.exports = { activate, deactivate };
