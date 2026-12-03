// Проверка интерфейса программы (openspec/changes/move-node-win-to-tailwind, move-program-ui-to-tailwind):
//   1) во всей программе (src/, kit/) нет импортов @mui/* и @emotion/*;
//   2) в src/NODE_WIN/nodes/ нет классов shadow-*, transition-*, animate-* (кроме *-none) —
//      внутри нод они вызывают мерцание полотна (src/NODE_WIN/CLAUDE.md).
// Падает с кодом 1 и списком файлов.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();

function walk(dir) {
	const out = [];
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) out.push(...walk(full));
		else if (/\.(tsx?|css)$/.test(name)) out.push(full);
	}
	return out;
}

const problems = [];

for (const dir of ['src', 'kit']) {
	for (const file of walk(join(root, dir))) {
		const text = readFileSync(file, 'utf8');
		if (/from\s+['"]@(mui|emotion)\//.test(text)) problems.push(`${relative(root, file)}: импорт @mui/@emotion`);
	}
}

const forbidden = /(?:^|[\s"'`])(?:[a-z-]+:)*(shadow|transition|animate)-(?!none\b)[\w[\]/.-]+/g;
for (const file of walk(join(root, 'src/NODE_WIN/nodes'))) {
	if (file.endsWith('.css')) continue;
	const text = readFileSync(file, 'utf8');
	const hits = [...text.matchAll(forbidden)].map((m) => m[0].trim());
	if (hits.length) problems.push(`${relative(root, file)}: ${[...new Set(hits)].slice(0, 5).join(', ')}`);
}

if (problems.length) {
	console.error(`ui:check — ${problems.length} нарушений:\n` + problems.map((p) => `  ${p}`).join('\n'));
	process.exit(1);
}
console.log('ui:check — чисто: MUI нет, в нодах нет теней, переходов и анимаций.');
