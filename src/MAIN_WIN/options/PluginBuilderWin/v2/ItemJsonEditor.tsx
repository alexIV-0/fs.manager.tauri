// JSON выбранного элемента (нода, строка, выход, блок «+») внизу правой колонки — по образцу
// ComponentJsonEditor вкладки полей v1: Monaco, правка применяется на каждом валидном JSON.
// Разница: применять решает вызывающий (`onApply`): он может отказать (ошибка) или применить
// не всё (пояснение — закрытые части, заданные кодом). `readOnly` — только просмотр.
//
// Пока в редакторе фокус, правки формы сверху сюда не пишутся (каретку не сбиваем); при уходе
// из редактора текст выравнивается по тому, что реально применилось.

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Info, Lock } from 'lucide-react';
import { registerMonacoClipboard } from '@/Utils/monacoClipboard';
import { sameJson } from './model';

export type JsonApplyResult = { error?: string; notice?: string };

const toJson = (v: unknown) => JSON.stringify(v, null, 2) ?? '';

export function ItemJsonEditor({
	editorKey,
	value,
	onApply,
	readOnly = false,
	title,
}: {
	/** Смена — новый элемент: текст сбрасывается. */
	editorKey: string;
	value: unknown;
	onApply: (parsed: unknown) => JsonApplyResult;
	readOnly?: boolean;
	title: string;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const editorRef = useRef<any>(null);
	const focused = useRef(false);
	const suppress = useRef(false);
	const valueRef = useRef(value);
	valueRef.current = value;
	const onApplyRef = useRef(onApply);
	onApplyRef.current = onApply;
	const [ready, setReady] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const setText = (text: string) => {
		const editor = editorRef.current;
		if (!editor || editor.getValue() === text) return;
		suppress.current = true;
		editor.setValue(text);
		suppress.current = false;
	};

	useEffect(() => {
		let disposed = false;
		(async () => {
			const monaco = await import('monaco-editor');
			if (disposed || !containerRef.current || editorRef.current) return;
			(self as any).MonacoEnvironment = {
				getWorker: () => {
					const blob = new Blob([''], { type: 'application/javascript' });
					return new Worker(URL.createObjectURL(blob));
				},
			};
			const editor = monaco.editor.create(containerRef.current, {
				value: toJson(valueRef.current),
				language: 'json',
				theme: 'vs-dark',
				fontSize: 12,
				minimap: { enabled: false },
				scrollBeyondLastLine: false,
				wordWrap: 'on',
				lineNumbers: 'on',
				folding: true,
				automaticLayout: true,
				tabSize: 2,
				readOnly,
				renderLineHighlight: 'none',
				scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
			});
			editorRef.current = editor;
			editor.onDidChangeModelContent(() => {
				if (suppress.current) return;
				let parsed: unknown;
				try {
					parsed = JSON.parse(editor.getValue());
				} catch (e: any) {
					setError(e?.message ?? 'неверный JSON');
					return;
				}
				const res = onApplyRef.current(parsed);
				setError(res.error ?? null);
				setNotice(res.notice ?? null);
			});
			editor.onDidFocusEditorText(() => (focused.current = true));
			editor.onDidBlurEditorText(() => {
				focused.current = false;
				// Валидный текст — показать, что реально применилось (закрытое вернулось).
				try {
					if (!sameJson(JSON.parse(editor.getValue()), valueRef.current)) setText(toJson(valueRef.current));
				} catch {
					/* неверный JSON оставляем — человек его ещё правит */
				}
			});
			registerMonacoClipboard(editor, monaco);
			setReady(true);
		})();
		return () => {
			disposed = true;
			editorRef.current?.dispose();
			editorRef.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		editorRef.current?.updateOptions({ readOnly });
	}, [readOnly, ready]);

	// Другой элемент — новый текст, сообщения сброшены.
	useEffect(() => {
		if (!ready) return;
		setText(toJson(valueRef.current));
		setError(null);
		setNotice(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [editorKey, ready]);

	// Правка формы того же элемента — отразить, если человек не печатает здесь.
	useEffect(() => {
		if (!ready || focused.current) return;
		const editor = editorRef.current;
		try {
			if (sameJson(JSON.parse(editor.getValue()), value)) return;
		} catch {
			/* в редакторе неверный JSON — заменим */
		}
		setText(toJson(value));
		setError(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [value, ready]);

	return (
		<div className='flex h-full min-h-0 flex-col bg-ws-well'>
			<div className='flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-1'>
				<span className='font-mono text-[0.6875rem] text-info'>json</span>
				<span className='truncate text-[0.625rem] text-ws-4'>{title}</span>
				{readOnly && (
					<span className='ml-auto inline-flex shrink-0 items-center gap-1 text-[0.625rem] text-warning'>
						<Lock className='h-2.5 w-2.5' />
						только просмотр
					</span>
				)}
			</div>
			{error && (
				<div className='flex shrink-0 items-start gap-1.5 border-b border-border px-3 py-1 text-[0.625rem] text-destructive'>
					<AlertCircle className='mt-px h-3 w-3 shrink-0' />
					<span className='font-mono'>{error} — не применено</span>
				</div>
			)}
			{!error && notice && (
				<div className='flex shrink-0 items-start gap-1.5 border-b border-border px-3 py-1 text-[0.625rem] text-warning'>
					<Info className='mt-px h-3 w-3 shrink-0' />
					<span>{notice}</span>
				</div>
			)}
			<div ref={containerRef} className='min-h-0 flex-1' />
		</div>
	);
}
