import { createHash } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const releaseHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);

export function cloudflaredAsset(platform = process.platform, arch = process.arch): string | null {
  if (platform === 'win32' && arch === 'x64') return 'cloudflared-windows-amd64.exe';
  if (platform === 'linux' && arch === 'x64') return 'cloudflared-linux-amd64';
  if (platform === 'linux' && arch === 'arm64') return 'cloudflared-linux-arm64';
  if (platform === 'darwin' && arch === 'x64') return 'cloudflared-darwin-amd64.tgz';
  if (platform === 'darwin' && arch === 'arm64') return 'cloudflared-darwin-arm64.tgz';
  return null;
}

export function checksumFor(checksums: string, asset: string): string | null {
  for (const line of checksums.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?(\S+)$/i.exec(line.trim());
    if (match && match[2] === asset) return match[1].toLowerCase();
  }
  return null;
}

export function officialReleaseUrl(asset: string): string {
  return `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
}

export function assertReleaseUrl(url: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !releaseHosts.has(parsed.hostname)) throw new Error('The cloudflared download was redirected away from GitHub.');
}

export async function installOfficialCloudflared(directory: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const asset = cloudflaredAsset();
  if (!asset || asset.endsWith('.tgz')) throw new Error('Install cloudflared from the Cloudflare package for this computer, then choose that executable.');
  const binaryUrl = officialReleaseUrl(asset);
  const checksumUrl = officialReleaseUrl('checksums.txt');
  const [binary, checksums] = await Promise.all([download(binaryUrl, fetchImpl), download(checksumUrl, fetchImpl)]);
  const expected = checksumFor(checksums.toString('utf8'), asset);
  const actual = createHash('sha256').update(binary).digest('hex');
  if (!expected || expected !== actual) throw new Error('The cloudflared download did not match Cloudflare’s published checksum.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filename = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const destination = path.join(directory, filename);
  const temporary = `${destination}.download`;
  await writeFile(temporary, binary, { mode: 0o700 });
  await chmod(temporary, 0o700);
  await rename(temporary, destination);
  return destination;
}

async function download(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  assertReleaseUrl(url);
  const response = await fetchImpl(url, { redirect: 'follow' });
  assertReleaseUrl(response.url);
  if (!response.ok) throw new Error('The cloudflared download failed.');
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > 80_000_000) throw new Error('The cloudflared download was larger than expected.');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 80_000_000) throw new Error('The cloudflared download was larger than expected.');
  return bytes;
}
