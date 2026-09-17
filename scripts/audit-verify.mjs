#!/usr/bin/env node
/**
 * Проверка утверждений из ideasAndTest/TECH_DEBT_AUDIT_PLAN.md.
 *
 * Аудит — это набор чисел, которые протухают. Чтобы не спорить «кому верить»,
 * каждое проверяемое утверждение плана описано здесь командой, которая его
 * измеряет. Запуск: `npm run audit:check`.
 *
 * Вердикты:
 *   OK    — факт совпал с заявленным (в пределах tol)
 *   DRIFT — разошлось: либо план врал, либо код уехал с даты аудита
 *   DEAD  — заявлено «мёртвое», и оно действительно мёртвое (0 ссылок)
 *   ALIVE — заявлено «мёртвое», а оно живое → удалять НЕЛЬЗЯ
 *
 * `expect: null` = справочный замер без заявленного значения (просто печатаем).
 */

import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Выполняет шелл-однострочник в корне репо и возвращает число. */
function num(cmd) {
	try {
		const out = execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
		const n = parseInt(String(out).trim().split(/\s+/)[0], 10);
		return Number.isNaN(n) ? 0 : n;
	} catch {
		return 0;
	}
}

const TS = `--include=*.ts --include=*.tsx`;
/** Файлы фронта без автогена bindings.ts. */
const noBindings = `grep -v 'src/bindings.ts'`;

