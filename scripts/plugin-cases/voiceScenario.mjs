// voiceScenario 0.1 — случай плагина «Озвучка сценария» (add-local-tts, задача 4.4).
//
// Исполнение v2 только на машине: invoke статуса движка/папки моделей, проверка пары
// Qwen3-TTS в папке «Озвучка (TTS)», разбор scripts/NN.json (scenes[].vo_clean) и запуск
// llama-tts на каждую непустую реплику. Реальные процессы и модели не нужны: exec, invoke
// и fs подменены. Сверяются схемы ноды/манифеста, аргументы и рабочая папка llama-tts,
// пропуск пустых реплик, выбор пары по модели, отмена и тексты ошибок.

import fs from 'fs/promises';
import path from 'path';

const ID = 'voiceScenario';
const where = `${ID} 0.1`;

const ENGINE_DIR = '/app/bin/llama-b13171';
const ENGINE_BIN = `${ENGINE_DIR}/llama-tts`;
const MODELS_DIR = '/models/tts';
const SCRIPT = '/gd/Main/Proj/scripts/001.json';
const SPEAKER = '/gd/Main/Proj/IN/speaker.wav';

const Q8 = 'Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf';
const Q4 = 'Qwen3-TTS-12Hz-1.7B-Base-Q4_K_M.gguf';
const BF16 = 'Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf';
const MM_Q8 = 'mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf';
const MM_BF16 = 'mmproj-Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf';

const SCRIPT_OK = JSON.stringify({
	id: '001',
	title: 'Тестовый сценарий',
	scenes: [
		{ type: 'fact', vo_clean: 'Первая реплика.', visual: 'кадр 1' },
		{ type: 'fact', vo_clean: '   ', visual: 'Пустая реплика' },
		{ type: 'fact', visual: 'Без поля vo_clean' },
		{ type: 'question', vo_clean: ' Четвёртая реплика. ', visual: 'кадр 4' },
	],
});

const isRandomWav = (p, scene) =>
	typeof p === 'string' && new RegExp(`^(.+/)?clip \\(scene-${scene} [A-Za-z0-9_-]{3}\\)\\.wav$`).test(p);

