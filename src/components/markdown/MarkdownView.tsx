/**
 * Единый просмотрщик markdown в NODE_WIN. Tailwind-версия
 * src/components/markdown/MarkdownView.tsx (openspec/changes/move-node-win-to-tailwind,
 * задача 6.1): конвейер и правила те же, вместо `sx` — `className`, а оформление
 * отрисованного текста — CSS в этом файле (`PROSE_CSS`).
 *
 * До него карта `components` для `ReactMarkdown` была скопирована в трёх местах
 * (`MarkdownText`, `CustomTooltip`, `DocModal`) и расходилась по стилям. Здесь
 * один конвейер и один набор правил, включая те, без которых описание
 * разваливается на узком экране: таблица в прокручиваемой обёртке, картинка
 * `max-width: 100%`, длинные пути с переносом.
 *
 * Порядок плагинов важен: gfm → raw → sanitize. Санитайз последним и всегда:
 * файл описания приходит по сети (его мог править сайт), доверенным он не
 * является. Схема — `markdownFormat.ts`, она же контракт для сайта.
 *
 * Стили прозы общие с полотном WYSIWYG-редактора (`MarkdownEditor`): иначе «как
 * вижу» и «как сохранится» разъезжались бы. Корень прозы — класс `nw-prose`
 * (просмотрщик) или `.nw-prose-pm .ProseMirror` (полотно редактора); ширина
 * колонки и базовый размер — переменные `--nw-prose-max` и `--nw-prose-size`
 * (`proseVars`).
 */

import type { Element } from 'hast';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { cn } from '@kit/ui/cn';
import { commands } from '@/Utils/specta';
import { descriptionSanitizeSchema, tooltipSanitizeSchema, paletteCss } from '@/components/markdown/markdownFormat';
import { MermaidBlock } from './MermaidBlock';

/**
 * Два профиля показа:
 *   full    — описание проекта: всё, включая таблицы, картинки и блок-схемы;
 *   tooltip — подсказка свойства: только текст, цвет и списки (схема
 *             `tooltipSanitizeSchema`), блочное вырезано, mermaid не рисуется.
 */
export type MarkdownVariant = 'full' | 'tooltip';

interface MarkdownViewProps {
	children: string;
	/** Ограничение ширины колонки текста; контейнер при этом тянется. */
	maxWidth?: number | string;
	fontSize?: number | string;
	variant?: MarkdownVariant;
	className?: string;
}

/** Ссылку открываем в системном браузере: навигация внутри webview убьёт окно. */
const openExternal = (href?: string) => {
	if (!href) return;
	commands.shellOpenPath(href).catch(() => {});
};

/** Язык и текст фенса — из hast-узла `pre`, иначе фенс не отличить от обычного `code`. */
function fenceInfo(node: Element | undefined): { lang: string; text: string } | null {
	const code = node?.children?.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
	if (!code) return null;

	const raw = code.properties?.className;
	const classes = Array.isArray(raw) ? raw.map(String) : [];
	const lang = classes.find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? '';
	const text = code.children
		.map((child) => (child.type === 'text' ? child.value : ''))
		.join('')
		.replace(/\n$/, '');

	return { lang, text };
}

const components: Components = {
	table: ({ node, ...props }) => (
		<div className='md-table-wrap'>
			<table {...props} />
		</div>
	),
	// Картинка без src — это вырезанный санитайзером мусор, а не картинка.
	img: ({ node, src, ...props }) => (src ? <img src={String(src)} {...props} /> : null),
	a: ({ node, href, children, ...props }) => (
		<a
			href={href}
			onClick={(e) => {
				e.preventDefault();
				openExternal(href);
			}}
			{...props}
		>
			{children}
		</a>
	),

	// Диаграмма перехватывается на `pre`, а не на `code`: контейнер схемы —
	// блочный элемент, внутри <pre> ему делать нечего. Незнакомый язык фенса
	// остаётся обычным блоком кода.
	pre: ({ node, children, ...props }) => {
		const fence = fenceInfo(node);
		if (fence && fence.lang === 'mermaid' && fence.text.trim()) return <MermaidBlock chart={fence.text} />;
		return <pre {...props}>{children}</pre>;
	},
};

/**
 * Карта для подсказок — без перехвата `pre`: блок-схема в поповере не нужна, а
 * `MermaidBlock` тянул бы туда несколько мегабайт зависимости.
 *
 * Объявлена на уровне модуля рядом с основной: карта, собранная внутри
 * компонента, каждый рендер даёт новые типы, и react-markdown размонтирует
 * поддерево целиком.
 */
const tooltipComponents: Components = { a: components.a };

// ── Оформление прозы ─────────────────────────────────────────────────────────

/** Корень прозы: просмотрщик или полотно редактора (Tiptap кладёт текст в `.ProseMirror`). */
const ROOT = ':is(.nw-prose, .nw-prose-pm .ProseMirror)';
const TIP = '.nw-prose.nw-prose-tooltip';

const camelToKebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** Палитра цветов текста и заливки (`fg-*`, `bg-*`, выравнивание) — из словаря markdownFormat. */
function paletteRules(): string {
	return Object.entries(paletteCss())
		.map(([selector, decl]) => {
			const body = Object.entries(decl as Record<string, string | number>)
				.map(([prop, value]) => `${camelToKebab(prop)}: ${value};`)
				.join(' ');
			return `${ROOT} ${selector.replace(/^&\s*/, '')} { ${body} }`;
		})
		.join('\n');
}

/**
 * Правила прозы. Цвета — переменные темы (node-win.css). Сброс Tailwind (preflight)
 * снимает у списков маркеры и у заголовков размер — здесь они возвращаются явно.
 */