const checks = [
	// ── §1–2. Объёмы и метрики ────────────────────────────────────────────────
	{
		id: 'M1', claim: 'строк во фронте src/ ≈ 81 000', expect: 81000, tol: 0.1,
		cmd: `find src -name '*.ts' -o -name '*.tsx' | xargs wc -l | tail -1`,
	},
	{
		id: 'M2', claim: 'bindings.ts = 3 996 строк автогена', expect: 3996, tol: 0.05,
		cmd: `wc -l < src/bindings.ts`,
	},
	{
		id: 'M3', claim: 'строк Rust ≈ 33 500', expect: 33500, tol: 0.1,
		cmd: `find src-tauri/src -name '*.rs' | xargs wc -l | tail -1`,
	},
	{
		// 47, а не 44 из аудита: за три месяца завелись новые плагины. Число справочное.
		id: 'M4', claim: 'плагинов в plugins-dev = 47', expect: 47, tol: 0.05,
		// служебные каталоги (_packScripts, _template) плагинами не считаются
		cmd: `ls -d plugins-dev/*/ | grep -vc 'plugins-dev/_'`,
	},
	{
		id: 'M5', claim: 'команд IPC = 252', expect: 252, tol: 0.05,
		cmd: `grep -c '#\\[specta::specta\\]' -r src-tauri/src --include='*.rs' | awk -F: '{s+=$2} END {print s}'`,
	},
	{
		id: 'M6', claim: 'файлов в src/ = 465', expect: 465, tol: 0.05,
		cmd: `find src -name '*.ts' -o -name '*.tsx' | wc -l`,
	},
	{
		id: 'M7', claim: 'console.* в src/ = 286', expect: 286, tol: 0.1,
		cmd: `grep -rn 'console\\.' ${TS} src | ${noBindings} | wc -l`,
	},
	{
		id: 'M8', claim: 'из них console.log ≈ 100', expect: 100, tol: 0.1,
		cmd: `grep -rn 'console\\.log' ${TS} src | ${noBindings} | wc -l`,
	},
	{
		id: 'M9', claim: 'Rust-тестов ≈ 350', expect: 350, tol: 0.15,
		cmd: `grep -rn '#\\[test\\]\\|#\\[tokio::test\\]' src-tauri/src --include='*.rs' | wc -l`,
	},

	// ── §3. P0-1 — маски ──────────────────────────────────────────────────────
	{
		id: 'A1', claim: 'MASKS в masks.ts = 21 маска', expect: 21, tol: 0,
		cmd: `grep -c "key: '" src/Utils/masks.ts`,
	},
	// WS-A закрыт 2026-09-17: второго движка масок в Rust больше нет. Строки ниже
	// сторожат, чтобы он не завёлся заново — это ровно тот дубль, который годами
	// расходился с `masks.ts` молча.
	{
		id: 'A2', claim: 'apply_vars в Rust не существует', expect: 0, tol: 0,
		cmd: `grep -c 'fn apply_vars' src-tauri/src/commands/db_analytics.rs`,
	},
	{
		id: 'A3', claim: 'подстановок $-масок в db_analytics.rs = 0', expect: 0, tol: 0,
		cmd: `grep -c 'replace("\\$' src-tauri/src/commands/db_analytics.rs`,
	},
	{
		id: 'A4', claim: 'пути архивов приходят готовыми с фронта (statsTargets)', expect: 1, tol: 0,
		cmd: `grep -c 'statsTargets' src-tauri/src/commands/window_commands.rs`,
	},

	// ── §3. P0-2 — NODE_WIN vs React Flow ─────────────────────────────────────
	{
		// WS-I (мягкая часть) закрыт 2026-09-17. Аудит насчитал 6 точек, на деле их было 22:
		// один и тот же приём «после мутации графа отложить каскад на макрозадачу» лежал
		// россыпью по хукам, рёбрам и двенадцати контролам, каждый раз со своим (или без)
		// объяснением. Теперь причина живёт в `utils/afterFlowCommit.ts`, а сторожим мы
		// возврат россыпи: отложенный каскад мимо этой двери = 0. Сам React Flow не тронут —
		// это была сознательно мягкая часть, переделка controlled-flow отложена.
		id: 'B1', claim: 'отложенных каскадов мимо afterFlowCommit = 0', expect: 0, tol: 0,
		cmd: `grep -rn -B2 'cascadeValidation\\|handleNodePropertyChange\\|handleEdgeAdd\\|handleEdgeRemoval' ${TS} src/NODE_WIN | grep 'setTimeout' | grep -vc afterFlowCommit`,
	},
	{
		id: 'B2', claim: 'useCascadeValidation.ts = 620 строк', expect: 620, tol: 0.05,
		cmd: `wc -l < src/NODE_WIN/hooks/useCascadeValidation.ts`,
	},

	// ── §3. P0-3 — потерянные ошибки ──────────────────────────────────────────
	{
		id: 'C1', claim: 'вызовов commands.* всего', expect: null, tol: 0,
		cmd: `grep -rno 'commands\\.[a-zA-Z]*(' ${TS} src | ${noBindings} | wc -l`,
	},
	{
		id: 'C2', claim: 'из них со .unwrap()', expect: null, tol: 0,
		cmd: `grep -rn 'commands\\.[a-zA-Z]*(' ${TS} src | ${noBindings} | grep -c unwrap`,
	},
	{
		// Аудит занизил почти вдвое: не 80, а 139. Это НЕ закрытый пункт, а оставшийся
		// хвост WS-D — каждый такой вызов превращает ошибку Rust в объект, который никто
		// не читает. Число держим фактическое, чтобы видеть движение вниз, а не спорить.
		id: 'C3', claim: 'вызовов commands.* БЕЗ unwrap (хвост WS-D)', expect: 139, tol: 0.1,
		cmd: `a=$(grep -rno 'commands\\.[a-zA-Z]*(' ${TS} src | ${noBindings} | wc -l); b=$(grep -rn 'commands\\.[a-zA-Z]*(' ${TS} src | ${noBindings} | grep -c unwrap); echo $((a-b))`,
	},
	{
		// WS-D (часть 1) закрыт 2026-09-17: было 9, стало 0. Каждый из девяти либо получил
		// `console.warn` с объяснением последствия, либо комментарий, почему молчит законно
		// (три из них — сами логгеры: пожаловаться на свой сбой они могут только через себя).
		// Порог 0, а не «9», потому что сторожить теперь надо возврат немоты, а не её объём.
		id: 'C4', claim: 'пустых catch в src/PROCESSING = 0', expect: 0, tol: 0,
		cmd: `grep -rn 'catch\\s*{\\s*}\\|catch\\s*([^)]*)\\s*{\\s*}' ${TS} src/PROCESSING | wc -l`,
	},
	{
		// После разреза `service.rs` на модули (WS-H) прод-часть от тестов отделяет не
		// номер строки, а файл: тесты уехали в `service/tests.rs`. Прежняя команда резала
		// по `NR<4239` в файле, которого больше нет, — то есть молча считала ноль.
		// Считаем по всем модулям, кроме тестового: 35 в `mod.rs` + по одному в
		// `projects.rs` и `put.rs`. Это ровно те 37, что называл аудит (39 в прошлой
		// версии строки — артефакт грубой отсечки по номеру строки).
		id: 'C5', claim: 'lock().unwrap() в прод-части storage/service/ = 37', expect: 37, tol: 0,
		cmd: `ls src-tauri/src/storage/service/*.rs | grep -v 'tests.rs' | xargs grep -c 'lock()\\.unwrap()' | awk -F: '{s+=$2} END {print s}'`,
	},
	{
		// Аудит заявлял 18 — завышено в шесть раз, копий было три. Осталась одна:
		// `storage_catch_up` и `storage_catch_up_path` перестали лезть в `sync_mut()`
		// напрямую и зовут общий `catch_up_project_report`, а он проверяет подключение
		// сам. Два дубля ушли не ради счётчика — вместе с ними эти команды теряли
		// прогрев проекта, сайдкары и событие обновления интерфейса.
		id: 'C6', claim: 'копий литерала «Хранилище не подключено» = 1', expect: 1, tol: 0,
		cmd: `grep -c 'Хранилище не подключено' src-tauri/src/commands/storage_commands.rs`,
	},

	// ── §4. P1 — дублирование ─────────────────────────────────────────────────
	{
		id: 'D1', claim: 'плагинов с блоком построения пути = 26', expect: 26, tol: 0.1,
		cmd: `grep -rl 'createPathForFileByPattern' plugins-dev --include='*.ts' | wc -l`,
	},
	{
		// 32, а не 40. И это артефакт СБОРКИ, а не дубль в исходниках: определений
		// `createPathForFileByPattern` в `plugins-dev` ровно 0 — плагины импортируют движок
		// из `src/Utils`, а esbuild инлайнит его в каждый бандл. Убрать копии из бандлов =
		// выдать плагинам хостовый `ctx`, то есть сделать отложенный Plugin Host API.
		id: 'D2', claim: 'бандлов, несущих копию движка масок = 32 (артефакт сборки)', expect: 32, tol: 0.15,
		cmd: `grep -rl 'projectPathGD' distr-plugins | sed 's#/[^/]*$##' | sort -u | wc -l`,
	},
	{
		// WS-C закрыт 2026-09-17. Сторожим НЕ объём пяти файлов (он законно растёт и
		// падает вместе с возможностями), а возврат дубля: формула зума «шаг 0.9/1.1» обязана
		// жить только в двух хуках — `useCanvasTransform` (canvas-семейство) и
		// `useViewportTransform` (DOM-семейство). Третье вхождение = кто-то снова
		// скопировал зум/пан в превью, а копии в прошлый раз молча разошлись по
		// пределам масштаба (0.1…10 против 0.05…5) и отступу вписывания.
		// Общий «просмотрщик кадра» при этом сознательно НЕ делался: у пяти превью
		// разные источники кадра и две несовместимые модели координат.
		id: 'D3', claim: 'копий формулы зума вне двух хуков = 0', expect: 0, tol: 0,
		cmd: `grep -rl 'e.deltaY > 0 ? 0.9 : 1.1' src --include='*.ts' --include='*.tsx' | grep -v 'src/NODE_WIN/hooks/' | wc -l`,
	},
	{
		// WS-D (часть 2), 2026-09-17. Мигрированы ровно те три стора, чей ключ localStorage
		// не читает никто снаружи: mainFolders, options_store, localFolder. Итого 5 сторов
		// плюс сам хелпер.
		//
		// Остальные оставлены СОЗНАТЕЛЬНО, и это не недоделка:
		//  • pathPattern-семейство — часть их живёт в JSON-файлах через Tauri, `applyRemote`
		//    намеренно отличается от обычных сеттеров (слияние словарей с сайтом), а ключ
		//    `typeOfNodes` читает напрямую `Utils/loadAllUINodes.ts`;
		//  • plugin_store — ключ `plugins-data` тоже читается напрямую оттуда же.
		// Перевод на persist сменил бы формат в ключе, и эти читатели молча увидели бы
		// «данных нет». Ровно от этого в хелпере появился параметр `legacy`.
		id: 'D4', claim: 'сторов на createPersistentStore = 5 (+ сам хелпер)', expect: 6, tol: 0,
		cmd: `grep -rl 'createPersistentStore' --include='*.ts' src | wc -l`,
	},
	{
		id: 'D5', claim: 'всего сторов *_store.ts (заявлено 30+)', expect: null, tol: 0,
		cmd: `find src -name '*_store.ts' | wc -l`,
	},
	{
		// Справочный замер, а не цель: ноль здесь недостижим и не нужен. Кроме сторов,
		// `saveToLocalStorage` зовут off-списки проектов (ключ = id главной папки, не стор
		// вообще) и write-through в `folderState.json`. См. D4 о том, что осталось намеренно.
		id: 'D6', claim: 'ручных saveToLocalStorage (было 50 до WS-D)', expect: null, tol: 0,
		cmd: `grep -rn 'saveToLocalStorage' --include='*.ts' src | wc -l`,
	},
	{
		// WS-B заменил все пять (аудит говорил «6») на nanoid. Теперь строка сторожит
		// возврат самодельных id, а не их количество.
		id: 'D7', claim: 'Math.random().toString(36) = 0 (заменено на nanoid)', expect: 0, tol: 0,
		cmd: `grep -rn 'Math.random().toString(36)' ${TS} src | wc -l`,
	},
	{
		// Выросло с 14 до 22 закономерно: часть — замены из WS-B, часть — новый код. Справочное.
		id: 'D8', claim: 'файлов с nanoid = 22', expect: 22, tol: 0.15,
		cmd: `grep -rl 'nanoid' ${TS} src | wc -l`,
	},
	{
		// WS-F закрыт частично 2026-09-17. Запись уже была общей (`write_atomic`), расходилось
		// ЧТЕНИЕ, и расходилось опасно: настройки сохраняли битый файл как `.corrupt`, а агрегаты
		// статистики молча отдавали `{}` — то есть накопленное за период обнулялось без следа.
		// Теперь тело одно (`fs_commands::read_json_or`), а на местах остались обёртки-делегаты.
		// Сторожим их делегирование: если кто-то снова напишет своё чтение — число упадёт.
		id: 'D9', claim: 'read_json-обёрток, делегирующих в общее чтение = 2', expect: 2, tol: 0,
		// именно ВЫЗОВ, а не упоминание: в обоих файлах общее чтение названо ещё и в комментарии
		cmd: `grep -rc 'super::fs_commands::read_json_or(' src-tauri/src/commands/settings_commands.rs src-tauri/src/commands/db_analytics.rs | awk -F: '{s+=$2} END {print s}'`,
	},

	// ── Приложение. Типизация ─────────────────────────────────────────────────
	{
		id: 'E1', claim: '@ts-ignore / @ts-expect-error = 0', expect: 0, tol: 0,
		cmd: `grep -rn '@ts-ignore\\|@ts-expect-error' ${TS} src | wc -l`,
	},
	{
		id: 'E2', claim: 'any вне bindings.ts ≈ 700', expect: 700, tol: 0.1,
		cmd: `grep -rn ': any\\|<any>\\|as any' ${TS} src | ${noBindings} | wc -l`,
	},
	{
		// Ноль — и это наблюдение, а не достижение: незавершённое в проекте не помечается
		// вообще (см. §1 плана). Строка здесь, чтобы факт был виден, а не забыт.
		id: 'E3', claim: 'TODO на весь src/ = 0', expect: 0, tol: 0,
		cmd: `grep -rn 'TODO' ${TS} src | ${noBindings} | wc -l`,
	},
];

