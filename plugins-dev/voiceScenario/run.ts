// voiceScenario 0.1 — исполнение v2, только машина.
// Движок llama.cpp (llama-tts) и пара Qwen3-TTS ищутся там, куда их ставит программа:
// `deps_tts_engine_status` и папка `folderPath.tts[0]` (иначе `deps_tts_models_dir`).
// Имена моделей в папке любые: список установленных пар отдаёт `deps_tts_installed_models`
// (тот же, что строит выпадающий список поля модели в программе).
//
// Сценарий — scripts/NN.json как есть: `scenes[].vo_clean`. Пустые реплики пропускаются.
// На каждую непустую реплику — один запуск llama-tts, временный WAV в ctx.tmp и копия в
// путь ctx.output (уникальный суффикс scene-NN). Отмена — ctx.signal между сценами.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { dirName, joinPath } from '../../kit/utils/filePath';
import { TTS_LANGUAGES } from './models';

const SETTINGS_HINT = 'Настройки → Пути → Озвучка (TTS)';

type VoiceScene = {
	index: number;
	text: string;
};

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function firstInput(value: unknown): string {
	if (!Array.isArray(value)) return '';
	const first = value.find((item) => typeof item === 'string' && item.trim() !== '');
	return typeof first === 'string' ? first.trim() : '';
}

function nonEmptyString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

/** Хвост stderr для ошибки: последние строки, чтобы не тащить весь лог модели. */
function stderrTail(text: string, maxLines = 3, maxLength = 500): string {
	const lines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const tail = lines.slice(-maxLines).join(' | ');
	return tail.length > maxLength ? tail.slice(-maxLength) : tail;
}

