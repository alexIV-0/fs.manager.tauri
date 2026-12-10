// machineContext.ts — `ctx` плагина v2 на машине (openspec/changes/add-portable-plugins,
// спека plugin-hosts; ctx-добавления — move-plugins-to-v2, design, решения 2 и 3).
//
// `MachineContext` = `SiteContext` (то, что плагину даёт и сервер сайта) поверх тех же
// сервисов программы, что у плагинов v1, плюс `machine` — весь прежний ctx. Своих
// возможностей здесь нет: только переходник с формы договора на `host.ts` и движок масок.
//
//   ffmpeg.run / probe — host-ffmpeg прогона: полоса прогона уже привязана в
//                        processItem (`ffmpegOnLane`), поэтому «Стоп» снимает и этот ffmpeg
//   tmp                — папка шага во временной папке системы; создаёт её runPluginV2
//   log / signal       — те же, что у v1
//   progress           — строка статуса `<infoText>: [<id>] <текст>`, как пишут плагины v1
//   fileKinds          — словарь видов файлов из настроек (`description.typeOfFile`)
//   files              — `fs` программы, без ограничений (плагин — полное доверие)
//   output             — путь результата по полю `saveTo` через движок масок (`outputPath`):
//                        то, что каждый плагин v1 делал сам (`copyFile`, `join`), теперь здесь
import { serviceSlugOf, type LogLevel, type MediaInfo, type NodeDescription, type RunInputs, type RunParams, type ServiceBillingEntry } from '@kit/plugin/contract';
import type { MachineContext } from '@kit/plugin/define';
import { DEFAULT_FILE_KINDS } from '@kit/utils/fileName';
import { createPathForFileByPattern } from '@kit/utils/createPathForFileByPattern';
import { formatNameByPattern } from '@kit/utils/formatNameByPattern';
import { safePathText } from '@kit/utils/safeFileName';
import { dirname, extname, isAbsolute, join, normalize, relative } from './path';
import type { PluginContext, VideoFileInfo } from './host';

/** Сведения о медиафайле в форме договора — из `ffmpeg.getInfo` программы. */
export function mediaInfoFromHost(info: VideoFileInfo): MediaInfo {
	return {
		hasVideo: info.hasVideo,
		hasAudio: info.hasAudio,
		// Стороны кадра с учётом поворота — их видят фильтры следующих нод (см. VideoFileInfo).
		width: info.displayWidth || info.width,
		height: info.displayHeight || info.height,
		durationSec: info.durationInSeconds,
		fps: info.fps,
		...(info.codec_name ? { codec: info.codec_name } : {}),
		...(info.pix_fmt ? { pixFmt: info.pix_fmt } : {}),
	};
}

/**
 * Имя файла внутри временной папки: только последняя часть, без выхода наружу. Плагин
 * просит `tmp.file('out.mp4')`; путь вида `../x` или `a/b` превращается в имя в той же папке.
 */
function safeName(name: string): string {
	const last = name.split(/[\\/]/).filter(Boolean).pop() ?? '';
	return last === '.' || last === '..' || last === '' ? '_' : last;
}

/** Что `ctx` знает о шаге: из описания ноды, элемента и параметров запуска. */
export interface MachineUsageJob extends ServiceBillingEntry {
	service: string;
	account: string;
}

export interface MachineStep {
	/** Описание ноды: `id` — в строку статуса, поля `saveTo` — для `output`. */
	node: NodeDescription;
	/** `description` элемента (маски путей, `typeOfFile`, `infoText`); вне обработки — `{}`. */
	description: Record<string, any>;
	/** Параметры запуска — видимые поля (части пути у полей `saveTo`). */
	params: RunParams;
	/** Входы шага: bodyFile разрешён только отсюда или из tmp. */
	inputs: RunInputs;
	/** Номера работ внешнего сервиса, которые runPluginContract отправит после шага. */
	billingJobs: MachineUsageJob[];
	/** Пути, пришедшие связью в поля `saveTo`: id поля → пути (runPluginV2, `callArgsV2`). */
	saveToLinks: Record<string, string[]>;
	/** Финальная ли нода в очереди (`execObj.isTerminal` v1). */
	isTerminal: boolean;
	/**
	 * Папка результата шага «Плейграунда» (openspec/changes/add-playground-machine-steps,
	 * design Д5): `output` кладёт файл сюда под именем `<prefix>_<имя from>[_<suffix>].<ext>`,
	 * а не по маскам `saveTo` — путь результата задаёт сайт (папка запуска).
	 */
	outputDir?: { dir: string; prefix: string };
}

