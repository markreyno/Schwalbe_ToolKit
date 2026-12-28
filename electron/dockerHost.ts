import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type { HostControl } from './hostControl';

const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
export const powershell = path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export function run(exe: string, args: string[], failure: string, timeout = 15000, input = '', env = process.env) {
  return new Promise<string>((resolve, reject) => {
    const proc = spawn(exe, args, { windowsHide: true, env, stdio: 'pipe' });
    const timer = setTimeout(() => { proc.kill(); reject(new Error(failure + ' Timed out.')); }, timeout);
    let output = '';
    proc.stdout.on('data', data => { output = (output + data.toString().replace(/\0/g, '')).slice(-8192); });
    proc.stderr.resume();
    proc.stdin.on('error', () => {});
    proc.stdin.end(input);
    proc.once('error', () => { clearTimeout(timer); reject(new Error(failure)); });
    proc.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(failure + ' Exit code ' + code + '.'));
    });
  });
}

const wsl = path.join(system, 'wsl.exe');
const distro = 'Schwalbe-ToolKit';
const prefix = ['-d', distro, '-u', 'root', '--cd', '/', '--exec'];
export const marker = (host: HostControl) => path.join(host.directory, 'wsl-engine');

export async function hasLinux() {
  const list = await run(wsl, ['--list', '--verbose'], 'Check WSL 2.').catch(() => '');
  return list.split(/\r?\n/).some(line => /^\s*\*?\s*Schwalbe-ToolKit\s+.*\s+2\s*$/i.test(line));
}

export async function installLinux() {
  const available = await run(wsl, ['--version'], 'Check WSL.').then(() => true, () => false);
  if (!available) {
    // Elevate only the fixed Windows feature installation, never a renderer command.
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $p=Start-Process -FilePath $env:SystemRoot\\System32\\wsl.exe -ArgumentList '--install --no-distribution' -Verb RunAs -Wait -PassThru; exit $p.ExitCode"],
      'WSL setup did not finish. Check virtualization and restart Windows.', 1200000);
    throw new Error('Restart Windows and return here to install Ubuntu.');
  }
  await run(wsl, ['--install', 'Ubuntu-24.04', '--name', distro, '--version', '2', '--no-launch'],
    'Ubuntu setup failed. Update WSL with wsl --update, check virtualization and restart Windows.', 1200000);
  if (!await hasLinux()) throw new Error('Restart Windows and check again. Use the same Windows account for WSL and ToolKit.');
}

export async function hasEngine() {
  return run(wsl, [...prefix, 'sh', '-ec', 'command -v dockerd && docker compose version'], 'Check Docker.').then(() => true, () => false);
}

export async function installEngine() {
  await run(wsl, [...prefix, 'sh', '-ec',
    'export DEBIAN_FRONTEND=noninteractive; apt-get update -o APT::Update::Error-Mode=any && apt-get install -y docker.io docker-compose-v2 && docker compose version'],
    'Could not install Ubuntu Docker Engine, CLI and Compose. Check network access to Ubuntu packages.', 1200000);
}

let keeper: ChildProcess | undefined;
export function keepLinuxRunning() {
  // WSL can suspend background services when no client remains attached.
  if (!keeper) {
    const child = spawn(wsl, [...prefix, 'sleep', 'infinity'], { windowsHide: true, stdio: 'ignore' });
    keeper = child;
    child.on('error', () => {});
    child.on('close', () => { if (keeper === child) keeper = undefined; });
  }
}
export function releaseLinux() { keeper?.kill(); keeper = undefined; }

export async function docker(host: HostControl, args: string[], useLinux = existsSync(marker(host))) {
  const env = { ...process.env, POSTGRES_PASSWORD: host.localDatabasePassword };
  const timeout = args[3] === 'ps' ? 8000 : 600000;
  const error = 'Check Docker Engine, Compose and port 5432.';
  if (!useLinux) return run('docker', args, error, timeout, '', env);
  if (args[3] === 'up' || args[3] === 'restart') {
    await run(wsl, [...prefix, 'sh', '-ec',
      'docker info >/dev/null 2>&1 || service docker start; os=$(docker info --format "{{.OperatingSystem}}"); case "$os" in *"Docker Desktop"*) exit 1;; esac'],
      'Check the WSL engine and disable Docker Desktop integration for Schwalbe-ToolKit.', 90000);
    keepLinuxRunning();
  }
  const yaml = await readFile(host.composeFile(), 'utf8');
  const result = await run(wsl, [...prefix, 'docker', 'compose', '-f', '-', ...args.slice(3)], error,
    timeout, yaml, { ...env, WSLENV: 'POSTGRES_PASSWORD/u' });
  if (args[3] === 'stop') releaseLinux();
  return result;
}
