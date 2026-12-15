import { ChildProcess, spawn } from 'child_process';
import path from 'path';

const ENTRY_FILE = path.join(__dirname, 'index.js');
const BASE_RESTART_DELAY_MS = 1000;
const MAX_RESTART_DELAY_MS = 30000;
const HEALTHY_UPTIME_MS = 60000;
const SHUTDOWN_TIMEOUT_MS = 12000;

let activeChild: ChildProcess | null = null;
let restartTimer: NodeJS.Timeout | null = null;
let isShuttingDown = false;
let consecutiveFailures = 0;

function computeRestartDelayMs(failures: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(BASE_RESTART_DELAY_MS * Math.pow(2, exponent), MAX_RESTART_DELAY_MS);
}

function startBackend(): void {
  if (isShuttingDown) return;

  const startedAt = Date.now();
  let exitHandled = false;

  console.log(`[Supervisor] Starting backend process: ${ENTRY_FILE}`);
  const child = spawn(process.execPath, [ENTRY_FILE], {
    stdio: 'inherit',
    env: process.env,
  });

  activeChild = child;

  const scheduleRestart = (reason: string) => {
    if (exitHandled) return;
    exitHandled = true;
    activeChild = null;

    if (isShuttingDown) {
      process.exit(0);
    }

    const uptimeMs = Date.now() - startedAt;
    if (uptimeMs >= HEALTHY_UPTIME_MS) {
      consecutiveFailures = 1;
    } else {
      consecutiveFailures += 1;
    }

    const delayMs = computeRestartDelayMs(consecutiveFailures);
    console.error(
      `[Supervisor] Backend ${reason} after ${Math.round(uptimeMs / 1000)}s. ` +
        `Restarting in ${delayMs}ms (attempt #${consecutiveFailures})...`
    );

    restartTimer = setTimeout(() => {
      restartTimer = null;
      startBackend();
    }, delayMs);
  };

  child.on('error', (err) => {
    console.error('[Supervisor] Failed to spawn/run backend process:', err);
    scheduleRestart(`errored (${err.message})`);
  });

  child.on('exit', (code, signal) => {
    if (isShuttingDown) {
      exitHandled = true;
      activeChild = null;
      process.exit(code ?? 0);
    }

    if (code === 0 && !signal) {
      exitHandled = true;
      activeChild = null;
      console.log('[Supervisor] Backend exited cleanly with code 0.');
      process.exit(0);
    }

    scheduleRestart(`crashed (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
  });
}

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Supervisor] ${signal} received, stopping backend...`);

  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  if (!activeChild || activeChild.exitCode !== null || activeChild.signalCode !== null) {
    process.exit(0);
  }

  const forceKillTimer = setTimeout(() => {
    console.error('[Supervisor] Backend did not exit in time; forcing SIGKILL.');
    if (activeChild && activeChild.exitCode === null) {
      activeChild.kill('SIGKILL');
    }
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceKillTimer.unref();

  activeChild.kill(signal);
}

process.on('unhandledRejection', (reason) => {
  console.error('[Supervisor] Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Supervisor] Uncaught Exception:', err);
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startBackend();
