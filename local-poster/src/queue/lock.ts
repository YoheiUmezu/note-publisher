import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export class LockHeldError extends Error {
  constructor(pid: string) {
    super(`Another poster process is running (pid ${pid})`);
    this.name = "LockHeldError";
  }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LockHandle {
  release(): Promise<void>;
}

export async function acquireLock(dataDir: string): Promise<LockHandle> {
  await mkdir(dataDir, { recursive: true });
  const lockDir = join(dataDir, ".lock");
  try {
    await mkdir(lockDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const pidText = await readFile(join(lockDir, "pid"), "utf8").catch(() => "");
    const pid = Number(pidText);
    if (Number.isInteger(pid) && pid > 0 && processIsAlive(pid)) throw new LockHeldError(pidText);
    await rm(lockDir, { recursive: true, force: true });
    await mkdir(lockDir);
  }
  await writeFile(join(lockDir, "pid"), String(process.pid), { mode: 0o600 });
  return {
    async release() {
      const owner = await readFile(join(lockDir, "pid"), "utf8").catch(() => "");
      if (owner === String(process.pid)) await rm(lockDir, { recursive: true, force: true });
    },
  };
}
