// Слой «Персонаж» во время работы (add-stream-reactions Д7, задача 7.2): плеер (`player.ts`, чистый) решает, какой
// клип играть; слой держит пул из `POOL` `<video muted>` (образец §6 правило 5), ведёт текущий клип за тактом тем же
// `followVideo`, что видеослой (офлайн — точная перемотка в `prepare`), заряжает следующий клип заранее (`preArmSec`)
// и склеивает за `cutBeforeEndSec`. Рисование — `fit: contain` в рамку слоя, растушёвка краёв градиентной маской
// (`destination-in`) на холсте слоя: сверху и снизу (`feather`), у стоящих клипов — своя (`featherByState`).
// Звук клипа — источник сцены с выравниванием громкости (`media.gainDb` × `volume`); беззвучный клип звука не даёт;
// пока у видимого персонажа играет клип со звуком, музыка приглушается (`duckForCharacter` звукового слоя, Д6).

import type { LayerContext2D, LayerFileRef, SceneAudioSource, SceneCharacterPropsV2, SceneCharacterPlayerSettings, SceneMediaItem } from '../../../kit/plugin/contract';
import { fitRect } from '../geometry';
import { readBox } from '../props';
import { characterPlayerOf, readCharacterProps } from '../reactions/parse';
import { RATE, gainOfDb, mixInto } from '../audio';
import { seedOf, seededRandom } from '../random';
import { Runtime, newSurface, type Frame, type SceneLayer, type Surface } from '../runtime';
import { followVideo, seekExact, waitMedia } from '../video';
import { initialState, stepPlayer, type Clip, type Playing, type PlayerState, type Reaction } from './player';

/** Элементов в пуле: текущий, заряженный следующий, два на смену срочным. */
export const POOL = 4;
const META_TIMEOUT_MS = 20_000;
const PROBE_PARALLEL = 4;

type Slot = { el: HTMLVideoElement; state: string | null; index: number | null };

export class CharacterRuntime extends Runtime {
	/** Свойства слоя (после `load`; `apply` без смены карточки и состояний — новые, `retarget`). */
	props: SceneCharacterPropsV2 = { card: { cardId: '' }, states: [], base: 'idle', volume: 1, feather: { top: 0, bottom: 0.22 } };
	private settings!: SceneCharacterPlayerSettings;
	private items: Record<string, SceneMediaItem[]> = {};
	private sources: Record<string, (SceneAudioSource | null)[]> = {};
	private durations: Record<string, number[]> = {};
	private clips: Record<string, Clip[]> = {};
	private slots: Slot[] = [];
	private current: Slot | null = null;
	private hold: OffscreenCanvas | HTMLCanvasElement | null = null;
	private holdReady = false;
	private audioState: 'idle' | 'loading' | 'ready' = 'idle';
	private player: PlayerState | null = null;
	private playing: Playing | null = null;
	private reactions: Reaction[] = [];
	private stepped: Frame | null = null;
	private surface: Surface | null = null;

	private get refOf(): (state: string) => LayerFileRef {
		const card = this.props.card.cardId;
		return (state) => ({ kind: 'library-card', cardId: card, field: state });
	}

