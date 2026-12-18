// Окно эфира STREAM_WIN: подключение к Rust, подготовка сцены и кодировщика, такт.
//
// Порядок (design Д3, Д4):
// 1. `stream_window_attach(channel)` → настройки сцены и кодирования;
// 2. сцена (ролик, дорожка, three.js) и `VideoEncoder` готовы → `stream_window_state('ready')`;
// 3. каждый `Tick { n, audioFrom, audioCount, keyFrame }`: звук `[audioFrom, +audioCount)`
//    → `stream_push('audio')`; кадр `n` → отрисовка → `VideoFrame` → кодировщик → пакет →
//    `stream_push('video')`. Следующий такт Rust пришлёт, только когда пакет дошёл;
// 4. `Stop` → дописать кодировщик, отправить хвост. Окно закрывает Rust.
//
// Свои таймеры окна в счёт не идут (скрытый webview крутит их раз в секунду): всё по
// такту из Rust.
import { Channel } from '@tauri-apps/api/core';
import { commands } from '@/Utils/specta';
import type { StreamWinMsg, StreamWindowConfig, TickMsg } from '@/bindings';
import { createEncoder, type StreamEncoder } from './encoder';
import { createProtoScene, type ProtoScene } from './protoScene';
import { createPusher, toBase64, type Pusher } from './push';
import { describeError, hasFailed, installErrorTraps, reportError, reportInfo, reportReady } from './report';

interface Live {
	cfg: StreamWindowConfig;
	scene: ProtoScene;
	encoder: StreamEncoder;
	pusher: Pusher;
	/** Последние замеры для пакета видео этого такта. */
	lastRender: { n: number; renderMs: number; driftMs: number };
	stopped: boolean;
	ticks: number;
}

/** Такты обрабатываются строго по одному, даже если пришли подряд. */
let chain: Promise<void> = Promise.resolve();

function onTick(live: Live, tick: TickMsg): void {
	if (live.stopped || hasFailed()) return;
	live.ticks++;
	const { scene, encoder, pusher } = live;
	if (tick.audioCount > 0) {
		const pcm = scene.audio(tick.audioFrom, tick.audioCount);
		pusher.push('audio', new Uint8Array(pcm.buffer), { from: tick.audioFrom });
	}
	const r0 = performance.now();
	const { driftMs } = scene.render(tick.n);
	const renderMs = performance.now() - r0;
	live.lastRender = { n: tick.n, renderMs, driftMs };
	encoder.encode(scene.canvas, tick.n, tick.keyFrame);
}

async function onStop(live: Live, reason: string): Promise<void> {
	if (live.stopped) return;
	live.stopped = true;
	reportInfo(`стоп: ${reason}; тактов отрисовано ${live.ticks}`);
	try {
		await live.encoder.flush();
		await live.pusher.drain();
	} finally {
		live.encoder.close();
		live.scene.dispose();
	}
}

async function start(): Promise<void> {
	let live: Live | null = null;
	const channel = new Channel<StreamWinMsg>();
	channel.onmessage = (msg) => {
		const current = live;
		if (!current) return; // такты идут только после ready — сюда не попадём
		chain = chain
			.then(() => (msg.type === 'tick' ? onTick(current, msg) : onStop(current, msg.reason)))
			.catch((e) => reportError(`такт: ${describeError(e)}`));
	};

	const attached = await commands.streamWindowAttach(channel);
	if (attached.status === 'error') throw new Error(attached.error);
	const cfg = attached.data;
	if (cfg.scene !== 'proto') throw new Error(`сцена «${cfg.scene}» окну эфира пока неизвестна`);

	const scene = await createProtoScene(cfg, (m) => reportError(m));
	const pusher = createPusher();
	const holder: { live: Live | null } = { live: null };
	const encoder = await createEncoder(
		cfg,
		(p) => {
			const l = holder.live;
			const render = l && l.lastRender.n === p.n ? l.lastRender : null;
			pusher.push('video', p.data, {
				n: p.n,
				key: p.key,
				avccB64: p.avcc ? toBase64(p.avcc) : null,
				encMs: p.encMs,
				renderMs: render?.renderMs ?? null,
				videoDriftMs: render?.driftMs ?? null,
				videoSeeks: scene.follower.seeks(),
				videoStalls: scene.follower.stalls(),
			});
		},
		(m) => reportError(m),
	);
	live = { cfg, scene, encoder, pusher, lastRender: { n: -1, renderMs: 0, driftMs: 0 }, stopped: false, ticks: 0 };
	holder.live = live;

	document.addEventListener('visibilitychange', () => reportInfo(`visibilityState: ${document.visibilityState}`));
	await reportReady({
		encoder: encoder.info,
		scene: scene.info,
		visibilityState: document.visibilityState,
		devicePixelRatio: window.devicePixelRatio,
		userAgent: navigator.userAgent,
		hasToBase64: typeof (Uint8Array.prototype as { toBase64?: unknown }).toBase64 === 'function',
	});
}

export function startStreamWindow(): void {
	installErrorTraps();
	start().catch((e) => reportError(`подготовка окна эфира: ${describeError(e)}`));
}
