import { useEffect, useRef, useState } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import { registerMonacoClipboard } from '@/Utils/monacoClipboard';
import { commands, unwrap } from '@/Utils/specta';

const WINDOW_W = 900;
const WINDOW_H = 620;
const HEADER_H = 36;

function detectLanguage(filePath: string): string {
	const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
	switch (ext) {
		case 'json': return 'json';
		case 'js':
		case 'jsx': return 'javascript';
		case 'ts':
		case 'tsx': return 'typescript';
		case 'py': return 'python';
		case 'css':
		case 'scss':
		case 'less': return 'css';
		case 'html':
		case 'htm': return 'html';
		case 'xml': return 'xml';
		case 'yaml':
		case 'yml': return 'yaml';
		case 'sql': return 'sql';
		case 'sh':
		case 'bash':
		case 'zsh': return 'shell';
		default: return 'plaintext';
	}
}

function getFileName(filePath: string): string {
	return filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
}

export function TextPreview({ filePath }: { filePath: string }) {
	const editorRef = useRef<HTMLDivElement>(null);
	const editorInstRef = useRef<any>(null);
	const handleSaveRef = useRef<() => void>(() => {});
	const [modified, setModified] = useState(false);
	const fileName = getFileName(filePath);
	const language = detectLanguage(filePath);

	useEffect(() => {
		setModified(false);

		commands.previewResize({ width: WINDOW_W, height: WINDOW_H });

		let disposed = false;

		const init = async () => {
			const content = unwrap(await commands.readFileSync(filePath)) ?? '';
			if (disposed) return;

			const monaco = await import('monaco-editor');
			if (disposed) return;

			(self as any).MonacoEnvironment = {
				getWorker: () => {
					const blob = new Blob([''], { type: 'application/javascript' });
					return new Worker(URL.createObjectURL(blob));
				},
			};

			if (editorRef.current && !editorInstRef.current) {
				editorInstRef.current = monaco.editor.create(editorRef.current, {
					value: content,
					language: detectLanguage(filePath),
					theme: 'vs-dark',
					fontSize: 13,
					minimap: { enabled: false },
					scrollBeyondLastLine: false,
					wordWrap: 'on',
					automaticLayout: true,
					tabSize: 2,
					lineNumbers: 'on',
				});

				editorInstRef.current.onDidChangeModelContent(() => {
					if (!disposed) setModified(true);
				});

				// Ctrl+S внутри редактора — обходит React stopPropagation на обёртке
				editorInstRef.current.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
					handleSaveRef.current?.();
				});

				// F12 — открыть DevTools, когда фокус в Monaco (иначе stopPropagation глушит)
				editorInstRef.current.addCommand(monaco.KeyCode.F12, () => {
					window.tauriAPI.openDevTools();
				});

				// Esc — закрыть окно превью, когда фокус в Monaco.
				// Monaco по умолчанию ловит Esc для своих виджетов (Find), поэтому
				// глобальный useKeyboardShortcut в PreviewApp не сработает при фокусе в редакторе.
				editorInstRef.current.addCommand(monaco.KeyCode.Escape, () => {
					getCurrentWebviewWindow().close().catch(() => {});
				});

				// Буфер обмена в WKWebView: системные copy/paste API заблокированы,
				// а глобальный enableTextFieldShortcuts намеренно не трогает Monaco.
				// Регистрируем copy/cut/paste через плагин буфера Tauri (см. helper).
				registerMonacoClipboard(editorInstRef.current, monaco);
			}
		};

		init();

		return () => {
			disposed = true;
			editorInstRef.current?.dispose();
			editorInstRef.current = null;
		};
	}, [filePath]);

	const handleSave = async () => {
		if (!editorInstRef.current || !modified) return;
		const content = editorInstRef.current.getValue();
		try {
			// Атомарно (временный файл + rename), а не поверх исходного: здесь юзер
			// правит СВОЙ файл — субтитры, конфиг, скрипт. Обычная перезапись
			// усекает файл до нуля и лишь потом пишет содержимое: падение или
			// закрытие приложения в этот зазор оставляет пустой файл, а прежнего
			// текста уже нет. Общий `writeFile` намеренно оставлен неатомарным —
			// на него опираются плагины (дописывание, симлинки).
			unwrap(await commands.writeFileAtomic(filePath, content));
		} catch (e) {
			console.error('[TextPreview] writeFileAtomic failed:', e, '\n  path:', filePath);
			return;
		}
		setModified(false);
	};

	handleSaveRef.current = handleSave;

	// Глобальный Ctrl+S — на случай, если фокус не в редакторе (например, на кнопке Save).
	// Внутри редактора Ctrl+S перехватывается через editor.addCommand выше.
	useKeyboardShortcut({
		key: 's',
		modifiers: { ctrlOrMeta: true },
		skipOnInput: false,
		callback: (e) => { e.preventDefault(); handleSave(); },
	});

	// Шапка и кнопка Save — вне зоны перетаскивания окна (WebkitAppRegion — только в style).
	const noDrag = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;

	return (
		<div className='flex h-screen flex-col bg-background'>
			{/* Заголовок */}
			<div
				className='relative z-[1002] flex shrink-0 items-center gap-2 border-b border-border bg-ws-panel pl-3 pr-11'
				style={{ height: HEADER_H, ...noDrag }}
			>
				{/* Слева: имя файла + маркер изменений (занимает всё доступное пространство) */}
				<span className='flex-1 truncate font-mono text-[0.8125rem] text-ws-2'>
					{fileName}
					{modified && <span className='ml-1.5 text-warning'>●</span>}
				</span>

				{/* Справа: Save (если есть несохранённые) → язык файла у самого края */}
				{modified && (
					<button
						onClick={handleSave}
						className='shrink-0 cursor-pointer rounded-3 border border-success/40 bg-success/15 px-3 py-0.5 text-[0.6875rem] text-success outline-none'
						style={noDrag}
					>
						Save
					</button>
				)}
				<span className='shrink-0 rounded-3 border border-border/60 bg-ws-well px-1.5 py-px font-mono text-[0.6875rem] text-ws-4'>{language}</span>
			</div>

			{/* Monaco Editor */}
			<div
				ref={editorRef}
				className='flex-1 overflow-hidden'
				onKeyDown={(e) => e.stopPropagation()}
				onKeyUp={(e) => e.stopPropagation()}
			/>
		</div>
	);
}
