/**
 * Описание проекта — `{project}/options/description.md`. Tailwind-версия
 * src/components/ProjectDescriptionModal.tsx на @kit/ui/dialog
 * (openspec/changes/move-node-win-to-tailwind, задача 6.1): чтение, сверка и запись — те же.
 *
 * Файл сам по себе едет на сайт: `options/description.md` — это третий служебный
 * сайдкар (`Sidecar::Description` в `src-tauri/src/storage/types.rs`), его
 * перехватывает `upload_local` и кладёт в канонический ключ, по которому читает
 * сайт. Поэтому здесь никакой сетевой логики: записали файл — дальше сработает
 * вотчер. Заливать его обычным путём `presign`/`notify` НЕЛЬЗЯ: объект ляжет
 * рядом с тем, который читает сайт (`R2_SYNC_PLAN.md`, п. 25).
 *
 * Формат содержимого — контракт с сайтом:
 * `ideasAndTest/DESCRIPTION_FORMAT_CONTRACT.md`.
 *
 * Модалка открывается из двух окон (MAIN_WIN и NODE_WIN) — это разные JS-реалмы,
 * поэтому источник истины здесь только файл, никакого общего стора.
 */

import { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';
import { ensureDir, ensureLocalStrict, markUploads } from '@/Utils/storageSeam';
import { DESCRIPTION_FILE, DESCRIPTION_SIZE_WARN } from '@/components/markdown/markdownFormat';
import MarkdownEditor from '@/components/markdown/MarkdownEditor';

interface ProjectDescriptionModalProps {
	open: boolean;
	onClose: () => void;
	projectName: string;
	/** Путь к папке проекта (не к `options/`). */
	projectPath: string;
}

/** Что вышло из чтения: текст и признак «скачать не удалось». */
interface DescriptionRead {
	text: string;
	/** Файл в облаке есть, но байты не приехали. Пустоту показывать нельзя. */
	failed: boolean;
}

/**
 * Прочитать файл описания. Нет файла — пустая строка, это нормальный случай.
 *
 * У облачного проекта локальной копии `description.md` может не быть вовсе:
 * структура зеркала на диске не материализуется, описание правили на сайте. Без
 * гидрации окно открывалось бы пустым, а первое сохранение залило бы эту пустоту
 * поверх облачного текста — ровно та же ловушка, что у `options.json`.
 *
 * Поэтому `ensureLocalStrict`: «не скачалось» обязано отличаться от «файла нет».
 */
async function readDescription(projectPath: string): Promise<DescriptionRead> {
	const path = joinPath(projectPath, 'options', DESCRIPTION_FILE);
	try {
		await ensureLocalStrict(path);
	} catch {
		return { text: '', failed: true };
	}
	try {
		return { text: unwrap(await commands.readFileSync(path)), failed: false };
	} catch {
		// Файла нет ни на диске, ни в облаке — новый проект без описания.
		return { text: '', failed: false };
	}
}

export function ProjectDescriptionModal({ open, onClose, projectName, projectPath }: ProjectDescriptionModalProps) {
	const [text, setText] = useState('');
	const [loadKey, setLoadKey] = useState(0);
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	// Что лежало в файле на момент открытия — с этим сверяемся перед записью.
	const [loaded, setLoaded] = useState('');
	// Облачный файл не скачался: редактировать и сохранять нельзя — затрём чужой текст.
	const [loadFailed, setLoadFailed] = useState(false);

	useEffect(() => {
		if (!open || !projectPath) return;
		let alive = true;
		setLoading(true);
		setLoadFailed(false);
		readDescription(projectPath)
			.then(({ text: content, failed }) => {
				if (!alive) return;
				setLoadFailed(failed);
				setLoaded(content);
				setText(content);
				setLoadKey((k) => k + 1);
			})
			.finally(() => {
				if (alive) setLoading(false);
			});
		return () => {
			alive = false;
		};
	}, [open, projectPath]);

	const dirty = text !== loaded;

	const handleSave = useCallback(async () => {
		if (!projectPath || loadFailed) return;
		setSaving(true);
		try {
			// Писателей у файла трое: это окно, второе окно и сайт (через
			// pull_sidecar). Молча затирать чужую правку нельзя — сверяемся.
			const { text: current, failed } = await readDescription(projectPath);
			if (failed) {
				window.alert('Не удалось получить облачную версию описания — сохранение отменено, иначе затрём чужой текст.');
				return;
			}
			if (current !== loaded) {
				const ok = window.confirm(
					'Описание изменилось с момента открытия — возможно, его правили на сайте или в другом окне.\n\n' +
						'Перезаписать своей версией?',
				);
				if (!ok) return;
			}

			const optionsDir = joinPath(projectPath, 'options');
			// Через шов: у облачного проекта папки `options` на диске может не быть,
			// а созданная мимо каталога — для облака не существует.
			await ensureDir(optionsDir);
			const filePath = joinPath(optionsDir, DESCRIPTION_FILE);
			unwrap(await commands.writeFileAtomic(filePath, text));
			// Вотчер подхватил бы и сам, но он ждёт затишья: говорим прямо.
			await markUploads([filePath]);
			setLoaded(text);
		} catch (err) {
			window.alert(`Не удалось сохранить описание:\n${String(err)}`);
		} finally {
			setSaving(false);
		}
	}, [loadFailed, loaded, projectPath, text]);

	const handleClose = useCallback(() => {
		if (dirty && !window.confirm('Описание не сохранено. Закрыть без сохранения?')) return;
		onClose();
	}, [dirty, onClose]);

	const bytes = new TextEncoder().encode(text).length;

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				// Щелчок мимо окна и Esc — как прежний onClose модалки: с вопросом, если не сохранено.
				if (!next) handleClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex h-[88%] w-[88%] max-w-none flex-col gap-0 overflow-hidden rounded border-2 border-border bg-popover p-0 sm:rounded'
			>
				{/* Заголовок */}
				<div className='flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5'>
					<div className='flex items-center gap-2'>
						<FileText size={18} />
						<DialogTitle className='text-base font-semibold leading-normal tracking-normal'>Описание — {projectName}</DialogTitle>
						<Tooltip>
							<TooltipTrigger asChild>
								<span className='ml-2 text-[0.6875rem] text-ws-4'>options/{DESCRIPTION_FILE}</span>
							</TooltipTrigger>
							<TooltipContent className='max-w-xs text-xs'>
								Файл options/description.md. Уезжает на сайт сам, отдельной кнопки «опубликовать» нет.
							</TooltipContent>
						</Tooltip>
					</div>

					<div className='flex items-center gap-2'>
						{loadFailed && (
							<span className='text-[0.6875rem] text-destructive'>
								описание есть в облаке, но не скачалось — сохранение выключено, чтобы не затереть его
							</span>
						)}
						{bytes > DESCRIPTION_SIZE_WARN && (
							<span className='text-[0.6875rem] text-warning'>
								файл больше 2 МБ — уменьшите картинки, он целиком уезжает на каждое сохранение
							</span>
						)}
						{loading && <Loader2 className='h-3.5 w-3.5 animate-spin text-primary' />}
						<Button size='sm' className='h-8' disabled={!dirty || saving || loading || loadFailed} onClick={handleSave}>
							{saving ? 'Сохраняю…' : 'Сохранить'}
						</Button>
						<button type='button' onClick={handleClose} className='flex items-center p-1 text-ws-3 hover:opacity-70'>
							<X size={18} />
						</button>
					</div>
				</div>

				{/* Редактор */}
				<div className='min-h-0 flex-1 p-3'>
					<MarkdownEditor value={text} onChange={setText} loadKey={loadKey} minHeight='100%' />
				</div>
			</DialogContent>
		</Dialog>
	);
}

export default ProjectDescriptionModal;
