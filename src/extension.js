const vscode = require("vscode");
const { exec } = require("child_process");
const { existsSync } = require("fs");
const path = require("path");
const os = require("os");

const SCRIPT_LOCATIONS = [
  path.join(os.homedir(), ".claude", "claude_status.py"),
  path.join(os.homedir(), ".claude-pulse", "claude_status.py"),
];

const PYTHON_LOCATIONS =
  process.platform === "win32"
    ? ["python3", "python", "py"]
    : [
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3",
        "/usr/bin/python3",
        "python3",
      ];

let statusItem;
let timer;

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
    if (idx >= PYTHON_LOCATIONS.length) return callback(null);
    const py = PYTHON_LOCATIONS[idx++];
    exec(`"${py}" --version`, { timeout: 5000 }, (err) => {
      if (!err) return callback(py);
      tryNext();
    });
  }
  tryNext();
}

function stripAnsi(str) {
  return str.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "");
}

function cleanBarChars(str) {
  return str
    .replace(
      /[━─═▀▄█░▓▒■□◆◇●○╸╺┃│╋┅┉▪▫⬤◯★☆⬥◈⬡⬢⏹⏺⬛⬜]/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

function getColor(text) {
  const pcts = [...text.matchAll(/(\d+)%/g)].map((m) => parseInt(m[1], 10));
  const maxPct = pcts.length > 0 ? Math.max(...pcts) : 0;
  if (maxPct >= 90) return new vscode.ThemeColor("statusBarItem.errorForeground");
  if (maxPct >= 70) return new vscode.ThemeColor("statusBarItem.warningForeground");
  return undefined;
}

function update(pythonPath, scriptPath) {
  const cmd = `echo "{}" | "${pythonPath}" "${scriptPath}"`;
  const env = {
    HOME: os.homedir(),
    PATH: process.platform === "win32"
      ? process.env.PATH
      : `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
    TERM: "xterm-256color",
  };

  exec(cmd, { timeout: 15000, shell: true, env }, (err, stdout, stderr) => {
    if (err) {
      statusItem.text = "$(warning) Claude: script error";
      statusItem.tooltip = `Error: ${(stderr || err.message || "unknown").substring(0, 200)}`;
      return;
    }

    const text = cleanBarChars(stripAnsi(stdout));
    if (text) {
      statusItem.text = "$(pulse) " + text;
      statusItem.color = getColor(text);
      statusItem.tooltip = "Claude Code Usage — click to refresh";
    } else {
      statusItem.text = "$(pulse) Claude: no data";
      statusItem.tooltip = "No usage data available";
    }
  });
}

function activate(context) {
  const config = vscode.workspace.getConfiguration("claudeUsageBar");
  const alignment =
    config.get("alignment") === "right"
      ? vscode.StatusBarAlignment.Right
      : vscode.StatusBarAlignment.Left;
  const intervalMs = (config.get("refreshInterval") || 30) * 1000;

  statusItem = vscode.window.createStatusBarItem(alignment, 0);
  statusItem.command = "claudeUsageBar.refresh";
  statusItem.text = "$(loading~spin) Claude usage...";
  statusItem.tooltip = "Claude Code Usage — loading...";
  statusItem.show();
  context.subscriptions.push(statusItem);

  const scriptPath = findScript();
  if (!scriptPath) {
    statusItem.text = "$(warning) Claude: claude-pulse not found";
    statusItem.tooltip =
      "Install claude-pulse first: curl -fsSL https://raw.githubusercontent.com/NoobyGains/claude-pulse/main/install.sh | sh";
    return;
  }

  findPython((pythonPath) => {
    if (!pythonPath) {
      statusItem.text = "$(warning) Claude: Python 3 not found";
      statusItem.tooltip = "Install Python 3 or set claudeUsageBar.pythonPath in settings";
      return;
    }

    const doUpdate = () => update(pythonPath, scriptPath);

    // Register refresh command
    context.subscriptions.push(
      vscode.commands.registerCommand("claudeUsageBar.refresh", doUpdate)
    );

    // First update after 1s, then on interval
    setTimeout(doUpdate, 1000);
    timer = setInterval(doUpdate, intervalMs);
    context.subscriptions.push({
      dispose() {
        if (timer) clearInterval(timer);
      },
    });
  });
}

function deactivate() {
  if (timer) clearInterval(timer);
}

module.exports = { activate, deactivate };
