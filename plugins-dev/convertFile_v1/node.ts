// convertFile_v1 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у линии 0.1: по ним идут связи графа.
//
// У 0.1 свойство «ffmpegCommand» (textedit) было и полем команды, и входом. В v2 это два
// места, как у txt2string 0.2: вход «ffmpegCommand» — тот же id (связи старых графов на
// месте), а свой текст команды — поле «ffmpegCommandText» (его значение переводит upgrade).
// Полем со связью не стало: поле со связью берёт одно значение и принимает только строку,
// а 0.1 по связи принимал и путь к текстовому файлу с командой (читал его).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const EXTS = ['mp4', 'mov', 'mp3', 'wav', 'png', 'jpeg'];

export default defineNode({
	// Перекодирует файлы ffmpeg'ом — только машина.
	hosts: ['machine'],
	title: { ru: 'Конвертировать файл (v1)', en: 'Convert File (v1)' },
	description: {
		ru: 'Конвертируем файл в другой формат или с другими параметрами. Все параметры выставляются вручную, аргументами ffmpeg.',
		en: 'Converts a file with hand-written ffmpeg arguments.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'inputFile', type: ['video', 'audio', 'image'], label: { ru: 'Файлы', en: 'Input File' }, required: true, list: true },
		{
			id: 'ffmpegCommand',
			// Строка команды или текстовый файл с ней (0.1 читал пришедший файл).
			type: ['text', 'file'],
			label: { ru: 'Команда со связи', en: 'ffmpeg command' },
		},
	],
	outputs: [
		{
			id: 'converted',
			// Как у 0.1: тип выхода определяет выбранное расширение, а не входной файл.
			type: ['video', 'audio', 'image'],
			label: { ru: 'Конвертированный файл', en: 'Converted File' },
			typeFrom: { field: 'fileExt', by: 'extension' },
		},
	],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до финального файла. Если не указан — сохранен в рабочую папку со случайным именем ("$clearName ($random(3))").',
				en: 'Where to save the result. Empty — work folder, random name.',
			},
			default: [],
			input: true,
		},
		{
			id: 'fileExt',
			kind: 'select',
			label: { ru: 'Расширение результата', en: 'File Extension' },
			hint: {
				ru: 'Какое расширение будет у финального файла? Указывается формат без точки, т.е. просто mp4 или wav. Можно вписать своё.',
				en: 'Extension of the result without a dot; free input allowed.',
			},
			default: 'mp4',
			options: EXTS.map((value) => ({ value })),
			free: true,
		},
		{
			id: 'ffmpegCommandText',
			kind: 'textarea',
			label: { ru: 'Команда ffmpeg', en: 'ffmpeg command (text)' },
			hint: {
				ru: 'Команда для конвертации файла. Нужна только середина, без указания самого ffmpeg и финального файла. Связь во вход «ffmpeg command» важнее этого текста.',
				en: 'Arguments between the input and the output file. A linked command wins.',
			},
			default: '',
		},
	],
});

/** Части пути «Куда сохранить»: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1: свой текст команды лежал в свойстве «ffmpegCommand»
 * (оно же вход) — теперь в поле «ffmpegCommandText». «File Extension» у 0.1 бывало
 * массивом (флоу эпохи Electron) — берём первый элемент, как делал сам 0.1.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { ffmpegCommand, ...rest } = params;
	const ext = Array.isArray(params.fileExt) ? params.fileExt[0] : params.fileExt;
	return {
		...rest,
		targetPath: parts(params.targetPath),
		fileExt: typeof ext === 'string' && ext !== '' ? ext : 'mp4',
		ffmpegCommandText:
			typeof rest.ffmpegCommandText === 'string' ? rest.ffmpegCommandText : typeof ffmpegCommand === 'string' ? ffmpegCommand : '',
	};
}