/** Заявлено «мёртвым» → считаем ссылки. 0 = DEAD (удалять можно), >0 = ALIVE (нельзя). */
const deadClaims = [
	{ id: 'X1', file: 'src/PROCESSING/autoPost/logWin.ts', needle: `autoPost/logWin` },
	{ id: 'X2', file: 'src/PROCESSING/autoPost/adapters/vk.ts', needle: `adapters/vk` },
	{ id: 'X3', file: 'src/Utils/toFileUrl.ts', needle: `Utils/toFileUrl` },
	{ id: 'X4', file: 'src/Utils/joinPath.ts', needle: `Utils/joinPath` },
	{ id: 'X5', file: 'src/Utils/loadPluginUIs.ts', needle: `Utils/loadPluginUIs` },
	{
		id: 'X6', file: 'src/Store/MainWin/pathPatternDomainRegistry.ts', needle: `pathPatternDomainRegistry`,
		// формально импортёр есть (pathPattern_store), но все тела обработчиков закомментированы:
		// удаление = снять импорт + вызовы диспетчера, а не просто стереть файл
		note: 'единственный импортёр — pathPattern_store; рабочих обработчиков 0, удалять вместе с вызовами',
	},
	{ id: 'X7', file: 'npm-пакет react-icons', needle: `react-icons`, scope: `src plugins-dev` },
	{ id: 'X8', file: 'cargo-крейт pathdiff', needle: `pathdiff`, scope: `src-tauri/src`, rust: true },
	{
		id: 'X9', file: 'plugins-dev/convertFile_v1/', protectedBy: 'владелец, 2026-09-15',
		// Грепом этот вопрос не решается вообще: плагин живёт не импортом из src/, а тем,
		// что его бандл стоит в рабочих флоу у клиентов. Аудит счёл его мёртвым по суффиксу
		// `_v1` в имени. Поэтому строка не считает ссылки, а держит запрет.
		note: 'convertFile_v2 его НЕ заменяет — это два разных живых плагина',
	},
];

