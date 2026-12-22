// The programs Switchboard starts on this computer, and how it recognises them later. Process ids are kept on disk
// and handed out again after a restart or once a program ends, so an id alone never says whose process it is. Each id
// is saved with the moment its process started, and a signal is only sent while both still match.
// Used by local mode (local.ts) and by the `switchboard` command.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { promisify } from "node:util";

const run = promisify(execFile);

/** A process as it is kept on disk. Records written before start times were kept have only the id. */
export interface RecordedProcess {
  pid?: number;
  /** The id again, with when that process started as the system reports it. Only ever compared with another reading. */
  pidStarted?: string;
}

/**
 * ours: the recorded process is still running. gone: it has ended, whoever has its id now. unknown: something runs
 * under the id and there is no way to tell what, so it must not be signalled.
 */
export type ProcessCheck = "ours" | "gone" | "unknown";

/** Whether a process with this id exists. */
export function processAlive(pid: number): boolean {
  // Zero and negative ids mean whole groups of processes, never one that was recorded.
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Identifies a process: its id and when it started, in the system's own terms; null when it is gone or the system won't say. */
export async function processStarted(pid: number): Promise<string | null> {
  const started = await startTime(pid);
  return started === null ? null : `${pid} ${started}`;
}

/**
 * Whether a record's start time is about its id. A Next.js prototype carries its own copy of Switchboard on each branch,
 * and an older copy replaces the id without touching the start time: that record counts as one with no start time.
 */
const hasStart = ({ pid, pidStarted }: RecordedProcess): boolean => pidStarted?.startsWith(`${pid} `) ?? false;

async function startTime(pid: number): Promise<string | null> {
  try {
    if (process.platform === "linux") {
      // Ticks since this boot, so with the boot's own id: unlike a clock time, neither moves when the clock is set.
      const [stat, boot] = await Promise.all([readFile(`/proc/${pid}/stat`, "utf8"), readFile("/proc/sys/kernel/random/boot_id", "utf8")]);
      // The program's name comes second, in brackets, and may hold spaces: the start time is the 20th field after it.
      const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
      return ticks ? `${boot.trim()} ${ticks}` : null;
    }
    const { stdout } =
      process.platform === "win32"
        ? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`], { windowsHide: true })
        : // The same words whatever language or time zone this computer is set to when it is asked.
          await run("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** What became of a recorded process. */
export async function checkProcess(recorded: RecordedProcess): Promise<ProcessCheck> {
  const { pid, pidStarted } = recorded;
  if (pid === undefined || !processAlive(pid)) return "gone";
  if (!hasStart(recorded)) return "unknown";
  const started = await processStarted(pid);
  if (started === null) return processAlive(pid) ? "unknown" : "gone";
  return started === pidStarted ? "ours" : "gone";
}

/**
 * What became of a recorded server. A record with no start time (an older Switchboard wrote it) can't prove whose the
 * process is: with nothing answering at the server's port it counts as gone, else as unknown. Either way it is never
 * signalled.
 */
export async function checkServer(server: RecordedProcess, port: number | null): Promise<ProcessCheck> {
  const found = await checkProcess(server);
  if (found !== "unknown" || hasStart(server)) return found;
  return port !== null && (await portAnswers(port)) ? "unknown" : "gone";
}

/**
 * Asks a server Switchboard started to stop. It was started as the head of its own group, so the signal goes to the
 * whole group: a wrapper such as a package runner and the real server behind it end together, and the port is freed.
 * (Windows has no groups; there the one process is signalled.) Only for a process that was just checked to be ours.
 */
export function stopProcess(pid: number): void {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, "SIGTERM");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // No such group (it was not started as one): signal the process itself. Already gone: nothing to do.
    if (code !== "ESRCH") throw err;
    try {
      process.kill(pid, "SIGTERM");
    } catch (inner) {
      if ((inner as NodeJS.ErrnoException).code !== "ESRCH") throw inner;
    }
  }
}

/** True when something answers on the port, under any of this computer's names: some servers listen on one only. */
export async function portAnswers(port: number): Promise<boolean> {
  const tryHost = (host: string): Promise<boolean> =>
    new Promise((done) => {
      const socket = createConnection({ port, host });
      const end = (answered: boolean): void => {
        socket.destroy();
        done(answered);
      };
      socket.once("connect", () => end(true));
      socket.once("error", () => end(false));
      socket.setTimeout(1500, () => end(false));
    });
  for (const host of ["localhost", "127.0.0.1", "::1"]) {
    if (await tryHost(host)) return true;
  }
  return false;
}
