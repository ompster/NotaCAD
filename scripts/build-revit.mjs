// Compiles rvt-rs's rvt-wasm crate, at the pinned commit, into vendor/rvt-pkg.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crateNotices } from './crate-notices.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pin = JSON.parse(readFileSync(join(root, 'rvt-pin.json'), 'utf8'));
const source = join(root, 'vendor', 'rvt-rs');
const out = join(root, 'vendor', 'rvt-pkg');
const licences = join(root, 'third_party', 'rvt-rs');

// Rustup's default install folder, in case this terminal predates the install.
const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
process.env[pathKey] = `${process.env[pathKey]}${delimiter}${join(homedir(), '.cargo', 'bin')}`;

const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const capture = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
function need(cmd, hint) {
  try { return capture(cmd, ['--version']); } catch { throw new Error(`${cmd} was not found. ${hint}`); }
}

// A source package carries the code without its history; build it as it is.
const unpacked = !existsSync(join(source, '.git')) && existsSync(join(source, 'Cargo.toml'));
if (!unpacked) need('git', 'Install Git.');
need('cargo', 'Install Rust: winget install --id Rustlang.Rustup -e (then open a new terminal).');
const bindgen = need('wasm-bindgen', `Run: cargo install wasm-bindgen-cli --version ${pin.wasmBindgen} --locked`);
if (!bindgen.endsWith(pin.wasmBindgen)) throw new Error(`wasm-bindgen ${pin.wasmBindgen} is required, found "${bindgen}".`);

if (!unpacked) {
  if (!existsSync(join(source, '.git'))) {
    mkdirSync(source, { recursive: true });
    run('git', ['init', '--quiet'], source);
    run('git', ['remote', 'add', 'origin', pin.repository], source);
  }
  const noHooks = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', '-c', 'core.autocrlf=false'];
  try { capture('git', ['cat-file', '-e', `${pin.commit}^{commit}`], source); } catch {
    run('git', ['fetch', '--depth', '1', 'origin', pin.commit], source);
  }
  run('git', [...noHooks, 'checkout', '--quiet', '--detach', pin.commit], source);
  const head = capture('git', ['rev-parse', 'HEAD'], source);
  if (head !== pin.commit) throw new Error(`Checked out ${head}, expected ${pin.commit}.`);
  if (capture('git', ['status', '--porcelain', '--untracked-files=no'], source)) throw new Error('vendor/rvt-rs has local changes. Delete the folder and run again.');
}

const target = ['--target', 'wasm32-unknown-unknown'];
// Rust writes source paths into the binary. Replace local folders, which include the user name.
const sysroot = capture('rustc', ['--print', 'sysroot']);
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
const remap = [[homedir(), '~'], [cargoHome, 'cargo'], [sysroot, 'rust'], [source, 'rvt-rs']].map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
process.env.CARGO_ENCODED_RUSTFLAGS = remap.join('');
run('cargo', ['build', '--locked', '--release', '-p', 'rvt-wasm', ...target], source);

rmSync(out, { recursive: true, force: true });
const wasm = join(source, 'target', 'wasm32-unknown-unknown', 'release', 'rvt_wasm.wasm');
run('wasm-bindgen', [wasm, '--target', 'web', '--out-dir', out, '--out-name', 'rvt', '--no-typescript']);

// The decoder must not be able to reach the network.
const module = new WebAssembly.Module(readFileSync(join(out, 'rvt_bg.wasm')));
const imports = WebAssembly.Module.imports(module).map((i) => i.name);
const glue = readFileSync(join(out, 'rvt.js'), 'utf8');
const bad = imports.filter((n) => /fetch|xmlhttp|websocket|sendbeacon|eventsource|rtcpeer/i.test(n));
if (bad.length || /XMLHttpRequest|WebSocket|sendBeacon|EventSource|RTCPeerConnection/.test(glue)) throw new Error(`Network-capable imports found: ${bad.join(', ') || 'see rvt.js'}`);
if (readFileSync(join(out, 'rvt_bg.wasm')).includes(homedir())) throw new Error('The WebAssembly still contains the home folder path.');
console.log(`Import audit: ${imports.length} WebAssembly imports, none network related.`);

mkdirSync(licences, { recursive: true });
for (const name of ['LICENSE', 'NOTICE']) copyFileSync(join(source, name), join(licences, name));

// Licence texts of the crates linked into the WebAssembly.
const { text, count } = crateNotices(source, 'rvt-wasm', 'wasm32-unknown-unknown');
writeFileSync(join(root, 'third_party', 'rust-crates.txt'), text);

console.log(`Built rvt-wasm from ${pin.tag} (${head}).`);
console.log(`WebAssembly size ${(statSync(join(out, 'rvt_bg.wasm')).size / 1048576).toFixed(1)} MB. Licence texts collected for ${count} crates.`);
console.log('Now run: npm run build');
