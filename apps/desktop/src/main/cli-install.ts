// Installs the ~/.local/bin/pibrowser-cli launcher (ADR 0028). The launcher runs the app's
// bundled CLI entry with Electron in Node mode, so it needs neither a system Node nor a PATH
// entry into the app bundle. Explicit, app-managed and idempotent: unchanged content is left
// alone, and a file without our marker is never overwritten.

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const windows = process.platform === "win32";
export const CLI_BIN_NAME = windows ? "pibrowser-cli.cmd" : "pibrowser-cli";
export const CLI_MARKER = windows ? "rem Managed by pibrowser (Windows CLI)" : "# Managed by PI 浏览器 (pibrowser): rewritten on app launch; do not edit.";

export interface CliLauncherOptions {
  /** Electron executable that runs the CLI entry in Node mode. */
  executable: string;
  /** Absolute path of the bundled CLI entry (or the development bin). */
  entry: string;
  /** Development app directory passed to Electron when `ensure-running` starts the browser. */
  appPath?: string;
  /** Directory for the launcher; defaults to ~/.local/bin (PI_BROWSER_CLI_BIN_DIR overrides for tests). */
  binDir?: string;
}

export interface CliLauncherStatus {
  path: string;
  installed: boolean;
}

/** Directory holding the launcher: ~/.local/bin unless overridden for tests. */
export function cliBinDir(): string {
  return process.env.PI_BROWSER_CLI_BIN_DIR ?? join(homedir(), ".local", "bin");
}

/** Absolute path of the launcher for the given bin directory. */
export function cliLauncherPath(binDir = cliBinDir()): string {
  return join(binDir, CLI_BIN_NAME);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Shell script content of the launcher; it exports the app target so `pibrowser-cli ensure-running` can start it. */
export function launcherScript(executable: string, entry: string, appPath?: string): string {
  if (windows) {
    // cmd expands % even inside quotes. Keep ! literal, including in installation paths.
    const escapePath = (path: string) => path.replaceAll("%", "%%");
    return [
      "@echo off",
      CLI_MARKER,
      "setlocal DisableDelayedExpansion",
      'for /f "tokens=2 delims=:" %%i in (\'chcp\') do set "PI_OLD_CP=%%i"',
      "chcp 65001 >nul",
      'set "ELECTRON_RUN_AS_NODE=1"',
      'set "PI_BROWSER_APP_EXECUTABLE=' + escapePath(executable) + '"',
      'set "PI_BROWSER_APP_PATH=' + escapePath(appPath ?? "") + '"',
      '"%PI_BROWSER_APP_EXECUTABLE%" "' + escapePath(entry) + '" %*',
      'set "PI_EXIT=%errorlevel%"',
      "if defined PI_OLD_CP chcp %PI_OLD_CP% >nul",
      "exit /b %PI_EXIT%",
      "",
    ].join("\r\n");
  }
  const env = [
    "ELECTRON_RUN_AS_NODE=1",
    `PI_BROWSER_APP_EXECUTABLE=${shellQuote(executable)}`,
    ...(appPath !== undefined ? [`PI_BROWSER_APP_PATH=${shellQuote(appPath)}`] : []),
  ].join(" ");
  return [
    "#!/bin/sh",
    CLI_MARKER,
    `exec env ${env} ${shellQuote(executable)} ${shellQuote(entry)} "$@"`,
    "",
  ].join("\n");
}

/** Whether the managed launcher exists at the configured path. */
export function cliLauncherStatus(binDir = cliBinDir()): CliLauncherStatus {
  const path = cliLauncherPath(binDir);
  let installed = false;
  try {
    installed = existsSync(path) && readFileSync(path, "utf8").includes(CLI_MARKER);
  } catch {
    installed = false;
  }
  return { path, installed };
}

/** Installs or refreshes the launcher. Returns whether the file content changed. */
export function installCliLauncher(options: CliLauncherOptions): { path: string; changed: boolean } {
  const binDir = options.binDir ?? cliBinDir();
  const path = cliLauncherPath(binDir);
  const content = launcherScript(options.executable, options.entry, options.appPath);
  if (existsSync(path)) {
    const existing = readFileSync(path, "utf8");
    if (!existing.includes(CLI_MARKER)) throw new Error(`${path} exists and is not managed by PI 浏览器; move it away before installing the CLI launcher.`);
    if (existing === content) {
      if (!windows && (statSync(path).mode & 0o111) === 0) chmodSync(path, 0o755);
      return { path, changed: false };
    }
  }
  mkdirSync(binDir, { recursive: true, mode: 0o755 });
  writeFileSync(path, content, { mode: 0o755 });
  if (!windows) chmodSync(path, 0o755);
  return { path, changed: true };
}
