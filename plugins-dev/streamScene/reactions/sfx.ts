// Звуки событий (add-stream-reactions Д6, задача 6.1): файл поля карточки — случайный, не тот же, что в прошлый раз
// (зерно — id правила + номер срабатывания); громкость — действие × общая громкость звуков × выравнивание файла
// (`media.gainDb`, Д10). Звук сводится сценой как источник с началом в такте срабатывания; одновременно — до 8,
// лишние не начинаются. Блоки, нарезанные как угодно, склеиваются в тот же звук, что один длинный блок.

import type { LayerFileRef, SceneAudioSource } from '../../../kit/plugin/contract';
import { RATE, mixInto, softLimit } from '../audio';
import { seedOf, seededRandom } from '../random';

/** Одновременно звуков не больше. */
export const SFX_MAX = 8;

/** Поле карточки «Звуки событий»: файлы (источники PCM) и их выравнивание. */
export type SfxField = { ref: LayerFileRef; sources: (SceneAudioSource | null)[]; gainDb: number[] };

export type ActiveSfx = { field: SfxField; file: number; start: number; gain: number; ruleId: string };

/** Множитель громкости по децибелам разбора; нет разбора — 1 (файл звучит как есть). */
export const gainOfDb = (db: number | null | undefined): number => (typeof db === 'number' && Number.isFinite(db) ? 10 ** (db / 20) : 1);

const fieldKey = (ref: LayerFileRef): string => JSON.stringify(ref);

/** Номер файла для следующего звучания: среди файлов с источником, не прошлый (если есть из чего выбирать); файлов нет — `null`. */
export function pickSfx(field: SfxField, prev: number | null, ruleId: string, count: number): number | null {
	const usable = field.sources.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
	if (!usable.length) return null;
	let pool = usable;
	if (usable.length > 1 && prev !== null) pool = usable.filter((i) => i !== prev);
	const rand = seededRandom(seedOf(`${ruleId}#${count}`));
	return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/** Состояние звуков сцены: играющие (с начала в сэмплах) и прошлый файл по полю и правилу. */
export type SfxState = { active: ActiveSfx[]; last: Record<string, number> };

export const initialSfx = (): SfxState => ({ active: [], last: {} });

/** Поступить звуку на такте (сэмпл `start`): вернуть начатый файл или `null` — файлов нет / уже 8 звучат. */
export function pushSfx(state: SfxState, field: SfxField, ruleId: string, count: number, start: number, volume: number, sfxVolume: number): { state: SfxState; file: number | null } {
	const active = state.active.filter((a) => start < a.start + ((a.field.sources[a.file]?.length ?? 0) || Infinity));
	const key = `${fieldKey(field.ref)}|${ruleId}`;
	const file = pickSfx(field, state.last[key] ?? null, ruleId, count);
	if (file === null || active.length >= SFX_MAX) return { state: { active, last: state.last }, file: null };
	const src = field.sources[file] as SceneAudioSource;
	return { state: { active: [...active, { field, file, start, gain: Math.max(0, volume) * Math.max(0, sfxVolume) * gainOfDb(field.gainDb[file]), ruleId }], last: { ...state.last, [key]: file } } , file };
}

/** Смешать играющие звуки в блок `[from, from + count)` (стерео, кадры); закончившиеся — прочь. */
export async function mixSfx(state: SfxState, from: number, count: number): Promise<{ out: Float32Array | null; state: SfxState }> {
	const out = new Float32Array(Math.max(0, count) * 2);
	const keep: ActiveSfx[] = [];
	for (const a of state.active) {
		const src = a.field.sources[a.file];
		if (!src) continue;
		const offset = from - a.start;
		if (offset + count <= 0) {
			keep.push(a);
			continue;
		}
		const len = src.length;
		if (offset >= len) continue;
		keep.push(a);
		const localFrom = Math.max(0, offset);
		const skip = localFrom - offset;
		const n = Math.min(count - skip, len - localFrom);
		if (n <= 0) continue;
		const block = await src.read(localFrom, n);
		mixInto(out, block, a.gain, skip);
	}
	const hit = keep.some((a) => {
		const src = a.field.sources[a.file];
		return !!src && from < a.start + src.length && from + count > a.start;
	});
	return { out: hit ? out : null, state: { active: keep, last: state.last } };
}

export { RATE, softLimit };