/** `./x`, `../x` — путь от папки проекта (как `targetPath` у v1). */
const RELATIVE = /^\.\.?[\\/]/;

/** Работающая папка шага по умолчанию — как у плагинов v1, когда пути не задано. */
const WORK_FOLDER = ['$localFolder', '$mainFolderName', '$projectName', '$findTime'];

/**
 * Путь результата по частям поля `saveTo` (решение 2 design). Повторяет `copyFile` v1 —
 * самый полный из вариантов v1 (остальные — его частный случай):
 *   1. нет частей — запасное имя `$clearName (<suffix> $random(3))` / `$clearName ($random(3))`;
 *   2. последняя часть — папка (абсолютный путь или `./` `../`) — к ней дописывается запасное имя;
 *   3. первая часть абсолютная — путь как есть; `./` `../` — от папки проекта (`$projectPathGD`);
 *      иначе перед частями — путь со связи (`unshift`, как `import.targetPath` у v1),
 *      а без связи — рабочая папка (`$localFolder/$mainFolderName/$projectName/$findTime`);
 *   4. маски — `createPathForFileByPattern` от файла `from`;
 *   5. расширение `from`, которое дописал движок, заменяется на `ext`.
 * Чистая функция: папку создаёт `ctx.output`.
 */
export function outputPath(opts: {
	parts: readonly string[];
	links?: readonly string[];
	description: Record<string, any>;
	ext: string;
	from?: string;
	suffix?: string;
	/** Локальные алиасы этого результата, поверх description.pathAliases (description не мутируется). */
	vars?: Record<string, string>;
	/** Список однотипных результатов для `$index` (например, имена файлов ответа сервера). */
	fromList?: string[];
	/** `source` — префикс связи/папки from до нормализации, как у splitFile 0.1. */
	prefix?: 'source';
}): string {
	const { description: baseDescription, suffix } = opts;
	const withList = opts.fromList ? { ...baseDescription, finalFile: opts.fromList } : baseDescription;
	const description = opts.vars && Object.keys(opts.vars).length > 0
		? { ...withList, pathAliases: { ...(withList.pathAliases ?? {}), ...opts.vars } }
		: withList;
	const from = opts.from ?? '';
	const fallback = suffix ? `$clearName (${suffix} $random(3))` : '$clearName ($random(3))';
	// Набранное руками — без запрещённых знаков (`19:30` → `19.30`, kit/utils/safeFileName.ts):
	// старые графы и значения, введённые до замены при вводе. Абсолютный путь — как есть: это
	// папка, выбранная в окне («Custom Folder…»), она уже существует под своим именем.
	const segs = opts.parts.filter((s) => typeof s === 'string' && s !== '').map((s) => (isAbsolute(s) ? s : safePathText(s, { final: true })));
	if (segs.length === 0) segs.push(fallback);

	const links = (opts.links ?? []).filter((s) => typeof s === 'string' && s !== '');
	let full: string[];
	if (opts.prefix === 'source') {
		// Точный порядок splitFile 0.1: префикс ставится до нормализации, даже если
		// следующая часть абсолютная или ./ ../; fallback к последней папке не дописывается.
		if (!links.length && !from) throw new Error("ctx.output: prefix 'source' требует from при отсутствии связи");
		full = links.length ? [...links, ...segs] : [dirname(from), ...segs];
	} else {
		const resolved = (s: string) => formatNameByPattern({ string: s, description });
		const last = resolved(segs[segs.length - 1]);
		if (isAbsolute(last) || RELATIVE.test(last)) segs.push(fallback);

		const first = resolved(segs[0]);
		if (isAbsolute(first)) full = segs;
		else if (RELATIVE.test(first)) full = ['$projectPathGD', ...segs];
		else if (links.length) full = [...links, ...segs];
		else full = [...WORK_FOLDER, ...segs];
	}

	const withExt = createPathForFileByPattern(full, description as any, from);
	// Движок дописал расширение `from` — оно и снимается (а не «всё после точки»: точка
	// бывает в самом имени).
	const fromExt = extname(from);
	const stem = fromExt && withExt.endsWith(fromExt) ? withExt.slice(0, -fromExt.length) : withExt;
	const ext = opts.ext && !opts.ext.startsWith('.') ? `.${opts.ext}` : opts.ext;
	return stem + ext;
}