/** Сцены с непустым vo_clean; номер сцены — исходный (1-based), чтобы имена не съезжали. */
function parseScenes(raw: string, scriptPath: string): VoiceScene[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(`Сценарий «${baseName(scriptPath)}» — не JSON: ${errorText(error)}`);
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`Сценарий «${baseName(scriptPath)}»: ожидается объект с массивом scenes[] (формат scripts/NN.json)`);
	}
	const scenes = (parsed as { scenes?: unknown }).scenes;
	if (!Array.isArray(scenes)) {
		throw new Error(`Сценарий «${baseName(scriptPath)}»: нет массива scenes[] (формат scripts/NN.json)`);
	}

	const out: VoiceScene[] = [];
	for (const [index, rawScene] of scenes.entries()) {
		if (!rawScene || typeof rawScene !== 'object' || Array.isArray(rawScene)) {
			throw new Error(`Сценарий «${baseName(scriptPath)}»: сцена ${index + 1} — не объект`);
		}
		const voClean = (rawScene as { vo_clean?: unknown }).vo_clean;
		if (voClean === undefined || voClean === null) continue;
		if (typeof voClean !== 'string') {
			throw new Error(`Сценарий «${baseName(scriptPath)}»: у сцены ${index + 1} поле vo_clean — не строка`);
		}
		const text = voClean.trim();
		if (!text) continue;
		out.push({ index: index + 1, text });
	}
	if (out.length === 0) {
		throw new Error(`Сценарий «${baseName(scriptPath)}»: нет ни одной непустой реплики vo_clean — озвучивать нечего`);
	}
	return out;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, invoke, exec } = ctx.machine;

	const scriptPath = firstInput(inputs.script);
	if (!scriptPath) throw new Error('Не подан файл сценария (вход «Сценарий (JSON)»).');
	const speakerPath = firstInput(inputs.speaker);
	if (!speakerPath) throw new Error('Не подан голосовой образец (вход «Голосовой образец»).');

	const engine = await invoke('deps_tts_engine_status');
	if (!engine?.installed || !engine?.path) {
		throw new Error(
			`Движок llama.cpp (llama-tts) не установлен — откройте «${SETTINGS_HINT}» и скачайте движок.`,
		);
	}
	const engineBin = String(engine.path);
	const engineDir = dirName(engineBin);

	const folderTts = ctx.description?.folderPath?.tts;
	const configuredDir = Array.isArray(folderTts) && typeof folderTts[0] === 'string' ? folderTts[0].trim() : '';
	const modelsDir = configuredDir || String((await invoke('deps_tts_models_dir')) ?? '').trim();
	if (!modelsDir) {
		throw new Error(`Не задана папка моделей TTS — откройте «${SETTINGS_HINT}» и выберите папку.`);
	}

	const modelName = typeof params.model === 'string' ? params.model.trim() : '';
	const installedRaw = await invoke('deps_tts_installed_models', { dir: modelsDir });
	const installed: Array<{ filename?: unknown; mmprojFilename?: unknown }> = Array.isArray(installedRaw) ? installedRaw : [];
	const knownFiles = installed
		.map((p) => (typeof p?.filename === 'string' ? p.filename : ''))
		.filter(Boolean);
	const pair = installed.find((p) => p?.filename === modelName);
	if (!pair) {
		throw new Error(
			`Модель TTS «${modelName || 'пусто'}» не установлена: в папке «${modelsDir}» нет файла «${modelName || '…'}». Установите пару (модель + mmproj) в «${SETTINGS_HINT}».${knownFiles.length ? ` Установлены: ${knownFiles.join(', ')}.` : ''}`,
		);
	}
	const mmprojName = typeof pair.mmprojFilename === 'string' ? pair.mmprojFilename : '';
	if (!mmprojName) {
		throw new Error(
			`Модель TTS «${modelName}» установлена неполностью: в папке «${modelsDir}» нет парного mmproj (mmproj-*.gguf). Установите пару в «${SETTINGS_HINT}».`,
		);
	}
	const modelPath = joinPath(modelsDir, modelName);
	const mmprojPath = joinPath(modelsDir, mmprojName);
	if (!(await fs.existsFile(modelPath))) {
		throw new Error(
			`Модель TTS «${modelName}» не установлена: в папке «${modelsDir}» нет файла «${modelName}». Установите пару в «${SETTINGS_HINT}».`,
		);
	}
	if (!(await fs.existsFile(mmprojPath))) {
		throw new Error(
			`Модель TTS «${modelName}» установлена неполностью: в папке «${modelsDir}» нет файла «${mmprojName}». Установите пару в «${SETTINGS_HINT}».`,
		);
	}

	const language = typeof params.language === 'string' && (TTS_LANGUAGES as readonly string[]).includes(params.language)
		? params.language
		: 'ru';
	const speakerText = nonEmptyString(params.speakerText);

	let scriptRaw: string;
	try {
		scriptRaw = await ctx.files.readText(scriptPath);
	} catch (error) {
		throw new Error(`Не удалось прочитать сценарий «${baseName(scriptPath)}»: ${errorText(error)}`);
	}
	const scenes = parseScenes(scriptRaw, scriptPath);

	const results: string[] = [];
	for (const [position, scene] of scenes.entries()) {
		ctx.signal.throwIfAborted();
		ctx.progress(`сцена ${position + 1}/${scenes.length}`);
		const tmpWav = ctx.tmp.file(`voice_scene_${String(scene.index).padStart(2, '0')}.wav`);
		const args = [
			'-m', modelPath,
			'-mm', mmprojPath,
			'--tts-lang', language,
			'--tts-speaker-file', speakerPath,
			...(speakerText ? ['--tts-speaker-text', speakerText] : []),
			'-p', scene.text,
			'-o', tmpWav,
		];

		let result: Awaited<ReturnType<typeof exec>>;
		try {
			result = await exec(engineBin, args, {
				cwd: engineDir,
				env: { DYLD_LIBRARY_PATH: engineDir, LD_LIBRARY_PATH: engineDir },
			});
		} catch (error) {
			throw new Error(`llama-tts, сцена ${scene.index}: ${errorText(error)}`);
		}
		ctx.signal.throwIfAborted();
		if (result.killed) {
			throw new Error(`llama-tts, сцена ${scene.index}: процесс остановлен`);
		}
		if (result.exit_code !== 0) {
			const tail = stderrTail(result.stderr || result.stdout || '');
			throw new Error(
				`llama-tts не озвучил сцену ${scene.index} (код ${result.exit_code})${tail ? `: ${tail}` : ''}`,
			);
		}

		const suffix = `scene-${String(scene.index).padStart(2, '0')}`;
		const target = await ctx.output({
			ext: '.wav',
			from: scriptPath,
			suffix,
			fromList: [scriptPath, `${scriptPath}#${scene.index}`],
		});
		if (!(await fs.existsFile(tmpWav))) {
			throw new Error(`llama-tts, сцена ${scene.index}: не создан файл «${baseName(tmpWav)}»`);
		}
		await fs.copy(tmpWav, target);
		results.push(target);
	}

	ctx.log('info', `Озвучено сцен: ${results.length}`);
	return { audio: results };
});
