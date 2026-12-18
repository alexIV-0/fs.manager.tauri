// Тестовая сцена прототипа (design Д15, задача 1.2).
//
// three.js: вращающиеся объекты справа, тестовое видео 1080p текстурой слева, внизу —
// часы, номер такта и время потока. Звук: тон 1 кГц в обоих каналах + щелчок (10 мс,
// 3 кГц) в ЛЕВОМ канале раз в 10 с, в тот же такт — белая вспышка всего кадра. Звук
// видеослоя — его дорожка в PCM (Д5), со своим щелчком в ПРАВОМ канале и белым кадром в
// самом ролике (5 и 15 с ролика). По `proto.flv` скрипт замера
// (`scripts/stream-proto/run.mjs`) меряет рассинхрон обеих пар: щелчок ↔ вспышка.
//
// Раскладку кадра (`LAYOUT`) скрипт замера повторяет у себя — правка здесь = правка там.
import * as THREE from 'three';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { StreamWindowConfig } from '@/bindings';
import { createVideoFollower, type VideoFollower } from './videoFollow';

/** Прямоугольники кадра в пикселях (от левого верхнего угла). */
export const LAYOUT = {
	video: { x: 60, y: 120, w: 960, h: 540 },
	text: { x: 0, y: 900, w: 1920, h: 160 },
	/** Сюда не попадает ничего, кроме общей вспышки. */
	probeGlobal: { x: 1700, y: 20, w: 200, h: 100 },
	/** Середина видеослоя: светлеет от вспышки ролика (и от общей). */
	probeVideo: { x: 440, y: 290, w: 200, h: 200 },
} as const;

export const FLASH_EVERY_SEC = 10;
const TONE_HZ = 1000;
const TONE_AMP = 0.1;
const CLICK_HZ = 3000;
const CLICK_AMP = 0.8;
const CLICK_SEC = 0.01;
const VIDEO_VOLUME = 1.0;

type Rect = { x: number; y: number; w: number; h: number };

export interface ProtoScene {
	canvas: HTMLCanvasElement;
	info: Record<string, unknown>;
	follower: VideoFollower;
	/** Нарисовать такт `n`; расхождение `<video>` с тактом — в мс. */
	render(n: number): { driftMs: number };
	/** Звук `[from, from + count)`: s16 стерео перемежённый, 44,1 кГц. */
	audio(from: number, count: number): Int16Array;
	dispose(): void;
}

/** Мягкий ограничитель: до 0,9 — как есть, выше — плавно к 1. */
function softLimit(x: number): number {
	const a = Math.abs(x);
	if (a <= 0.9) return x;
	return Math.sign(x) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
}

function pad(n: number, w = 2): string {
	return String(Math.floor(n)).padStart(w, '0');
}

function clock(d: Date): string {
	return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function streamTime(sec: number): string {
	const h = Math.floor(sec / 3600);
	const m = Math.floor((sec % 3600) / 60);
	const s = sec % 60;
	return `${pad(h)}:${pad(m)}:${s.toFixed(3).padStart(6, '0')}`;
}

async function loadVideo(path: string): Promise<HTMLVideoElement> {
	const video = document.createElement('video');
	video.crossOrigin = 'anonymous'; // иначе WebGL не возьмёт кадр с asset://
	video.muted = true;
	video.loop = true;
	video.playsInline = true;
	video.preload = 'auto';
	// В DOM и обычного размера: «невидимый» ролик WebKit вправе поставить на паузу.
	// Сам кадр закрыт холстом сцены.
	video.style.cssText = 'position:fixed;left:0;top:0;width:960px;height:540px;z-index:0';
	video.src = convertFileSrc(path);
	document.body.appendChild(video);
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('тестовое видео не загрузилось за 30 с')), 30_000);
		video.addEventListener('loadeddata', () => (clearTimeout(timer), resolve()), { once: true });
		video.addEventListener(
			'error',
			() => (clearTimeout(timer), reject(new Error(`тестовое видео: ${video.error?.message ?? 'ошибка'}`))),
			{ once: true },
		);
	});
	await video.play();
	return video;
}

