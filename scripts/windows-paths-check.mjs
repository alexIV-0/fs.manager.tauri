// Имена файлов, которые не выкачиваются на Windows.
//
// На macOS и Linux такое имя легально, поэтому проблема всплывает только в сборке под
// Windows: `actions/checkout` падает с `invalid path` ещё до сборки, а к этому моменту
// release.yml уже поднял версию и поставил тег. Пример — файл `<path omitted>` в корне
// (попал в 9b1d9c7, уронил сборку 2026-12-10). Проверка гоняется на Linux в начале
// release.yml и в гейте to-main.
//
// Ловит: символы < > : " | ? * \ и управляющие; точку или пробел в конце имени;
// зарезервированные имена (CON, PRN, AUX, NUL, COM1–9, LPT1–9, в т.ч. с расширением);
// пути, отличающиеся только регистром (на Windows и macOS один файл затрёт другой).
//
// Запуск: npm run win-paths:check            — файлы индекса (то, что уйдёт в коммит)
//         node scripts/windows-paths-check.mjs <ref>  — дерево коммита, напр. origin/main
// Exit 1 и список путей, если что-то нашлось.

import { execFileSync } from 'node:child_process';

const ref = process.argv[2];
const args = ref ? ['ls-tree', '-r', '--name-only', '-z', ref] : ['ls-files', '-z'];
const paths = execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
	.split('\0')
	.filter(Boolean);

const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i;

function segmentProblem(seg) {
	if (/[<>:"|?*\\]/.test(seg)) return 'недопустимый символ';
	if (/[\x00-\x1f]/.test(seg)) return 'управляющий символ';
	if (/[ .]$/.test(seg)) return 'точка или пробел в конце';
	if (RESERVED.test(seg)) return 'зарезервированное имя';
	return null;
}

const problems = [];
const byLower = new Map();

for (const p of paths) {
	for (const seg of p.split('/')) {
		const why = segmentProblem(seg);
		if (why) {
			problems.push(`${JSON.stringify(p)} — ${why}: ${JSON.stringify(seg)}`);
			break;
		}
	}
	const key = p.toLowerCase();
	const other = byLower.get(key);
	if (other !== undefined && other !== p) problems.push(`${JSON.stringify(p)} и ${JSON.stringify(other)} — отличаются только регистром`);
	else byLower.set(key, p);
}

if (problems.length) {
	console.error(`✗ Имена, которые не выкачаются на Windows (${ref ?? 'индекс'}):`);
	for (const line of problems) console.error(`    ${line}`);
	console.error('\nПереименуйте или удалите эти файлы (git mv / git rm).');
	process.exit(1);
}
console.log(`✓ Имена файлов допустимы на Windows (${paths.length} путей, ${ref ?? 'индекс'})`);
