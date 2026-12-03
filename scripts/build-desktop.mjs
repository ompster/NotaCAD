// Builds the Windows app: dist/desktop/NotaCAD-setup.exe (installer) and NotaCAD-portable.exe.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crateNotices } from './crate-notices.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'desktop');
const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
process.env[pathKey] = `${process.env[pathKey]}${delimiter}${join(homedir(), '.cargo', 'bin')}`;
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

if (!existsSync(join(desktop, 'Cargo.lock'))) run('cargo', ['generate-lockfile'], desktop);
const { text, count } = crateNotices(desktop, 'notacad', 'x86_64-pc-windows-msvc');
writeFileSync(join(root, 'third_party', 'desktop-crates.txt'), text);
console.log(`Licence texts collected for ${count} crates.`);
run(process.execPath, [join(root, 'build.mjs'), '--desktop']);

// Rust writes source paths into the program. Replace local folders, which include the user name.
const sysroot = execFileSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).trim();
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
process.env.CARGO_ENCODED_RUSTFLAGS = [[homedir(), '~'], [cargoHome, 'cargo'], [sysroot, 'rust'], [root, 'notacad']]
  .map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f');
const tauri = () => run(process.execPath, [join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--', '--locked'], desktop);
// A virus scanner holding freshly written files can fail the first attempt.
try { tauri(); } catch { console.log('The build failed; trying once more.'); tauri(); }

const release = join(desktop, 'target', 'release');
const exe = join(release, 'NotaCAD.exe');
const program = readFileSync(exe);
const home = homedir();
if (program.includes(home) || program.includes(Buffer.from(home, 'utf16le'))) throw new Error('The program still contains the home folder path.');
const out = join(root, 'dist', 'desktop');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const bundle = join(release, 'bundle', 'nsis');
const setup = readdirSync(bundle).filter((f) => f.endsWith('-setup.exe')).map((f) => join(bundle, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
for (const [from, name] of [[setup, 'NotaCAD-setup.exe'], [exe, 'NotaCAD-portable.exe']]) {
  copyFileSync(from, join(out, name));
  console.log(`${join(out, name)}  ${(statSync(from).size / 1048576).toFixed(1)} MB`);
}