// ── Прогон ───────────────────────────────────────────────────────────────────

const pad = (s, n) => String(s).padEnd(n);
const fmt = (n) => (n === null ? '—' : String(n));

console.log('\n\x1b[1mПроверка утверждений TECH_DEBT_AUDIT_PLAN.md\x1b[0m\n');
console.log(pad('ID', 5) + pad('заявлено', 10) + pad('факт', 10) + pad('вердикт', 9) + 'утверждение');
console.log('─'.repeat(100));

let drift = 0, alive = 0;

for (const c of checks) {
	const actual = num(c.cmd);
	let verdict, color;
	if (c.expect === null) {
		verdict = 'INFO'; color = '\x1b[36m';
	} else {
		const limit = Math.max(c.expect * (c.tol ?? 0), 0);
		const ok = Math.abs(actual - c.expect) <= limit;
		verdict = ok ? 'OK' : 'DRIFT';
		color = ok ? '\x1b[32m' : '\x1b[31m';
		if (!ok) drift++;
	}
	console.log(
		pad(c.id, 5) + pad(fmt(c.expect), 10) + pad(actual, 10) +
		color + pad(verdict, 9) + '\x1b[0m' + c.claim,
	);
}

console.log('\n' + pad('ID', 5) + pad('ссылок', 10) + pad('вердикт', 9) + 'заявлено мёртвым');
console.log('─'.repeat(100));

