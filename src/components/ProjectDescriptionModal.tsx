/**
 * Описание проекта — `{project}/options/description.md`.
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
import { Box, Button, CircularProgress, Modal, Tooltip, Typography } from '@mui/material';
import { FileText, X } from 'lucide-react';
import { greyColor } from '@/Store/Color/grayColor';
import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';
import { ensureDir, ensureLocalStrict, markUploads } from '@/Utils/storageSeam';
import MarkdownEditor from './markdown/MarkdownEditor';
import { DESCRIPTION_FILE, DESCRIPTION_SIZE_WARN } from './markdown/markdownFormat';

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
		<Modal open={open} onClose={handleClose}>
			<Box
				sx={{
					position: 'absolute',
					top: '50%',
					left: '50%',
					transform: 'translate(-50%, -50%)',
					width: '88%',
					height: '88%',
					display: 'flex',
					flexDirection: 'column',
					bgcolor: greyColor(18),
					border: `2px solid ${greyColor(40)}`,
					borderRadius: '4px',
					boxShadow: 24,
					overflow: 'hidden',
				}}
			>
				{/* Заголовок */}
				<Box
					sx={{
						display: 'flex',
						justifyContent: 'space-between',
						alignItems: 'center',
						px: 2,
						py: 1.25,
						borderBottom: `1px solid ${greyColor(50)}`,
						flexShrink: 0,
					}}
				>
					<Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
						<FileText size={18} />
						<Typography sx={{ fontSize: 16, fontWeight: 600 }}>Описание — {projectName}</Typography>
						<Tooltip title='Файл options/description.md. Уезжает на сайт сам, отдельной кнопки «опубликовать» нет.' arrow>
							<Typography sx={{ fontSize: 11, color: greyColor(55), ml: 1 }}>options/{DESCRIPTION_FILE}</Typography>
						</Tooltip>
					</Box>

					<Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
						{loadFailed && (
							<Typography sx={{ fontSize: 11, color: '#f38ba8' }}>
								описание есть в облаке, но не скачалось — сохранение выключено, чтобы не затереть его
							</Typography>
						)}
						{bytes > DESCRIPTION_SIZE_WARN && (
							<Typography sx={{ fontSize: 11, color: '#fab387' }}>
								файл больше 2 МБ — уменьшите картинки, он целиком уезжает на каждое сохранение
							</Typography>
						)}
						{loading && <CircularProgress size={14} />}
						<Button size='small' variant='contained' disabled={!dirty || saving || loading || loadFailed} onClick={handleSave}>
							{saving ? 'Сохраняю…' : 'Сохранить'}
						</Button>
						<Box
							component='button'
							onClick={handleClose}
							sx={{
								background: 'none',
								border: 'none',
								cursor: 'pointer',
								padding: '4px',
								display: 'flex',
								alignItems: 'center',
								color: greyColor(70),
								'&:hover': { opacity: 0.7 },
							}}
						>
							<X size={18} />
						</Box>
					</Box>
				</Box>

				{/* Редактор */}
				<Box sx={{ flex: 1, minHeight: 0, p: 1.5 }}>
					<MarkdownEditor value={text} onChange={setText} loadKey={loadKey} minHeight='100%' />
				</Box>
			</Box>
		</Modal>
	);
}

export default ProjectDescriptionModal;
