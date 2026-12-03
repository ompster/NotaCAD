// Licence texts of the Rust crates linked into a program.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function crateNotices(folder, crate, target) {
  const capture = (args) => execFileSync('cargo', args, { cwd: folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
  const meta = JSON.parse(capture(['metadata', '--locked', '--format-version', '1', '--filter-platform', target]));
  const linked = new Set(capture(['tree', '--locked', '-p', crate, '--target', target, '-e', 'normal', '--prefix', 'none', '--format', '{p}'])
    .split('\n').map((line) => line.split(' ').slice(0, 2).join(' ').trim()));
  let text = '';
  let count = 0;
  for (const p of meta.packages) {
    if (!p.source || !linked.has(`${p.name} v${p.version}`)) continue;
    const dir = dirname(p.manifest_path);
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && statSync(join(dir, f)).isFile());
    text += `\n---- ${p.name} ${p.version} (${p.license ?? 'see files'}) ----\n`;
    text += files.length ? files.map((f) => `\n[${f}]\n${readFileSync(join(dir, f), 'utf8').trim()}\n`).join('') : `No licence file in the package. Source: ${p.repository ?? 'crates.io'}\n`;
    count++;
  }
  return { text, count };
}