/** Словарь видов файлов в форме договора: расширения без точки, в нижнем регистре. */
export function fileKindsOf(typeOfFile: unknown): Record<string, string[]> {
	const source = typeOfFile && typeof typeOfFile === 'object' && !Array.isArray(typeOfFile) ? (typeOfFile as Record<string, unknown>) : DEFAULT_FILE_KINDS;
	const out: Record<string, string[]> = {};
	for (const [kind, exts] of Object.entries(source)) {
		if (!Array.isArray(exts)) continue;
		const list = new Set<string>();
		for (const e of exts) {
			const ext = String(e).trim().toLowerCase().replace(/^\.+/, '');
			if (ext) list.add(ext);
		}
		out[kind] = [...list];
	}
	return out;
}

/** Части пути поля `saveTo` из параметров: список строк (одна строка — одна часть). */
function partsOf(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Имя без расширения и без опасных для пути знаков. */
function stemOf(path: string | undefined): string {
	const last = (path ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
	const ext = extname(last);
	return (ext ? last.slice(0, -ext.length) : last).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 80);
}

export function createMachineContext(pluginCtx: PluginContext, tmpDir: string, step: MachineStep): MachineContext {
	const { node, description, params, saveToLinks, isTerminal, outputDir } = step;
	let outputCount = 0;
	const { fs } = pluginCtx;
	const taskId = typeof description.dbItemId === 'string' && description.dbItemId.trim() ? description.dbItemId : null;
	// Метка учётки однозначно связывается с сервисом через описание ноды, а не через
	// строку, которую плагин мог бы подменить. Значение должно совпасть с полем запуска.
	const accountServices = new Map<string, string>();
	for (const field of node.fields) {
		const slug = serviceSlugOf(field.optionsFrom);
		const value = params[field.id];
		if (!slug || typeof value !== 'string' || !value) continue;
		if (accountServices.has(value) && accountServices.get(value) !== slug) throw new Error(`Метка учётки «${value}» используется разными сервисами ноды`);
		accountServices.set(value, slug);
	}
	const serviceOf = (account: string): string => {
		const slug = accountServices.get(account);
		if (!slug) throw new Error('Учётка не выбрана или недоступна');
		return slug;
	};
	const inputPaths = Object.values(step.inputs).flat().filter((v): v is string => typeof v === 'string' && isAbsolute(v));
	const inside = (file: string, root: string): boolean => {
		const rel = relative(normalize(root), normalize(file));
		return rel === '' || (rel !== '..' && !rel.startsWith(`..${root.includes('\\') ? '\\' : '/'}`) && !isAbsolute(rel));
	};
	const assertBodyFile = (file: string) => {
		if (!isAbsolute(file) || (!inside(file, tmpDir) && !inputPaths.some((input) => normalize(input) === normalize(file)))) {
			throw new Error('services.request: bodyFile вне входов и временной папки');
		}
	};
	/** Строка статуса как у плагинов v1: `<infoText>: [<id>] <текст>`. */
	const statusText = (text: string) => `${description.infoText ?? ''}: [${node.id}] ${text}`;
	return {
		host: 'machine',
		tmp: {
			dir: tmpDir,
			file: (name: string) => join(tmpDir, safeName(name)),
		},
		ffmpeg: {
			// Ненулевой код → ошибка с хвостом stderr, снятый «Стопом» → HostAbortError: так же, как у v1.
			// С `durationSec` хозяин считает проценты в строке статуса (как у v1 с `duration`).
			run: async (args: string[], opts?: { durationSec?: number; text?: string }) => {
				const duration = opts?.durationSec;
				await pluginCtx.ffmpeg.run({
					command: args,
					nodeId: pluginCtx.stepId,
					...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? { duration } : {}),
					...(opts?.text ? { text: statusText(opts.text) } : {}),
				});
			},
			probe: async (filePath: string) => mediaInfoFromHost(await pluginCtx.ffmpeg.getInfo(filePath)),
		},
		log: (level: LogLevel, text: string) => pluginCtx.log(level, text),
		signal: pluginCtx.signal,
		progress: (text: string) => {
			pluginCtx.sendToMW('statusbar', { text: statusText(text) });
		},
		fileKinds: fileKindsOf(description.typeOfFile),
		files: {
			// `read` скачивает облачный файл, `write` создаёт папки (write_file в Rust).
			readText: (filePath: string) => fs.read(filePath),
			writeText: async (filePath: string, text: string) => {
				await fs.write(filePath, text);
			},
			kind: async (filePath: string) => {
				if (!(await fs.exists(filePath))) return null;
				return (await fs.stat(filePath)).isDir ? 'dir' : 'file';
			},
			// Подписей у файлов машины нет (plugin-list-by-reference).
			label: () => null,
		},
		output: async ({ ext, from, suffix, field, vars, fromList, prefix }) => {
			if (outputDir) {
				// Шаг «Плейграунда»: папка — от сайта, имя уникально в пределах шага.
				outputCount++;
				const dot = ext && !ext.startsWith('.') ? `.${ext}` : ext;
				const parts = [outputDir.prefix, stemOf(from) || 'out', suffix ?? '', outputCount > 1 ? String(outputCount) : ''].filter(Boolean);
				const target = join(outputDir.dir, `${parts.join('_')}${dot}`);
				await fs.mkdir(outputDir.dir);
				return target;
			}
			const saveTo = field ? node.fields.find((f) => f.id === field) : node.fields.find((f) => f.kind === 'saveTo');
			if (field && saveTo?.kind !== 'saveTo') {
				throw new Error(`ctx.output: у ноды ${node.id}@${node.line} нет поля «${field}» вида saveTo`);
			}
			const target = outputPath({
				// Поле скрыто условием — его в параметрах нет: путь по умолчанию.
				parts: saveTo ? partsOf(params[saveTo.id]) : [],
				links: saveTo ? (saveToLinks[saveTo.id] ?? []) : [],
				description,
				ext,
				from,
				suffix,
				vars,
				fromList,
				prefix,
			});
			await fs.mkdir(dirname(target));
			return target;
		},
		services: {
			request: async (account, req) => {
				const slug = serviceOf(account);
				if (req.bodyFile) assertBodyFile(req.bodyFile.path);
				return (await pluginCtx.invoke('vault_service_request', {
					...req,
					taskId,
					slug,
					label: account,
					// Список строит хозяин; одноимённое поле плагина в req перезаписано.
					allowedPaths: [tmpDir, ...inputPaths],
				})) as Awaited<ReturnType<MachineContext['services']['request']>>;
			},
			download: async (url, name) => {
				let parsed: URL;
				try { parsed = new URL(url); } catch { throw new Error('services.download: странный адрес'); }
				if (parsed.protocol !== 'https:') throw new Error('services.download: только https');
				const target = join(tmpDir, safeName(name || parsed.pathname.split('/').pop() || 'download'));
				// externalOnly в http_download: DNS/IP и каждый redirect проверяет Rust.
				await pluginCtx.http.download(url, target, { externalOnly: true, nodeId: pluginCtx.stepId, statusText: statusText('скачивание результата') });
				return target;
			},
			billing: (account, entries) => {
				const service = serviceOf(account);
				for (const entry of entries) {
					if (typeof entry.job !== 'string' || !entry.job.trim()) continue;
					if (step.billingJobs.some((j) => j.service === service && j.account === account && j.job === entry.job)) continue;
					step.billingJobs.push({ ...entry, job: entry.job.trim(), service, account });
				}
			},
			callbackUrl: null,
		},
		machine: pluginCtx,
		description,
		isTerminal,
	};
}
