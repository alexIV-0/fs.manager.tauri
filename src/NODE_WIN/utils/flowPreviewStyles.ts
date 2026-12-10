// Стили холста NODE_WIN для ноды вне окна нод — только внутри обёртки `.ffw-builder-preview`.
// Это те же файлы, что у настоящего холста, и те же компоненты ноды: превью в конструкторе
// (NodePreviewV2) и документация (DocModal) выглядят как холст.
//
// Почему без них нода выглядела не как на холсте (квадратные хендлеры, без фона): главное окно не
// подключает стили React Flow (`@xyflow/react/dist/style.css`) и окна нод (`NODE_WIN/index.css` —
// оболочка `.node-shell`, `node-win.css` — без переходов и теней в нодах). Их импортирует только
// окно нод (`NODE_WIN/index.tsx`, `mainNode.tsx`). В главном окне глобально есть лишь
// `NODE_WIN/nodes/index.css` (через DocModal в MainTopPanel). Круглый хендлер даёт `border-radius`
// из стилей React Flow.
//
// Подключать их глобально нельзя: в главном окне есть и другие ReactFlow (превью v1), и общие
// правила (`.react-flow__node`, `.react-flow__handle`) их бы задели. Поэтому те же файлы
// берутся текстом (`?inline`, без вставки в страницу) и каждое правило получает префикс обёртки.
// Порядок — как в окне нод: React Flow, потом правила NODE_WIN поверх (у них та же специфичность).
// В окне нод обёртка ничего не меняет: внутри неё те же правила, что и глобально.

import xyflowCss from '@xyflow/react/dist/style.css?inline';
import nodeWinIndexCss from '@/NODE_WIN/index.css?inline';
import nodesCss from '@/NODE_WIN/nodes/index.css?inline';
import nodeWinCss from '@/NODE_WIN/node-win.css?inline';

export const PREVIEW_SCOPE_CLASS = 'ffw-builder-preview';

const STYLE_ID = 'ffw-builder-preview-styles';

/**
 * Префикс `scope` у каждого селектора плоского CSS. `@media`/`@supports`/`@layer` — внутрь;
 * прочие @-правила (`@keyframes`, `@font-face`) — как есть. `:root`, `html`, `body` → сама обёртка.
 * Запятые внутри скобок селектора (`:is(a, b)`) не разбиваются.
 */
export function scopeCss(css: string, scope: string): string {
	const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
	let out = '';
	let i = 0;
	while (i < src.length) {
		const open = src.indexOf('{', i);
		if (open < 0) break;
		const prelude = src.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		while (j < src.length && depth > 0) {
			if (src[j] === '{') depth++;
			else if (src[j] === '}') depth--;
			j++;
		}
		const body = src.slice(open + 1, j - 1);
		if (/^@(media|supports|layer)\b/.test(prelude)) out += `${prelude}{${scopeCss(body, scope)}}\n`;
		else if (prelude.startsWith('@')) out += `${prelude}{${body}}\n`;
		else if (prelude) out += `${splitSelectors(prelude).map((s) => scopeSelector(s, scope)).join(',')}{${body}}\n`;
		i = j;
	}
	return out;
}

function splitSelectors(prelude: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let cur = '';
	for (const ch of prelude) {
		if (ch === '(') depth++;
		else if (ch === ')') depth--;
		if (ch === ',' && depth === 0) {
			parts.push(cur.trim());
			cur = '';
		} else cur += ch;
	}
	if (cur.trim()) parts.push(cur.trim());
	return parts;
}

function scopeSelector(sel: string, scope: string): string {
	if (sel === ':root' || sel === 'html' || sel === 'body') return scope;
	return `${scope} ${sel}`;
}

/** Вставить стили превью в страницу (один раз). */
export function ensurePreviewStyles(): void {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = [xyflowCss, nodeWinIndexCss, nodesCss, nodeWinCss].map((css) => scopeCss(css, `.${PREVIEW_SCOPE_CLASS}`)).join('\n');
	document.head.appendChild(style);
}