const PROSE_CSS = `
${ROOT} {
	color: hsl(var(--ws-text-2));
	font-size: var(--nw-prose-size, 14px);
	line-height: 1.55;
	overflow-wrap: anywhere;
}
${ROOT} > * { max-width: var(--nw-prose-max, 820px); }
${ROOT} h1 { font-size: 1.7em; font-weight: 700; margin: 18px 0 8px; }
${ROOT} h2 { font-size: 1.4em; font-weight: 700; margin: 16px 0 6px; }
${ROOT} h3 { font-size: 1.2em; font-weight: 600; margin: 14px 0 6px; }
${ROOT} h4 { font-size: 1.05em; font-weight: 600; margin: 12px 0 4px; }
${ROOT} h5, ${ROOT} h6 { font-weight: 600; }
${ROOT} p { margin: 0 0 8px; }
${ROOT} ul, ${ROOT} ol { padding-left: 22px; margin: 6px 0; }
${ROOT} ul { list-style: disc; }
${ROOT} ul ul { list-style: circle; }
${ROOT} ol { list-style: decimal; }
${ROOT} li { margin-bottom: 3px; }
${ROOT} li input[type="checkbox"] { margin-right: 6px; }
${ROOT} blockquote {
	border-left: 3px solid hsl(var(--ws-text-5));
	margin: 10px 0;
	padding: 2px 0 2px 12px;
	color: hsl(var(--ws-text-3));
}
${ROOT} hr { border: none; border-top: 1px solid hsl(var(--border)); margin: 14px 0; }
${ROOT} a { color: hsl(var(--primary)); text-decoration: underline; cursor: pointer; }
${ROOT} code {
	background-color: hsl(var(--ws-well));
	padding: 1px 4px;
	border-radius: 4px;
	font-family: monospace;
	font-size: 0.92em;
}
${ROOT} .md-table-wrap { overflow-x: auto; max-width: 100%; margin: 12px 0; }
${ROOT} table { border-collapse: collapse; width: 100%; }
${ROOT} pre {
	background-color: hsl(var(--ws-well));
	border: 1px solid hsl(var(--border));
	border-radius: 4px;
	padding: 8px 10px;
	overflow-x: auto;
	margin: 10px 0;
}
${ROOT} pre code { background-color: transparent; padding: 0; }
${ROOT} img { max-width: 100%; height: auto; border-radius: 4px; display: block; margin: 10px 0; }
${ROOT} th, ${ROOT} td { border: 1px solid hsl(var(--border)); padding: 4px 8px; text-align: left; }
${ROOT} th { background-color: hsl(var(--ws-well)); font-weight: 600; }
${ROOT} td[align="center"], ${ROOT} th[align="center"] { text-align: center; }
${ROOT} td[align="right"], ${ROOT} th[align="right"] { text-align: right; }
${ROOT} mark { background-color: hsl(var(--warning) / 0.25); color: inherit; border-radius: 3px; padding: 0 2px; }
${ROOT} details { border: 1px solid hsl(var(--border)); border-radius: 4px; padding: 6px 10px; margin: 10px 0; }
${ROOT} summary { cursor: pointer; font-weight: 600; }
${paletteRules()}

/* Подсказка: те же правила, но с маленькими отступами — поповер узкий, и воздух
   описания в нём выглядит дырами. */
${TIP} > *:first-of-type { margin-top: 0; }
${TIP} > *:last-child { margin-bottom: 0; }
${TIP} p { margin: 0 0 6px; }
${TIP} ul, ${TIP} ol { padding-left: 18px; margin: 4px 0; }
${TIP} li { margin-bottom: 2px; }
${TIP} blockquote { margin: 6px 0; padding: 1px 0 1px 10px; }
${TIP} h1 { font-size: 1.25em; font-weight: 700; margin: 6px 0 3px; }
${TIP} h2 { font-size: 1.15em; font-weight: 700; margin: 6px 0 3px; }
${TIP} h3, ${TIP} h4 { font-size: 1.05em; font-weight: 600; margin: 5px 0 3px; }
${TIP} pre { margin: 6px 0; padding: 6px 8px; }
`;

/**
 * Стили прозы. React 19 поднимает `<style href precedence>` в `<head>` и кладёт один раз,
 * сколько бы просмотрщиков ни было на экране.
 */
export function MarkdownProseStyles() {
	return (
		<style href='nw-md-prose' precedence='nw-prose'>
			{PROSE_CSS}
		</style>
	);
}

const cssSize = (v: number | string) => (typeof v === 'number' ? `${v}px` : v);

/** Переменные ширины колонки и базового размера для корня прозы (или его предка). */
export function proseVars(maxWidth: number | string = 820, fontSize: number | string = 14): React.CSSProperties {
	return { '--nw-prose-max': cssSize(maxWidth), '--nw-prose-size': cssSize(fontSize) } as React.CSSProperties;
}

export function MarkdownView({ children, maxWidth = 820, fontSize, variant = 'full', className }: MarkdownViewProps) {
	const tooltip = variant === 'tooltip';

	return (
		<div
			className={cn('nw-prose', tooltip && 'nw-prose-tooltip', className)}
			style={tooltip ? proseVars('100%', fontSize ?? 13) : proseVars(maxWidth, fontSize ?? 14)}
		>
			<MarkdownProseStyles />
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				rehypePlugins={[rehypeRaw, [rehypeSanitize, tooltip ? tooltipSanitizeSchema : descriptionSanitizeSchema]]}
				components={tooltip ? tooltipComponents : components}
			>
				{children}
			</ReactMarkdown>
		</div>
	);
}

export default MarkdownView;
