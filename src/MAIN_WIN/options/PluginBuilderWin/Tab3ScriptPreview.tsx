// Вкладка «код» — исходник плагина (TypeScript) в Monaco. Нет файла — заготовка generateScriptTemplate.
import { useCallback, useEffect, useRef } from 'react';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import type { PluginJsonData } from './types';
import { generateScriptTemplate } from './types';

interface Tab3Props {
	pluginJson: PluginJsonData;
	scriptContent: string | null;
	onScriptChange?: (v: string) => void;
}

const badgeClass = 'px-2 py-0 text-[0.625rem] font-normal';

export function Tab3ScriptPreview({ pluginJson, scriptContent, onScriptChange }: Tab3Props) {
	const editorRef = useRef<HTMLDivElement>(null);
	const monacoRef = useRef<any>(null);
	const editorInst = useRef<any>(null);

	const funcName = pluginJson.main.replace(/\.js$/, 'Func');
	const scriptName = pluginJson.main.replace('.js', '.ts');
	const initialContent = scriptContent ?? generateScriptTemplate(funcName);

	// Init Monaco (lazy, same pattern as TextEditProperty)
	const initMonaco = useCallback(async () => {
		if (monacoRef.current) return;
		const monaco = await import('monaco-editor');
		monacoRef.current = monaco;
		(self as any).MonacoEnvironment = {
			getWorker: () => {
				const blob = new Blob([''], { type: 'application/javascript' });
				return new Worker(URL.createObjectURL(blob));
			},
		};
	}, []);

	const mountEditor = useCallback(() => {
		if (!editorRef.current || !monacoRef.current || editorInst.current) return;
		const monaco = monacoRef.current;
		editorInst.current = monaco.editor.create(editorRef.current, {
			value: initialContent,
			language: 'typescript',
			theme: 'vs-dark',
			fontSize: 13,
			minimap: { enabled: false },
			scrollBeyondLastLine: false,
			wordWrap: 'on',
			lineNumbers: 'on',
			folding: true,
			automaticLayout: true,
			tabSize: 2,
			formatOnPaste: true,
			formatOnType: true,
			renderLineHighlight: 'line',
		});
		if (onScriptChange) {
			editorInst.current.onDidChangeModelContent(() => {
				onScriptChange(editorInst.current.getValue());
			});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		let cancelled = false;
		initMonaco().then(() => {
			if (!cancelled) {
				const t = setTimeout(() => mountEditor(), 50);
				return () => clearTimeout(t);
			}
		});
		return () => {
			cancelled = true;
			editorInst.current?.dispose();
			editorInst.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Sync content if scriptContent changes externally (e.g. plugin load)
	useEffect(() => {
		if (!editorInst.current) return;
		const current = editorInst.current.getValue();
		const next = scriptContent ?? generateScriptTemplate(funcName);
		if (current !== next) {
			editorInst.current.setValue(next);
		}
	}, [scriptContent, funcName]);

	return (
		<div className='flex h-full flex-col'>
			{/* Шапка */}
			<div className='flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5'>
				<span className='text-xs text-ws-3'>
					Файл: <strong className='text-ws-2'>{scriptName}</strong>
				</span>
				{!scriptContent ? (
					<Badge variant='outline' className={cn(badgeClass, 'border-border text-ws-3')}>
						будет создан при первом сохранении
					</Badge>
				) : (
					<Badge variant='outline' className={cn(badgeClass, 'border-success/60 text-success')}>
						существующий файл
					</Badge>
				)}
				<Badge variant='outline' className={cn(badgeClass, 'ml-auto border-info/40 bg-info/10 text-info')}>
					TypeScript
				</Badge>
			</div>

			{/* Monaco */}
			<div ref={editorRef} className='min-h-0 flex-1' />
		</div>
	);
}
