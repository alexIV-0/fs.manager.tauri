// Сторож размера src-tauri/target: перед tauri:dev, если папка больше лимита —
// чистим. С cargo-sweep удаляются только артефакты старше 7 дней, без него — cargo clean.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const LIMIT_GB = Number(process.env.TARGET_LIMIT_GB || 10);
const DIR = 'src-tauri/target';

if (!existsSync(DIR)) process.exit(0);

const sizeGb = Number(execSync(`du -sg ${DIR}`).toString().split(/\s+/)[0]);
if (sizeGb < LIMIT_GB) process.exit(0);

const hasSweep = (() => {
	try { execSync('cargo sweep --version', { stdio: 'ignore' }); return true; } catch { return false; }
})();

console.log(`[target-guard] ${DIR} = ${sizeGb}G ≥ ${LIMIT_GB}G → ${hasSweep ? 'cargo sweep --time 7' : 'cargo clean'}`);
execSync(
	hasSweep ? 'cargo sweep --time 7 src-tauri' : 'cargo clean --manifest-path src-tauri/Cargo.toml',
	{ stdio: 'inherit' },
);
