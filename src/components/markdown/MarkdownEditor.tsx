/**
 * Редактор описания. Tailwind-версия src/components/markdown/MarkdownEditor.tsx
 * (openspec/changes/move-node-win-to-tailwind, задача 6.1): логика (Tiptap, история,
 * сериализация, картинки) — общая с главным окном, меняется только обвязка.
 *
 * Два режима, одна панель кнопок:
 *
 *   • `rich` (по умолчанию) — правка сразу в отрисованном виде (Tiptap/ProseMirror);
 *   • `md` — текст markdown слева, превью справа.
 *
 * Почему не `contentEditable` поверх превью: браузер на каждый Enter и вставку
 * рожает свои `div`/`br`/`span style`, и обратное превращение в markdown теряет
 * структуру. Поэтому WYSIWYG стоит на модели документа, а markdown получается
 * сериализацией (`markdownSerialize.ts`); обратно документ собирается из HTML
 * (`markdownToHtml.ts`).
 *
 * Источник истины — строка markdown (`md`). В режиме `md` её ведёт наша история
 * правок, в режиме `rich` — документ Tiptap, и на каждое изменение она
 * пересобирается. При переключении режима значение переносится через markdown, а
 * не через внутренние структуры: так проверяется, что формат ничего не теряет.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import clipboard from 'tauri-plugin-clipboard-api';
import { readText as readClipboardText } from '@tauri-apps/plugin-clipboard-manager';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { NumberInput } from '@kit/ui/number-input';
import { cn } from '@kit/ui/cn';
import { commands, unwrap } from '@/Utils/specta';
import { useMarkdownHistory } from '@/components/markdown/useMarkdownHistory';
import { prepareImage } from '@/components/markdown/prepareImage';
import { DESCRIPTION_SIZE_WARN } from '@/components/markdown/markdownFormat';
import { createTextApi } from '@/components/markdown/editorApi';
import { useDescriptionFontSize } from '@/components/markdown/useDescriptionFontSize';
import { createTiptapApi } from '@/components/markdown/tiptapApi';
import { docToMarkdown, type DocNode } from '@/components/markdown/markdownSerialize';
import { markdownToEditorHtml } from '@/components/markdown/markdownToHtml';
import {
	BlockAttrs,
	Details,
	DetailsSummary,
	DescTableCell,
	DescTableHeader,
	DescTaskItem,
	DescTaskList,
	TextColor,
} from '@/components/markdown/tiptapExtensions';
import type { TextState } from '@/components/markdown/markdownCommands';
import { humanSize } from '@/Utils/format';
import MarkdownView, { MarkdownProseStyles, proseVars } from './MarkdownView';
import MarkdownToolbar, { type ViewMode } from './MarkdownToolbar';

interface MarkdownEditorProps {
	value: string;
	onChange: (v: string) => void;
	/** Меняется, когда содержимое пришло извне (загрузка файла) — сбрасывает историю. */
	loadKey?: number | string;
	minHeight?: number | string;
}

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'];

/**
 * Служебное оформление полотна редактора: в превью этого нет и быть не должно.
 * Типографика самого текста — общая с просмотрщиком (`MarkdownView`, класс `nw-prose-pm`).
 */
const CANVAS_CSS = `
.nw-prose-pm .ProseMirror {
	width: var(--nw-pm-width, 100%);
	min-height: 100%;
	padding: 12px 16px;
	outline: none;
}
.nw-prose-pm .ProseMirror table { min-width: 360px; }
.nw-prose-pm .ProseMirror .selectedCell:after {
	content: "";
	position: absolute;
	inset: 0;
	background-color: hsl(var(--primary) / 0.13);
	pointer-events: none;
}
.nw-prose-pm .ProseMirror td, .nw-prose-pm .ProseMirror th { position: relative; }
`;

/** `data:...;base64,...` → Blob, без fetch (CSP на `data:` может не пустить). */
function dataUrlToBlob(dataUrl: string): Blob {
	const [head, b64] = dataUrl.split(',');
	const mime = /data:([^;]+)/.exec(head)?.[1] ?? 'application/octet-stream';
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
	return new Blob([bytes], { type: mime });
}

