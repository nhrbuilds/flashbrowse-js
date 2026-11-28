import { spawn, type ChildProcess } from "node:child_process";

/** Terminates a process and its descendants on Windows, or signals it on Unix. */
export function terminateProcess(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  if (process.platform !== "win32" || child.pid === undefined) {
    if (child.exitCode === null) child.kill(signal);
    return;
  }

  const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  const fallback = (): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  killer.once("error", fallback);
  killer.once("close", (code) => {
    if (code !== 0) fallback();
  });
}
