import { execFile, type ExecFileOptions } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Runs a heavy program (ffmpeg) behind the web server: when both want the processor the pages go first,
 * so the site stays quick for everybody while a video is being made.
 */
export function quietExec(file: string, args: string[], options: ExecFileOptions & { encoding: 'buffer' }): Promise<{ stdout: Buffer; stderr: Buffer }>;
export function quietExec(file: string, args: string[], options: ExecFileOptions): Promise<{ stdout: string; stderr: string }>;
export function quietExec(file: string, args: string[], options: ExecFileOptions): Promise<any> {
  const job = run(file, args, options);
  try { if (job.child.pid) os.setPriority(job.child.pid, 10); } catch { /* already over, or not allowed here: it simply runs at the normal pace */ }
  return job;
}