	async load(): Promise<void> {
		const props = readCharacterProps(this.layer.props);
		if (!props.ok) return this.warn(props.reason);
		Object.assign(this.props, props.value);
		this.settings = characterPlayerOf(props.value);
		const states = props.value.states.filter((s, i, all) => all.indexOf(s) === i);
		if (!states.length) this.warn('у карточки нет полей-видео (состояний)');
		// Файлы каждого поля (состояния): машина качает все до эфира. Пустых полей — одно предупреждение на слой.
		const missing: string[] = [];
		for (const state of states) {
			const items = (await this.core.files(this.refOf(state), missing, state)) ?? [];
			if (this.core.closed) return;
			this.items[state] = items;
		}
		if (missing.length) this.warn(`у карточки нет файлов клипов в полях: ${missing.join(', ')}`);
		const box = this.core.mediaBox();
		if (!box || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
		// Пул: длительности клипов узнаём теми же элементами (метаданные по очереди), дальше они играют клипы.
		for (let i = 0; i < POOL; i++) {
			const el = document.createElement('video');
			el.muted = true;
			el.defaultMuted = true;
			el.playsInline = true;
			el.preload = 'metadata';
			box.appendChild(el);
			this.slots.push({ el, state: null, index: null });
		}
		const all = states.flatMap((state) => this.items[state].map((item, index) => ({ state, index, item })));
		const durations: Record<string, number[]> = {};
		for (const state of states) durations[state] = this.items[state].map(() => 0);
		let next = 0;
		const unreadable: string[] = [];
		const probe = async (slot: Slot) => {
			while (next < all.length) {
				const { state, index, item } = all[next++];
				slot.el.src = item.url;
				if (item.crossOrigin) slot.el.crossOrigin = item.crossOrigin;
				const ok = await waitMedia(slot.el, ['loadedmetadata'], () => slot.el.readyState >= 1, META_TIMEOUT_MS);
				if (ok && slot.el.duration > 0 && Number.isFinite(slot.el.duration)) durations[state][index] = slot.el.duration;
				else unreadable.push(`${state}/${item.name ?? item.url}`);
			}
		};
		await Promise.all(this.slots.slice(0, PROBE_PARALLEL).map(probe));
		// Непрочитанные клипы — одно предупреждение на слой (до 12 имён).
		if (unreadable.length) this.warn(`клипы не читаются (нет длительности) — пропущены (${unreadable.length}): ${unreadable.slice(0, 12).join(', ')}${unreadable.length > 12 ? ', …' : ''}`);
		for (const slot of this.slots) {
			slot.el.removeAttribute('src');
			slot.el.load();
		}
		this.durations = durations;
		this.clips = this.clipsOf(states);
		if (this.core.host.audioSink) await this.loadAudio();
	}

	/** Клипы по состояниям: длительности из пула, «смотрит в камеру» — по `cameraClips` слоя; непрочитанные — прочь. */
	private clipsOf(states: readonly string[]): Record<string, Clip[]> {
		const camera = new Set(this.props.cameraClips ?? []);
		const out: Record<string, Clip[]> = {};
		for (const state of states) {
			const items = this.items[state] ?? [];
			out[state] = items.map((item, index) => ({ index, duration: this.durations[state]?.[index] ?? 0, camera: camera.has(item.name ?? item.url) })).filter((c) => c.duration > 0);
		}
		return out;
	}

	/**
	 * `apply` без смены карточки и состояний (их смена — пересоздание слоя, `diff.ts`; ревизия 2026-12-23): новые свойства
	 * и настройки плеера — со следующего такта, без перезапуска: текущий клип играет дальше, память плеера (что играло,
	 * паузы, перерыв) держится. Базовое состояние, громкость, растушёвка, «смотрит в камеру», настройки плеера — новые.
	 */
	async retarget(next: SceneLayer): Promise<() => void> {
		const parsed = readCharacterProps(next.props);
		return () => {
			this.layer = next;
			if (!parsed.ok) return;
			this.props = parsed.value;
			this.settings = characterPlayerOf(parsed.value);
			if (Object.keys(this.clips).length) this.clips = this.clipsOf(Object.keys(this.clips));
		};
	}

	async loadAudio(): Promise<void> {
		if (this.audioState !== 'idle') return;
		this.audioState = 'loading';
		for (const state of Object.keys(this.items)) {
			if (this.core.closed) return;
			this.sources[state] = (await this.core.audioSources(this.refOf(state), this)) ?? [];
		}
		this.audioState = 'ready';
	}

	/** Реакция от правила `once` (действие «Персонаж» с состоянием): сыграет, когда плеер сможет её оборвать или после текущего. */
	pushReaction(reaction: Reaction): void {
		this.reactions.push({ ...reaction });
	}

	private readonly rand = (decision: number): number => seededRandom(seedOf(`${this.layer.id}:${decision}`))();

	/** Шаг плеера на такте: реакции, базовое состояние от правил, событие «удивлённого возвращения», рынок. */
	private step(frame: Frame): void {
		if (this.stepped === frame) return;
		this.stepped = frame;
		const t = frame.t;
		const input = {
			clips: this.clips,
			base: this.core.characterBase(this.layer.id) ?? this.props.base,
			reactions: this.reactions,
			surprise: this.core.takeCharacterSurprise(this.layer.id),
			marketOpen: this.core.ruleSourceOpen(),
			settings: this.settings,
		};
		this.reactions = [];
		const out = stepPlayer(this.player, input, t, this.rand);
		this.player = out.state;
		this.playing = out.state.current;
		// Слот, играющий новый клип; следующий — заряжен заранее (`next` плеера).
		if (out.play) this.activate(out.play.state, out.play.index, frame);
		if (this.player?.next) this.arm(this.player.next.state, this.player.next.index);
		const cur = this.playing;
		this.core.setCharacterAudible(this.layer.id, this.audible());
		if (cur && this.current) {
			const target = t - cur.startedAt;
			if (!frame.offline) followVideo(this.current.el, target, Infinity, () => this.snapshot(this.current?.el));
		}
	}

	/** Клип со звуком играет, слой виден (с наложениями реакций), громкость > 0. */
	audible(): boolean {
		const cur = this.playing;
		return !!(cur && this.core.layerVisible(this.layer) && this.props.volume > 0 && this.audioState === 'ready' && this.sources[cur.state]?.[cur.index] && this.items[cur.state]?.[cur.index]?.media?.hasAudio !== false);
	}

	/**
	 * Звук клипа кадра: источник поля с начала клипа × громкость × выравнивание. Блок, начатый раньше клипа, — тишина до
	 * начала клипа, дальше — файл с нулевого сэмпла (ревизия 2026-12-23: прежде такой блок пропадал целиком, и начало
	 * клипа не звучало никогда).
	 */
	async mixAudio(from: number, count: number): Promise<Float32Array | null> {
		const cur = this.playing;
		if (!cur || !this.audible()) return null;
		const src = this.sources[cur.state][cur.index] as SceneAudioSource;
		const start = Math.round(cur.startedAt * RATE);
		const localFrom = from - start;
		if (localFrom >= src.length || localFrom + count <= 0) return null;
		const lead = Math.max(0, -localFrom);
		const n = Math.min(count - lead, src.length - Math.max(0, localFrom));
		if (n <= 0) return null;
		const block = await src.read(Math.max(0, localFrom), n);
		const out = new Float32Array(count * 2);
		const gain = this.props.volume * gainOfDb(this.items[cur.state][cur.index]?.media?.gainDb);
		mixInto(out, block, gain, lead);
		return out;
	}

	/** Слой не рисуется (скрыт полем или правилом): клип на паузе, музыка за персонажа не приглушается. */
	idle(): void {
		this.current?.el.pause();
		this.core.setCharacterAudible(this.layer.id, false);
	}

	/**
	 * Слот с клипом: уже стоит такой — он; иначе свободный (не текущий), прежде всего не заряженный под следующий
	 * (`next` плеера), и в него ставится файл клипа. Слотов мало — `null`.
	 */
	private slotFor(state: string, index: number): Slot | null {
		const hit = this.slots.find((s) => s !== this.current && s.state === state && s.index === index);
		if (hit) return hit;
		const next = this.player?.next;
		const free = this.slots.filter((s) => s !== this.current).sort((a, b) => Number(next && a.state === next.state && a.index === next.index) - Number(next && b.state === next.state && b.index === next.index))[0];
		const item = this.items[state]?.[index];
		if (!free || !item) return null;
		free.el.crossOrigin = item.crossOrigin ?? null;
		free.el.preload = 'auto';
		free.el.src = item.url;
		free.state = state;
		free.index = index;
		return free;
	}

	/** Зарядить следующий клип (правило 5): файл уже в элементе пула, склейка — мгновенная. */
	private arm(state: string, index: number): void {
		if (this.slots.length) this.slotFor(state, index);
	}

	/** Начать клип сейчас: текущий освобождается (пауза), новый — с нуля. */
	private activate(state: string, index: number, frame: Frame): void {
		if (!this.slots.length) return;
		const slot = this.slotFor(state, index);
		if (!slot) return;
		if (this.current && this.current !== slot) {
			this.snapshot(this.current.el);
			this.current.el.pause();
		}
		this.current = slot;
		if (frame.offline) {
			void seekExact(slot.el, 0, frame.frameSec);
			return;
		}
		slot.el.currentTime = 0;
		void slot.el.play()?.catch?.(() => {});
	}

	async prepare(frame: Frame): Promise<void> {
		this.step(frame);
		const cur = this.playing;
		if (cur && this.current) {
			await seekExact(this.current.el, Math.min(frame.t - cur.startedAt, cur.duration), frame.frameSec);
			this.snapshot(this.current.el);
		}
	}

	private snapshot(el: HTMLVideoElement | undefined): void {
		if (!el || el.readyState < 2 || el.seeking || !(el.videoWidth > 0 && el.videoHeight > 0)) return;
		const w = el.videoWidth;
		const h = el.videoHeight;
		if (!this.hold) this.hold = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
		if (this.hold.width !== w) this.hold.width = w;
		if (this.hold.height !== h) this.hold.height = h;
		const hctx = this.hold.getContext('2d') as LayerContext2D | null;
		if (!hctx) return;
		hctx.drawImage(el, 0, 0, w, h);
		this.holdReady = true;
	}

	draw(ctx: LayerContext2D, frame: Frame): void {
		if (!this.props) return;
		const box = readBox(this.layer);
		if (!(box.w > 0 && box.h > 0)) return;
		this.step(frame);
		const el = this.current?.el;
		const live = !!el && el.readyState >= 2 && !el.seeking;
		const source: CanvasImageSource | null = live ? (el as HTMLVideoElement) : this.holdReady ? (this.hold as OffscreenCanvas | HTMLCanvasElement) : null;
		if (!source) return;
		const w = live && el ? el.videoWidth : (this.hold as OffscreenCanvas | HTMLCanvasElement).width;
		const h = live && el ? el.videoHeight : (this.hold as OffscreenCanvas | HTMLCanvasElement).height;
		const at = fitRect('contain', w, h, { x: 0, y: 0, w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)) });
		if (!at) return;
		const sw = Math.max(1, Math.round(box.w));
		const sh = Math.max(1, Math.round(box.h));
		if (!this.surface || this.surface.canvas.width !== sw || this.surface.canvas.height !== sh) this.surface = newSurface(sw, sh);
		const s = this.surface;
		s.ctx.setTransform(1, 0, 0, 1, 0, 0);
		s.ctx.globalAlpha = 1;
		s.ctx.globalCompositeOperation = 'source-over';
		s.ctx.clearRect(0, 0, sw, sh);
		s.ctx.drawImage(source, at.sx, at.sy, at.sw, at.sh, at.dx, at.dy, at.dw, at.dh);
		// Растушёвка: маска `destination-in` — прозрачный верх и низ (у стоящих клипов — своя).
		const state = this.playing?.state ?? this.props.base;
		const feather = this.props.featherByState?.[state] ?? this.props.feather;
		const topT = Math.min(1, Math.max(0, feather.top)) * sh;
		const botT = Math.min(1, Math.max(0, feather.bottom)) * sh;
		if (topT > 0 || botT > 0) {
			s.ctx.globalCompositeOperation = 'destination-in';
			// Маска по высоте: прозрачный верх → непрозрачный к `topT`, непрозрачный до `sh − botT` → прозрачный низ.
			const g = s.ctx.createLinearGradient(0, 0, 0, sh);
			const top = Math.min(1, topT / sh);
			const bot = Math.min(1, botT / sh);
			if (top + bot >= 1) {
				g.addColorStop(0, 'rgba(0,0,0,0)');
				g.addColorStop(0.5, 'rgba(0,0,0,1)');
				g.addColorStop(1, 'rgba(0,0,0,0)');
			} else {
				g.addColorStop(0, topT > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
				if (topT > 0) g.addColorStop(top, 'rgba(0,0,0,1)');
				if (botT > 0) g.addColorStop(1 - bot, 'rgba(0,0,0,1)');
				g.addColorStop(1, botT > 0 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)');
			}
			s.ctx.fillStyle = g;
			s.ctx.fillRect(0, 0, sw, sh);
			s.ctx.globalCompositeOperation = 'source-over';
		}
		ctx.drawImage(s.canvas, box.x, box.y);
	}

	dispose(): void {
		for (const s of this.slots) {
			s.el.pause();
			s.el.removeAttribute('src');
			s.el.load();
			s.el.remove();
		}
		this.slots = [];
		this.current = null;
		this.hold = null;
		this.holdReady = false;
	}
}
