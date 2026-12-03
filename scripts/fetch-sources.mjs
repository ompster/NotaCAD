// Fetches the upstream source listed in source-pin.json. Nothing fetched is ever run.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const upstream = join(root, 'vendor', 'upstream');
const safe = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true'];

export function fetchSources() {
  const { sources } = JSON.parse(readFileSync(join(root, 'source-pin.json'), 'utf8'));
  for (const source of sources) {
    const folder = join(upstream, source.path);
    const git = (...args) => execFileSync('git', [...safe, ...args], { cwd: folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
    if (existsSync(join(folder, '.git'))) {
      if (git('rev-parse', 'HEAD') !== source.commit) throw new Error(`vendor/upstream/${source.path} is not at ${source.commit}. Delete it and run again.`);
    } else if (existsSync(folder) && readdirSync(folder).length) {
      // Unpacked from a source package: there is no history to check against.
      continue;
    } else {
      console.log(`Fetching ${source.path} at ${source.commit.slice(0, 7)}`);
      mkdirSync(folder, { recursive: true });
      git('init', '--quiet');
      git('remote', 'add', 'origin', source.repository);
      git('fetch', '--quiet', '--depth', '1', 'origin', source.commit);
      git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
      if (git('rev-parse', 'HEAD') !== source.commit) throw new Error(`${source.path}: wrong commit fetched.`);
    }
  }
  writeFileSync(join(upstream, 'README.txt'), 'Upstream source at the commits listed in ../../source-pin.json.\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fetchSources();
