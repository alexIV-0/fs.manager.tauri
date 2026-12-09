import { useEffect, useState } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import { VideoPreview } from './components/VideoPreview';
import { AudioPreview } from './components/AudioPreview';
import { ImagePreview } from './components/ImagePreview';
import { TextPreview } from './components/TextPreview';

// В Tauri JS-вызов window.close() из соображений безопасности не работает
// (он работает только для окон, открытых через window.open()).
// Используем нативный API Tauri.
const closeWindow = () => {
	getCurrentWebviewWindow().close().catch(() => {});
};

export interface PreviewData {
	filePath: string;
	fileType: string;
}

// Расширения, которые всегда открываются в текстовом редакторе
// независимо от того, что вернул getFileTypeByExtname
const TEXT_EXTS = new Set([
	'txt', 'json', 'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'less',
	'html', 'htm', 'xml', 'yaml', 'yml', 'md', 'markdown',
	'sh', 'bash', 'zsh', 'py', 'rb', 'php', 'go', 'rs', 'java',
	'c', 'cpp', 'h', 'hpp', 'cs', 'swift', 'kt', 'sql',
	'vtt', 'srt', 'lrc', 'csv', 'tsv', 'ini', 'toml', 'env',
]);

// Определяем тип для компонента превью по расширению файла и типу из IPC
function resolveViewType(fileType: string, filePath: string): 'video' | 'audio' | 'images' | 'text' | 'unsupported' {
	const ext = filePath.split('.').pop()?.toLowerCase() ?? '';

	// Сначала проверяем расширение — оно точнее для текстовых файлов
	if (TEXT_EXTS.has(ext)) return 'text';

	// Затем используем тип из IPC
	switch (fileType) {
		case 'video': return 'video';
		case 'audio': return 'audio';
		case 'image': return 'images';
		case 'text':
		case 'title':
		case 'xlsx':
			return 'text';
		default:
			return 'unsupported';
	}
}

function PreviewApp() {
	const [data, setData] = useState<PreviewData | null>(null);

	useEffect(() => {
		window.tauriAPI.onUpdateData((_event: any, rawData: string) => {
			try {
				setData(JSON.parse(rawData));
			} catch {
				console.error('Invalid preview data:', rawData);
			}
		});

		window.tauriAPI.requestData();

		// DEBUG: логируем размеры окна на старте и при каждом ресайзе
		const logSize = (tag: string) => {
			console.log(
				`[PreviewApp ${tag}] innerW=${window.innerWidth} innerH=${window.innerHeight} ` +
				`aspect=${(window.innerWidth / window.innerHeight).toFixed(4)} ` +
				`dpr=${window.devicePixelRatio} ` +
				`outerW=${window.outerWidth} outerH=${window.outerHeight}`
			);
		};
		logSize('mount');
		const onResize = () => logSize('resize');
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	// Esc — закрыть окно, даже если фокус в Monaco-редакторе.
	useKeyboardShortcut({
		key: 'Escape',
		skipOnInput: false,
		callback: () => closeWindow(),
	});

	useKeyboardShortcut({
		key: 'F12',
		skipOnInput: false,
		callback: () => window.tauriAPI.openDevTools(),
	});

	// Drag-зона по верху окна (32px) — за неё можно перетаскивать окно.
	// Кнопка закрытия убрана: окно закрывается по Esc или нативной кнопкой OS.
	const chrome = (
		<div className='fixed inset-x-0 top-0 z-[1000] h-[32px]' style={{ WebkitAppRegion: 'drag' } as any} />
	);

	if (!data) {
		return (
			<>
				{chrome}
				<div className='flex h-screen items-center justify-center bg-ws-well font-[system-ui,sans-serif] text-sm text-ws-5'>
					Waiting for file...
				</div>
			</>
		);
	}

	const { filePath, fileType } = data;
	const viewType = resolveViewType(fileType, filePath);

	const content = (() => {
		switch (viewType) {
			case 'video':
				return <VideoPreview key={filePath} filePath={filePath} />;
			case 'audio':
				return <AudioPreview key={filePath} filePath={filePath} />;
			case 'images':
				return <ImagePreview key={filePath} filePath={filePath} />;
			case 'text':
				return <TextPreview key={filePath} filePath={filePath} />;
			default:
				return (
					<div className='flex h-screen flex-col items-center justify-center gap-2.5 bg-ws-well font-[system-ui,sans-serif] text-ws-5'>
						<span className='text-[0.9375rem]'>Cannot preview this file type</span>
						<span className='max-w-[400px] break-all text-center text-xs text-ws-5/70'>{filePath}</span>
					</div>
				);
		}
	})();

	return (
		<>
			{content}
			{chrome}
		</>
	);
}

export default PreviewApp;
