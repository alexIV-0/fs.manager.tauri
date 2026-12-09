// Вкладка «Код» (v2): run.ts в Monaco. Подход — как во вкладке кода v1 (Tab3ScriptPreview):
// Monaco грузится лениво, пустой воркер; плюс буфер обмена Tauri, как в ComponentJsonEditor.

import { useEffect, useRef } from 'react';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { registerMonacoClipboard } from '@/Utils/monacoClipboard';

const badgeClass = 'px-2 py-0 text-[0.625rem] font-normal';

export function TabCodeV2({ value, onChange }: { value: string | null; onChange: (v: string) => void }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const editorInst = useRef<any>(null);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const initial = useRef(value ?? '');

	useEffect(() => {
		let disposed = false;
		(async () => {
			const monaco = await import('monaco-editor');
			if (disposed || !containerRef.current || editorInst.current) return;
			(self as any).MonacoEnvironment = {
				getWorker: () => {
					const blob = new Blob([''], { type: 'application/javascript' });
					return new Worker(URL.createObjectURL(blob));
				},
			};
			const editor = monaco.editor.create(containerRef.current, {
				value: initial.current,
				language: 'typescript',
				theme: 'vs-dark',
				fontSize: 13,
				minimap: { enabled: false },
				scrollBeyondLastLine: false,
				wordWrap: 'on',
				lineNumbers: 'on',
				folding: true,
				automaticLayout: true,
				// Исходники плагинов — с табами.
				tabSize: 4,
				insertSpaces: false,
				renderLineHighlight: 'line',
			});
			editorInst.current = editor;
			editor.onDidChangeModelContent(() => onChangeRef.current(editor.getValue()));
			registerMonacoClipboard(editor, monaco);
		})();
		return () => {
			disposed = true;
			editorInst.current?.dispose();
			editorInst.current = null;
		};
	}, []);

	// Текст поменялся снаружи (загрузили другой плагин) — показать.
	useEffect(() => {
		const editor = editorInst.current;
		if (!editor) {
			initial.current = value ?? '';
			return;
		}
		if (editor.getValue() !== (value ?? '')) editor.setValue(value ?? '');
	}, [value]);

	return (
		<div className='flex h-full flex-col'>
			<div className='flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5'>
				<span className='text-xs text-ws-3'>
					Файл: <strong className='text-ws-2'>run.ts</strong>
				</span>
				{value === null ? (
					<Badge variant='outline' className={cn(badgeClass, 'border-warning/60 text-warning')}>
						файла нет — появится при сохранении
					</Badge>
				) : (
					<Badge variant='outline' className={cn(badgeClass, 'border-success/60 text-success')}>
						существующий файл
					</Badge>
				)}
				<span className='text-[0.6875rem] text-ws-4'>описание ноды — во вкладке «Нода» (node.ts)</span>
				<Badge variant='outline' className={cn(badgeClass, 'ml-auto border-info/40 bg-info/10 text-info')}>
					TypeScript
				</Badge>
			</div>
			<div ref={containerRef} className='min-h-0 flex-1' />
		</div>
	);
}