async function loadPcm(path: string, samples: number): Promise<Int16Array> {
	const res = await fetch(convertFileSrc(path));
	if (!res.ok) throw new Error(`дорожка видео (PCM): HTTP ${res.status}`);
	const pcm = new Int16Array(await res.arrayBuffer());
	if (pcm.length < samples * 2) throw new Error(`дорожка видео: ${pcm.length / 2} сэмплов вместо ${samples}`);
	return pcm;
}

export async function createProtoScene(cfg: StreamWindowConfig, onFatal: (message: string) => void): Promise<ProtoScene> {
	const tv = cfg.testVideo;
	if (!tv) throw new Error('сцене proto нужен тестовый ролик (testVideo)');
	const { width: W, height: H, fps, audioRate: rate } = cfg;
	const loopSec = tv.pcmSamples / rate;

	const [video, videoPcm] = await Promise.all([loadVideo(tv.videoPath), loadPcm(tv.pcmPath, tv.pcmSamples)]);
	const follower = createVideoFollower(video, fps, loopSec);

	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:1';
	document.body.appendChild(canvas);
	canvas.addEventListener('webglcontextlost', () => onFatal('потерян контекст WebGL'));

	// preserveDrawingBuffer: кадр снимается в VideoFrame сразу после отрисовки, но окно
	// скрыто и не композитится — пусть буфер точно не очищается раньше.
	const renderer = new THREE.WebGLRenderer({
		canvas,
		antialias: true,
		preserveDrawingBuffer: true,
		powerPreference: 'high-performance',
	});
	renderer.setPixelRatio(1);
	renderer.setSize(W, H, false);
	renderer.autoClear = false;
	renderer.setClearColor(0x101418, 1);

	// ── 3D: вращающиеся объекты справа
	const scene3d = new THREE.Scene();
	const persp = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
	persp.position.set(0, 0, 10);
	scene3d.add(new THREE.AmbientLight(0xffffff, 0.5));
	const sun = new THREE.DirectionalLight(0xffffff, 2.2);
	sun.position.set(5, 6, 8);
	scene3d.add(sun);
	const knot = new THREE.Mesh(
		new THREE.TorusKnotGeometry(1.2, 0.35, 220, 32),
		new THREE.MeshStandardMaterial({ color: 0x3fa7ff, metalness: 0.35, roughness: 0.35 }),
	);
	knot.position.set(4.3, 0.3, 0);
	scene3d.add(knot);
	const cubeColors = [0xff6b6b, 0xffd166, 0x06d6a0];
	const cubes = cubeColors.map((color) => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
		scene3d.add(m);
		return m;
	});

	// ── 2D поверх: видео, текст, вспышка (ортокамера в пикселях, y вверх)
	const scene2d = new THREE.Scene();
	const ortho = new THREE.OrthographicCamera(0, W, H, 0, 0.1, 100);
	ortho.position.z = 10;
	const rectMesh = (r: Rect, material: THREE.Material, z: number) => {
		const m = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.h), material);
		m.position.set(r.x + r.w / 2, H - (r.y + r.h / 2), z);
		scene2d.add(m);
		return m;
	};
	const videoTex = new THREE.Texture(video);
	videoTex.colorSpace = THREE.SRGBColorSpace;
	videoTex.minFilter = THREE.LinearFilter;
	videoTex.magFilter = THREE.LinearFilter;
	videoTex.generateMipmaps = false;
	rectMesh(LAYOUT.video, new THREE.MeshBasicMaterial({ map: videoTex, toneMapped: false }), 0);

	const textCanvas = document.createElement('canvas');
	textCanvas.width = LAYOUT.text.w;
	textCanvas.height = LAYOUT.text.h;
	const tctx = textCanvas.getContext('2d');
	if (!tctx) throw new Error('нет Canvas 2D для текста');
	const textTex = new THREE.CanvasTexture(textCanvas);
	textTex.colorSpace = THREE.SRGBColorSpace;
	textTex.generateMipmaps = false;
	textTex.minFilter = THREE.LinearFilter;
	rectMesh(LAYOUT.text, new THREE.MeshBasicMaterial({ map: textTex, toneMapped: false }), 0);

	const flash = rectMesh({ x: 0, y: 0, w: W, h: H }, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 1);
	flash.visible = false;

	const drawText = (n: number, t: number, driftMs: number) => {
		tctx.fillStyle = '#0b0e12';
		tctx.fillRect(0, 0, textCanvas.width, textCanvas.height);
		tctx.fillStyle = '#ffffff';
		tctx.font = '600 64px Menlo, Monaco, monospace';
		tctx.textBaseline = 'top';
		tctx.fillText(`${clock(new Date())}   такт ${n}   поток ${streamTime(t)}`, 40, 18);
		tctx.fillStyle = '#9fb3c8';
		tctx.font = '36px Menlo, Monaco, monospace';
		tctx.fillText(
			`видео ${video.currentTime.toFixed(3)} с · расхождение ${driftMs.toFixed(0)} мс · перемоток ${follower.seeks()}`,
			40,
			104,
		);
	};

	const flashEvery = FLASH_EVERY_SEC * fps;
	const clickEvery = FLASH_EVERY_SEC * rate;
	const clickLen = Math.round(CLICK_SEC * rate);
	const TAU = Math.PI * 2;

	const gl = renderer.getContext();
	const dbg = gl.getExtension('WEBGL_debug_renderer_info');

	return {
		canvas,
		follower,
		info: {
			webgl: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
			videoDuration: video.duration,
			loopSec,
			layout: LAYOUT,
			flashEverySec: FLASH_EVERY_SEC,
		},
		render(n) {
			const t = n / fps;
			const driftMs = follower.follow(n);
			if (follower.hasFrame()) videoTex.needsUpdate = true;

			knot.rotation.set(t * 0.7, t * 1.1, 0);
			cubes.forEach((c, i) => {
				const a = t * 0.8 + (i * TAU) / cubes.length;
				c.position.set(4.3 + 2.4 * Math.cos(a), -0.2, 2.4 * Math.sin(a));
				c.rotation.set(t * (1 + i * 0.3), t * (0.7 + i * 0.2), 0);
			});
			drawText(n, t, driftMs);
			textTex.needsUpdate = true;
			flash.visible = n % flashEvery === 0;

			renderer.clear();
			renderer.render(scene3d, persp);
			renderer.clearDepth();
			renderer.render(scene2d, ortho);
			return { driftMs };
		},
		audio(from, count) {
			const out = new Int16Array(count * 2);
			const pcmLen = tv.pcmSamples;
			for (let i = 0; i < count; i++) {
				const s = from + i;
				// Фаза — от целого номера сэмпла: за часы эфира ошибка не копится.
				const tone = TONE_AMP * Math.sin((TAU * ((s * TONE_HZ) % rate)) / rate);
				const click = s % clickEvery < clickLen ? CLICK_AMP * Math.sin((TAU * ((s * CLICK_HZ) % rate)) / rate) : 0;
				const vi = (s % pcmLen) * 2;
				const vl = (videoPcm[vi] / 32768) * VIDEO_VOLUME;
				const vr = (videoPcm[vi + 1] / 32768) * VIDEO_VOLUME;
				out[i * 2] = Math.round(softLimit(tone + click + vl) * 32767);
				out[i * 2 + 1] = Math.round(softLimit(tone + vr) * 32767);
			}
			return out;
		},
		dispose() {
			renderer.dispose();
			video.pause();
			video.removeAttribute('src');
			video.load();
		},
	};
}