export function MarkdownEditor({ value, onChange, loadKey, minHeight = 420 }: MarkdownEditorProps) {
	const [mode, setMode] = useState<ViewMode>('rich');
	const [narrow, setNarrow] = useState(false);
	// Базовый размер: заголовки и подписи заданы в `em`, поэтому тянутся за ним.
	const [fontSize, setFontSize] = useDescriptionFontSize();
	const [busy, setBusy] = useState(false);
	const [md, setMd] = useState(value);
	const mdRef = useRef(value);

	const history = useMarkdownHistory(value);
	const taRef = useRef<HTMLTextAreaElement | null>(null);
	const serializeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Диалоги вставки
	const [linkOpen, setLinkOpen] = useState(false);
	const [linkText, setLinkText] = useState('');
	const [linkUrl, setLinkUrl] = useState('');
	const [tableOpen, setTableOpen] = useState(false);
	const [cols, setCols] = useState(3);
	const [rows, setRows] = useState(2);
	const [header, setHeader] = useState(true);
	const [codeOpen, setCodeOpen] = useState(false);
	const [codeLang, setCodeLang] = useState('ts');

	const setMarkdown = useCallback((next: string) => {
		mdRef.current = next;
		setMd(next);
	}, []);

	const editor = useEditor({
		// Без этого кнопки не подсвечивались бы: React не знал бы о смене выделения.
		shouldRerenderOnTransaction: true,
		extensions: [
			StarterKit.configure({
				link: { openOnClick: false, autolink: true },
				codeBlock: { languageClassPrefix: 'language-' },
			}),
			Highlight.configure({ multicolor: false }),
			Image.configure({ allowBase64: true }),
			TableKit.configure({
				table: { resizable: false },
				tableHeader: false,
				tableCell: false,
			}),
			DescTableHeader,
			DescTableCell,
			DescTaskList,
			DescTaskItem.configure({ nested: true }),
			TextColor,
			BlockAttrs,
			Details,
			DetailsSummary,
		],
		content: '',
		onUpdate: ({ editor: ed }) => {
			// Пересборка markdown дебаунсом: на большом описании с картинками
			// сериализовать на каждое нажатие клавиши дорого.
			if (serializeTimer.current) clearTimeout(serializeTimer.current);
			serializeTimer.current = setTimeout(() => {
				serializeTimer.current = null;
				setMarkdown(docToMarkdown(ed.getJSON() as DocNode));
			}, 250);
		},
	});

	// ── Загрузка файла и переключение режимов ────────────────────────────────

	/** Положить markdown в документ редактора, не вызывая onUpdate. */
	const loadIntoEditor = useCallback(
		(text: string) => {
			if (!editor) return;
			editor.commands.setContent(markdownToEditorHtml(text), { emitUpdate: false });
		},
		[editor],
	);

	useEffect(() => {
		setMarkdown(value);
		history.reset(value);
		if (mode === 'rich') loadIntoEditor(value);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [loadKey, editor]);

	const switchMode = useCallback(
		(next: ViewMode) => {
			if (next === mode) return;
			if (next === 'rich') {
				// Из текста в документ — через markdown, как и при загрузке файла.
				loadIntoEditor(mdRef.current);
			} else {
				// Из документа в текст: додавливаем незавершённую сериализацию.
				if (serializeTimer.current && editor) {
					clearTimeout(serializeTimer.current);
					serializeTimer.current = null;
					const text = docToMarkdown(editor.getJSON() as DocNode);
					mdRef.current = text;
					setMd(text);
					history.reset(text);
				} else {
					history.reset(mdRef.current);
				}
			}
			setMode(next);
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[mode, editor, loadIntoEditor],
	);

	// Текст из истории — источник истины в режиме `md`.
	useEffect(() => {
		if (mode === 'md') setMarkdown(history.state.value);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [history.state.value, mode]);

	// Наружу отдаём только markdown.
	useEffect(() => {
		onChange(md);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [md]);

	// После команды или отмены возвращаем выделение в текстовое поле.
	useEffect(() => {
		if (mode !== 'md') return;
		const ta = taRef.current;
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(history.state.selStart, history.state.selEnd);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [history.syncKey]);

	// ── Панель кнопок ───────────────────────────────────────────────────────

	const readState = useCallback((): TextState => {
		const ta = taRef.current;
		return {
			value: history.state.value,
			selStart: ta ? ta.selectionStart : history.state.selStart,
			selEnd: ta ? ta.selectionEnd : history.state.selEnd,
		};
	}, [history.state]);

	const applyText = useCallback(
		(fn: (s: TextState) => TextState) => {
			history.commit(fn(readState()));
		},
		[history, readState],
	);

	const api = useMemo(
		() => (mode === 'rich' ? createTiptapApi(editor) : createTextApi(applyText, readState)),
		[mode, editor, applyText, readState],
	);

	const undo = useCallback(() => {
		if (mode === 'rich') editor?.chain().focus().undo().run();
		else history.undo();
	}, [mode, editor, history]);

	const redo = useCallback(() => {
		if (mode === 'rich') editor?.chain().focus().redo().run();
		else history.redo();
	}, [mode, editor, history]);

	const canUndo = mode === 'rich' ? Boolean(editor?.can().undo()) : history.canUndo;
	const canRedo = mode === 'rich' ? Boolean(editor?.can().redo()) : history.canRedo;

	// ── Картинки ────────────────────────────────────────────────────────────

	const insertBlob = useCallback(
		async (blob: Blob, alt: string) => {
			setBusy(true);
			try {
				const img = await prepareImage(blob);
				api.image(alt, img.dataUrl);
			} catch (err) {
				window.alert(`Не удалось вставить картинку:\n${String(err)}`);
			} finally {
				setBusy(false);
			}
		},
		[api],
	);

	const pickImage = useCallback(async () => {
		const paths = unwrap(
			await commands.selectFiles({ multiSelect: false, filters: [{ name: 'Картинки', extensions: IMAGE_EXTS }] }),
		);
		const path = paths?.[0];
		if (!path) return;
		// read_media_preview отдаёт готовый data-URI для картинок — читать байты
		// отдельной командой не нужно.
		const dataUrl = unwrap(await commands.readMediaPreview(path));
		if (!dataUrl) {
			window.alert('Не удалось прочитать картинку');
			return;
		}
		const name = path.split(/[\\/]/).pop() ?? 'картинка';
		await insertBlob(dataUrlToBlob(dataUrl), name.replace(/\.[^.]+$/, ''));
	}, [insertBlob]);

	/**
	 * Вставка картинки из буфера. Два пути: HTML-буфер срабатывает, когда
	 * копировали внутри webview, а системный скриншот в него не попадает вообще —
	 * его достаём плагином буфера Tauri (права в capabilities/default.json).
	 */
	const handleImagePaste = useCallback(
		async (data: DataTransfer | null): Promise<boolean> => {
			const file = Array.from(data?.files ?? []).find((f) => f.type.startsWith('image/'));
			if (file) {
				await insertBlob(file, 'вставка');
				return true;
			}
			try {
				if (await clipboard.hasImage()) {
					const blob = (await clipboard.readImageBinary('Blob')) as Blob;
					await insertBlob(blob, 'вставка');
					return true;
				}
			} catch {
				// картинки в буфере нет — обычная текстовая вставка идёт своим ходом
			}
			return false;
		},
		[insertBlob],
	);

	// В WYSIWYG перехватываем вставку на уровне ProseMirror.
	useEffect(() => {
		if (!editor) return;
		const dom = editor.view.dom;
		const onPaste = (e: ClipboardEvent) => {
			const hasImage = Array.from(e.clipboardData?.files ?? []).some((f) => f.type.startsWith('image/'));
			// Отменяем вставку только когда картинка видна синхронно. Системный
			// скриншот в `clipboardData` не попадает вообще, о нём узнаём асинхронно —
			// и обычная вставка в этом случае всё равно пустая, отменять нечего.
			if (hasImage) e.preventDefault();
			void handleImagePaste(e.clipboardData);
		};
		dom.addEventListener('paste', onPaste);
		return () => dom.removeEventListener('paste', onPaste);
	}, [editor, handleImagePaste]);

	const openLink = useCallback(async () => {
		setLinkText(api.selection());
		let url = '';
		try {
			const text = (await readClipboardText()) ?? '';
			if (/^(https?:\/\/|mailto:)/i.test(text.trim())) url = text.trim();
		} catch {
			// буфер недоступен — поле останется пустым
		}
		setLinkUrl(url);
		setLinkOpen(true);
	}, [api]);

	// ── Горячие клавиши текстового режима ───────────────────────────────────

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
			const mod = e.metaKey || e.ctrlKey;
			if (!mod) {
				if (e.key === 'Tab') {
					e.preventDefault();
					api.indent(e.shiftKey ? -1 : 1);
				}
				return;
			}
			const k = e.key.toLowerCase();
			if (k === 'z' && !e.shiftKey) {
				e.preventDefault();
				undo();
			} else if ((k === 'z' && e.shiftKey) || k === 'y') {
				e.preventDefault();
				redo();
			} else if (k === 'b') {
				e.preventDefault();
				api.bold();
			} else if (k === 'i') {
				e.preventDefault();
				api.italic();
			} else if (k === 'u') {
				e.preventDefault();
				api.underline();
			} else if (k === 'e') {
				e.preventDefault();
				api.inlineCode();
			} else if (k === 'k') {
				e.preventDefault();
				void openLink();
			}
		},
		[api, undo, redo, openLink],
	);

	const bytes = new TextEncoder().encode(md).length;
	const sizeWarn = bytes > DESCRIPTION_SIZE_WARN;

	const richCanvas = (
		<div
			className={cn('nw-prose-pm flex min-w-0 flex-1 overflow-auto bg-background', narrow ? 'justify-center' : 'justify-start')}
			style={{ ...proseVars(narrow ? 380 : 820, fontSize), '--nw-pm-width': narrow ? '380px' : '100%' } as React.CSSProperties}
		>
			<EditorContent editor={editor} className={cn('flex w-full', narrow ? 'justify-center' : 'justify-start')} />
		</div>
	);

	const textArea = (
		<textarea
			ref={taRef}
			spellCheck={false}
			value={history.state.value}
			onChange={(e) => history.type({ value: e.target.value, selStart: e.target.selectionStart, selEnd: e.target.selectionEnd })}
			onKeyDown={handleKeyDown}
			onPaste={(e) => {
				const hasImage = Array.from(e.clipboardData?.files ?? []).some((f) => f.type.startsWith('image/'));
				if (hasImage) e.preventDefault();
				void handleImagePaste(e.clipboardData);
			}}
			placeholder='Описание проекта. Здесь виден сам markdown — тот же текст, что уедет на сайт.'
			className='min-w-0 flex-1 resize-none border-none bg-ws-well px-3 py-2.5 font-mono leading-[1.55] text-ws-2 outline-none [tab-size:2] placeholder:text-muted-foreground'
			style={{ fontSize: Math.max(12, fontSize - 2) }}
		/>
	);

	const preview = (
		<div className={cn('flex min-w-0 flex-1 overflow-auto border-l border-border bg-background', narrow ? 'justify-center' : 'justify-start')}>
			<div className='max-w-full px-3.5 py-2.5' style={{ width: narrow ? 380 : '100%' }}>
				<MarkdownView maxWidth={narrow ? 380 : 820} fontSize={fontSize}>
					{md}
				</MarkdownView>
			</div>
		</div>
	);

	return (
		<div className='flex h-full flex-col overflow-hidden rounded border border-border' style={{ minHeight }}>
			<MarkdownProseStyles />
			<style href='nw-md-canvas' precedence='nw-prose'>
				{CANVAS_CSS}
			</style>

			<MarkdownToolbar
				api={api}
				onLink={openLink}
				onImage={pickImage}
				onTable={() => setTableOpen(true)}
				onCodeBlock={() => setCodeOpen(true)}
				undo={undo}
				redo={redo}
				canUndo={canUndo}
				canRedo={canRedo}
				mode={mode}
				setMode={switchMode}
				narrow={narrow}
				setNarrow={setNarrow}
				fontSize={fontSize}
				setFontSize={setFontSize}
				sizeText={busy ? 'обработка картинки…' : humanSize(bytes)}
				sizeWarn={sizeWarn}
			/>

			<div className='flex min-h-0 flex-1'>
				{mode === 'rich' ? (
					richCanvas
				) : (
					<>
						{textArea}
						{preview}
					</>
				)}
			</div>

			{/* Ссылка */}
			<Dialog open={linkOpen} onOpenChange={setLinkOpen}>
				<DialogContent aria-describedby={undefined} className='max-w-[600px] gap-3 p-5'>
					<DialogHeader>
						<DialogTitle className='text-sm'>Ссылка</DialogTitle>
					</DialogHeader>
					<div className='flex flex-col gap-4 pt-1'>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='md-link-text'>Текст</Label>
							<Input id='md-link-text' variant='box' className='h-9' value={linkText} onChange={(e) => setLinkText(e.target.value)} autoFocus />
						</div>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='md-link-url'>Адрес</Label>
							<Input
								id='md-link-url'
								variant='box'
								className='h-9'
								value={linkUrl}
								onChange={(e) => setLinkUrl(e.target.value)}
								placeholder='https://'
							/>
						</div>
					</div>
					<DialogFooter className='gap-2'>
						<Button size='sm' variant='ghost' onClick={() => setLinkOpen(false)}>
							Отмена
						</Button>
						<Button
							size='sm'
							disabled={!linkUrl.trim()}
							onClick={() => {
								api.link(linkText.trim(), linkUrl.trim());
								setLinkOpen(false);
							}}
						>
							Вставить
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Таблица */}
			<Dialog open={tableOpen} onOpenChange={setTableOpen}>
				<DialogContent aria-describedby={undefined} className='w-auto gap-3 p-5'>
					<DialogHeader>
						<DialogTitle className='text-sm'>Таблица</DialogTitle>
					</DialogHeader>
					<div className='flex items-end gap-4 pt-1'>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='md-table-cols'>Столбцов</Label>
							<NumberInput id='md-table-cols' variant='box' className='w-[110px]' value={cols} onChange={(v) => setCols(v ?? 0)} />
						</div>
						<div className='flex flex-col gap-1.5'>
							<Label htmlFor='md-table-rows'>Строк</Label>
							<NumberInput id='md-table-rows' variant='box' className='w-[110px]' value={rows} onChange={(v) => setRows(v ?? 0)} />
						</div>
						<div className='flex h-9 items-center gap-2'>
							<Checkbox id='md-table-header' checked={header} onCheckedChange={(v) => setHeader(v === true)} />
							<Label htmlFor='md-table-header'>Шапка</Label>
						</div>
					</div>
					<DialogFooter className='gap-2'>
						<Button size='sm' variant='ghost' onClick={() => setTableOpen(false)}>
							Отмена
						</Button>
						<Button
							size='sm'
							onClick={() => {
								api.table(cols, rows, header);
								setTableOpen(false);
							}}
						>
							Вставить
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Блок кода */}
			<Dialog open={codeOpen} onOpenChange={setCodeOpen}>
				<DialogContent aria-describedby={undefined} className='w-auto gap-3 p-5'>
					<DialogHeader>
						<DialogTitle className='text-sm'>Блок кода</DialogTitle>
					</DialogHeader>
					<div className='flex flex-col gap-1.5 pt-1'>
						<Label htmlFor='md-code-lang'>Язык</Label>
						<Input
							id='md-code-lang'
							variant='box'
							className='h-9'
							value={codeLang}
							onChange={(e) => setCodeLang(e.target.value)}
							placeholder='ts, json, bash…'
							autoFocus
						/>
					</div>
					<DialogFooter className='gap-2'>
						<Button size='sm' variant='ghost' onClick={() => setCodeOpen(false)}>
							Отмена
						</Button>
						<Button
							size='sm'
							onClick={() => {
								api.codeBlock(codeLang.trim());
								setCodeOpen(false);
							}}
						>
							Вставить
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

export default MarkdownEditor;