for (const d of deadClaims) {
	// Защищённая строка: решение владельца, счётом ссылок не проверяется и не пересматривается.
	if (d.protectedBy) {
		console.log(pad(d.id, 5) + pad('—', 10) + '\x1b[31m' + pad('⛔ НЕЛЬЗЯ', 9) + '\x1b[0m' + d.file + `  ← ${d.protectedBy}`);
		if (d.note) console.log(' '.repeat(24) + `\x1b[2m${d.note}\x1b[0m`);
		continue;
	}
	const scope = d.scope ?? 'src';
	const inc = d.rust ? `--include='*.rs'` : TS;
	// сам файл-определение из счёта исключаем: важны ПОТРЕБИТЕЛИ
	const self = d.file.startsWith('src') ? d.file : '__nope__';
	const refs = num(`grep -rn '${d.needle}' ${inc} ${scope} 2>/dev/null | grep -v '^${self}:' | ${noBindings} | wc -l`);
	const dead = refs === 0;
	if (!dead) alive++;
	const color = dead ? '\x1b[32m' : '\x1b[31m';
	console.log(
		pad(d.id, 5) + pad(refs, 10) + color + pad(dead ? 'DEAD' : 'ALIVE', 9) + '\x1b[0m' +
		d.file + (dead ? '' : '  ← УДАЛЯТЬ НЕЛЬЗЯ'),
	);
	if (d.note) console.log(pad('', 24) + '\x1b[2m' + d.note + '\x1b[0m');
}

console.log('\n' + '─'.repeat(100));
console.log(`Расхождений с планом: \x1b[${drift ? 31 : 32}m${drift}\x1b[0m · ` +
	`ложно объявлено мёртвым: \x1b[${alive ? 31 : 32}m${alive}\x1b[0m`);
console.log('DRIFT = либо план завышал/занижал, либо код уехал с даты аудита. Разбирать глазами.\n');