/** Шаг плагина на подменённой машине; возвращает результат machineRun и запись вызовов. */
async function makeStep(t, opts = {}) {
	const script = opts.script ?? SCRIPT_OK;
	const initial = new Map([
		[SCRIPT, script],
		[SPEAKER, 'RIFF....WAVE'],
	]);
	const extra = new Map();
	const rec = { exec: [], invoke: [], copies: [] };
	const folderTts = opts.folderTts === undefined ? MODELS_DIR : opts.folderTts;
	const importedModelsDir = opts.importedModelsDir ?? '/imported/models';
	const modelsDir = folderTts || importedModelsDir;
	const installed = new Set(
		opts.installedModels ?? [Q8, MM_Q8],
	);
	const engine = opts.engine ?? { installed: true, version: '1.1.1-dev', path: ENGINE_BIN };
	const installedInDir = (dir, name) => installed.has(name) && (opts.installedAnywhere || dir === modelsDir);
	const controller = opts.controller ?? null;

	const fsOverride = {
		existsFile: async (p) => {
			if (initial.has(p) || extra.has(p)) return true;
			const sep = p.lastIndexOf('/');
			if (sep <= 0) return false;
			const dir = p.slice(0, sep);
			const name = p.slice(sep + 1);
			return name.endsWith('.gguf') && installedInDir(dir, name);
		},
		read: async (p) => {
			if (initial.has(p)) return initial.get(p);
			if (extra.has(p)) return extra.get(p);
			throw new Error(`нет файла ${p}`);
		},
		copy: async (from, to) => {
			rec.copies.push([from, to]);
			if (!initial.has(from) && !extra.has(from)) throw new Error(`нет файла ${from}`);
			extra.set(to, extra.get(from) ?? initial.get(from) ?? '');
		},
	};

	const machine = {
		invoke: async (command, args) => {
			rec.invoke.push(command);
			if (command === 'deps_tts_engine_status') return engine;
			if (command === 'deps_tts_models_dir') return importedModelsDir;
			if (command === 'deps_tts_installed_models') {
				const dir = typeof args?.dir === 'string' ? args.dir : modelsDir;
				const mains = [...installed]
					.filter((name) => !name.toLowerCase().startsWith('mmproj') && name.toLowerCase().endsWith('.gguf') && installedInDir(dir, name))
					.sort();
				const mmprojs = [...installed]
					.filter((name) => name.toLowerCase().startsWith('mmproj') && name.toLowerCase().endsWith('.gguf') && installedInDir(dir, name))
					.sort();
				const match = (main) => {
					if (main === Q4 && mmprojs.includes(MM_Q8)) return MM_Q8;
					const direct = `mmproj-${main}`;
					if (mmprojs.includes(direct)) return direct;
					if (mmprojs.length === 1) return mmprojs[0];
					return null;
				};
				return mains.map((filename) => ({ filename, mmprojFilename: match(filename) }));
			}
			throw new Error(`неожиданная команда ${command}`);
		},
		exec: async (bin, args, execOpts) => {
			rec.exec.push({ bin, args: [...args], opts: execOpts });
			if (opts.signalAfterExec && controller) controller.abort();
			if (opts.execThrows) throw new Error(opts.execThrows);
			if (opts.execResult) return opts.execResult(rec.exec.length, args);
			const outIdx = args.indexOf('-o');
			if (outIdx >= 0 && args[outIdx + 1]) extra.set(args[outIdx + 1], `RIFF....WAVE#${rec.exec.length}`);
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
	};
	if (controller) machine.signal = controller.signal;

	const description = t.harness.machineDescription({
		...(folderTts ? { folderPath: { tts: [folderTts] } } : {}),
		...(opts.description ?? {}),
	});

	const execObj = {
		model: opts.model ?? Q8,
		language: opts.language ?? 'ru',
		speakerText: opts.speakerText ?? '',
		...(opts.targetPath === undefined ? { targetPath: '/out/voice' } : { targetPath: opts.targetPath }),
		...opts.extraFields,
		import: {
			...(opts.import ?? { script: [SCRIPT], speaker: [SPEAKER] }),
		},
	};
	const result = await t.harness.machineRun(t, {
		node: opts.node,
		run: opts.run,
		execObj,
		description,
		files: { [SCRIPT]: script, [SPEAKER]: 'RIFF....WAVE' },
		fs: fsOverride,
		machine,
	});
	return { result, rec, modelsDir };
}

export default async function voiceScenarioCase(t) {
	const { distr, exists, expectEqual, fail, ok, notes, harness } = t;
	const line = '0.1';
	const v2 = (await exists(path.join(distr, `${ID}@${line}`, 'run.js'))) ? await harness.loadV2(t, ID, line) : null;
	if (!v2) {
		fail(where, `нет сборки ${ID}@${line} — npm run plug:build ${ID}`);
		return;
	}
	const { node, run } = v2;
	const check = (label, cond, actual) => {
		if (cond) ok();
		else fail(where, `${label}: получено ${JSON.stringify(actual)}`);
	};

	// Манифест и описание.
	const manifest = JSON.parse(await fs.readFile(path.join(distr, `${ID}@${line}`, 'plugin.json'), 'utf8'));
	expectEqual(`${where}: манифест`, {
		id: manifest.id,
		apiVersion: manifest.apiVersion,
		version: manifest.version,
		needs: manifest.needs,
		colorType: manifest.colorType,
	}, { id: ID, apiVersion: 2, version: line, needs: ['tts'], colorType: 'ai' });

	expectEqual(`${where}: hosts и заголовок`, { hosts: node.hosts, title: node.title }, {
		hosts: ['machine'],
		title: { ru: 'Озвучка сценария', en: 'Scenario Voiceover' },
	});
	expectEqual(`${where}: входы`, node.inputs.map((p) => ({ id: p.id, type: p.type, required: p.required })), [
		{ id: 'script', type: 'json', required: true },
		{ id: 'speaker', type: 'audio', required: true },
	]);
	expectEqual(`${where}: выход`, node.outputs.map((p) => ({ id: p.id, type: p.type, list: p.list })), [
		{ id: 'audio', type: 'audio', list: true },
	]);
	const field = (id) => node.fields.find((f) => f.id === id);
	expectEqual(`${where}: модель — словарь из папки, по умолчанию Q8_0`, {
		kind: field('model').kind,
		optionsFrom: field('model').optionsFrom,
		default: field('model').default,
		options: field('model').options ?? [],
	}, {
		kind: 'select',
		optionsFrom: 'ttsModels',
		default: Q8,
		options: [],
	});
	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: модель — прежний DDM`, [props.get('model')?.controlType, props.get('model')?.controlProps.options], ['ddm', ['#ttsModels']]);
	expectEqual(`${where}: язык`, {
		kind: field('language').kind,
		default: field('language').default,
		values: field('language').options.map((o) => o.value),
	}, { kind: 'select', default: 'ru', values: ['ru', 'en'] });
	expectEqual(`${where}: текст образца и путь`, {
		text: field('speakerText').kind,
		target: { kind: field('targetPath').kind, input: field('targetPath').input, default: field('targetPath').default },
	}, { text: 'textarea', target: { kind: 'saveTo', input: true, default: [] } });

	// Основной сценарий: пустые реплики пропускаются, номера сцен исходные.
	{
		const { result: r, rec } = await makeStep(t, { node, run });
		expectEqual(`${where}: основная ошибка`, r.error, null);
		const out = r.output ?? [];
		expectEqual(`${where}: число выходов`, out.length, 2);
		check('путь сцены 1', isRandomWav(out[0], '01'), out[0]);
		check('путь сцены 4', isRandomWav(out[1], '04'), out[1]);
		check('папка targetPath', out.every((p) => p.startsWith('/out/voice/')), out);
		expectEqual(`${where}: вызовы invoke`, rec.invoke, ['deps_tts_engine_status', 'deps_tts_installed_models']);
		expectEqual(`${where}: число запусков llama-tts`, rec.exec.length, 2);
		if (rec.exec.length === 2) {
			const first = rec.exec[0];
			expectEqual(`${where}: бинарь и cwd/env`, {
				bin: first.bin,
				cwd: first.opts?.cwd,
				env: first.opts?.env,
			}, {
				bin: ENGINE_BIN,
				cwd: ENGINE_DIR,
				env: { DYLD_LIBRARY_PATH: ENGINE_DIR, LD_LIBRARY_PATH: ENGINE_DIR },
			});
			expectEqual(`${where}: модель и mmproj Q8_0`, first.args.slice(0, 4), [
				'-m', `${MODELS_DIR}/${Q8}`,
				'-mm', `${MODELS_DIR}/${MM_Q8}`,
			]);
			expectEqual(`${where}: язык, образец и реплика 1`, first.args.slice(4, 10), [
				'--tts-lang', 'ru',
				'--tts-speaker-file', SPEAKER,
				'-p', 'Первая реплика.',
			]);
			check('нет --tts-speaker-text при пустом поле', !first.args.includes('--tts-speaker-text'), first.args);
			const tmp1 = first.args[first.args.indexOf('-o') + 1];
			check('временный WAV сцены 1', typeof tmp1 === 'string' && tmp1.endsWith('/voice_scene_01.wav'), tmp1);
			const second = rec.exec[1];
			const pIdx = second.args.indexOf('-p');
			expectEqual(`${where}: реплика 4 с обрезкой пробелов`, second.args.slice(pIdx, pIdx + 2), ['-p', 'Четвёртая реплика.']);
			const tmp4 = second.args[second.args.indexOf('-o') + 1];
			check('временный WAV сцены 4', typeof tmp4 === 'string' && tmp4.endsWith('/voice_scene_04.wav'), tmp4);
			expectEqual(`${where}: копии временных WAV`, rec.copies, [[tmp1, out[0]], [tmp4, out[1]]]);
		}
		expectEqual(`${where}: прогресс`, r.calls.statusbar.map((s) => s.replace(/^.*?: \[[^\]]+\] /, '')), ['сцена 1/2', 'сцена 2/2']);
		expectEqual(`${where}: журнал`, r.calls.log.filter(([level]) => level === 'info').map(([, text]) => text), ['Озвучено сцен: 2']);
	}

	// Выбор пары Q4_K_M (mmproj Q8_0), язык en, текст образца.
	{
		const { result: r, rec } = await makeStep(t, {
			node, run, model: Q4, language: 'en', speakerText: 'Текст образца',
			installedModels: [Q4, MM_Q8],
		});
		expectEqual(`${where}: Q4_K_M + en — ошибка`, r.error, null);
		expectEqual(`${where}: Q4_K_M + en — два запуска по числу реплик`, rec.exec.length, 2);
		if (rec.exec.length === 2) {
			const args = rec.exec[0].args;
			expectEqual(`${where}: пара Q4_K_M`, args.slice(0, 4), [
				'-m', `${MODELS_DIR}/${Q4}`,
				'-mm', `${MODELS_DIR}/${MM_Q8}`,
			]);
			expectEqual(`${where}: язык en и --tts-speaker-text`, args.slice(4, 10), [
				'--tts-lang', 'en',
				'--tts-speaker-file', SPEAKER,
				'--tts-speaker-text', 'Текст образца',
			]);
		}
	}

	// Пара bf16.
	{
		const { result: r, rec } = await makeStep(t, { node, run, model: BF16, installedModels: [BF16, MM_BF16] });
		expectEqual(`${where}: bf16 — ошибка`, r.error, null);
		expectEqual(`${where}: пара bf16`, rec.exec[0]?.args.slice(0, 4), [
			'-m', `${MODELS_DIR}/${BF16}`,
			'-mm', `${MODELS_DIR}/${MM_BF16}`,
		]);
	}

	// Модель с произвольным именем: пара ищется по реальным файлам папки, не по каталогу.
	{
		const custom = 'my-voice-Q8_0.gguf';
		const customMm = 'mmproj-my-voice-Q8_0.gguf';
		const { result: r, rec } = await makeStep(t, {
			node, run, model: custom, installedModels: [custom, customMm],
		});
		expectEqual(`${where}: произвольное имя — ошибка`, r.error, null);
		expectEqual(`${where}: произвольное имя — пара`, rec.exec[0]?.args.slice(0, 4), [
			'-m', `${MODELS_DIR}/${custom}`,
			'-mm', `${MODELS_DIR}/${customMm}`,
		]);
	}

	// Папка моделей из настройки, если description.folderPath.tts[] пуст (fallback invoke).
	{
		const { result: r, rec } = await makeStep(t, { node, run, folderTts: '' });
		expectEqual(`${where}: fallback папки моделей — ошибка`, r.error, null);
		expectEqual(`${where}: invoke для папки моделей`, rec.invoke, ['deps_tts_engine_status', 'deps_tts_models_dir', 'deps_tts_installed_models']);
		expectEqual(`${where}: модель из invoke-папки`, rec.exec[0]?.args.slice(0, 4), [
			'-m', `/imported/models/${Q8}`,
			'-mm', `/imported/models/${MM_Q8}`,
		]);
	}

	// Пустой targetPath — рабочая папка и имя по $clearName.
	{
		const { result: r } = await makeStep(t, { node, run, targetPath: '' });
		const out = r.output ?? [];
		expectEqual(`${where}: путь по умолчанию — число выходов`, out.length, 2);
		check('папка по умолчанию', out.every((p) => p.startsWith('/work/Main/Proj/03.12.2026_10-00/')), out);
		check('имя по умолчанию', isRandomWav(out[0], '01') && isRandomWav(out[1], '04'), out);
	}

	// Отмена: до первого запуска и после первого llama-tts.
	{
		const controller = new AbortController();
		controller.abort();
		const { result: r, rec } = await makeStep(t, { node, run, controller });
		check('отмена до запуска — ошибка', Boolean(r.error), r);
		expectEqual(`${where}: отмена до запуска — ни одного exec`, rec.exec.length, 0);
	}
	{
		const controller = new AbortController();
		const { result: r, rec } = await makeStep(t, { node, run, controller, signalAfterExec: true });
		check('отмена после первого запуска — ошибка', Boolean(r.error), r);
		expectEqual(`${where}: отмена после первого запуска — один exec и без копий`, {
			exec: rec.exec.length,
			copies: rec.copies.length,
			output: r.output,
		}, { exec: 1, copies: 0, output: null });
	}

	// Ошибки входов, движка, пары и формата сценария.
	const errorCases = [
		{
			label: 'нет сценария',
			opts: { import: { speaker: [SPEAKER] } },
			match: /Не подан файл сценария/,
		},
		{
			label: 'нет образца',
			opts: { import: { script: [SCRIPT] } },
			match: /Не подан голосовой образец/,
		},
		{
			label: 'движок не установлен',
			opts: { engine: { installed: false, version: null, path: null } },
			match: /llama-tts.*не установлен.*Озвучка \(TTS\)/,
		},
		{
			label: 'неизвестная модель',
			opts: { model: 'unknown.gguf' },
			match: /не установлена.*unknown\.gguf/,
		},
		{
			label: 'нет основной модели',
			opts: { installedModels: [MM_Q8] },
			match: new RegExp(`не установлена.*${Q8.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
		},
		{
			label: 'нет mmproj',
			opts: { installedModels: [Q8] },
			match: /неполностью.*mmproj/,
		},
		{
			label: 'сценарий не JSON',
			opts: { script: '{не json' },
			match: /не JSON/,
		},
		{
			label: 'нет scenes',
			opts: { script: JSON.stringify({ id: '001' }) },
			match: /нет массива scenes/,
		},
		{
			label: 'сцена не объект',
			opts: { script: JSON.stringify({ scenes: ['текст'] }) },
			match: /сцена 1 — не объект/,
		},
		{
			label: 'vo_clean не строка',
			opts: { script: JSON.stringify({ scenes: [{ vo_clean: 42 }] }) },
			match: /vo_clean — не строка/,
		},
		{
			label: 'нет непустых реплик',
			opts: { script: JSON.stringify({ scenes: [{ vo_clean: '  ' }, { visual: 'нет' }] }) },
			match: /нет ни одной непустой реплики/,
		},
		{
			label: 'llama-tts вернул ошибку',
			opts: {
				execResult: () => ({ exit_code: 2, stdout: '', stderr: 'загрузка\nстрока 2\nпоследняя ошибка' }),
			},
			match: /llama-tts не озвучил сцену 1 \(код 2\).*последняя ошибка/,
		},
		{
			label: 'exec бросил',
			opts: { execThrows: 'spawn llama-tts ENOENT' },
			match: /llama-tts, сцена 1: spawn llama-tts ENOENT/,
		},
		{
			label: 'llama-tts убит',
			opts: {
				execResult: () => ({ exit_code: -1, stdout: '', stderr: '', killed: true }),
			},
			match: /llama-tts, сцена 1: процесс остановлен/,
		},
		{
			label: 'llama-tts не создал WAV',
			opts: { execResult: () => ({ exit_code: 0, stdout: '', stderr: '', killed: false }) },
			match: /не создан файл «voice_scene_01\.wav»/,
		},
	];
	for (const item of errorCases) {
		const { result: r, rec } = await makeStep(t, { node, run, ...item.opts });
		check(`${item.label}: ошибка есть`, typeof r.error === 'string' && r.error.length > 0, r.error);
		if (typeof r.error === 'string') {
			if (item.match.test(r.error)) ok();
			else fail(where, `${item.label}: текст ошибки ${JSON.stringify(r.error)} не подходит под ${item.match}`);
		}
		expectEqual(`${item.label}: выхода нет`, r.output, null);
		if (item.label === 'нет основной модели' || item.label === 'нет mmproj' || item.label === 'неизвестная модель' || item.label === 'движок не установлен') {
			expectEqual(`${item.label}: llama-tts не запускался`, rec.exec.length, 0);
		}
	}

	notes.push(`${where}: сверены описание, основная/выборочные пары, fallback папки, отмена и ${errorCases.length} ошибок`);
}
