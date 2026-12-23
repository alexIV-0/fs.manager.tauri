// 3D-движок мира (design Д2, Д5, Д6, Д16): сборка `World3DV1` на three.js в своём холсте WebGL2
// (`OffscreenCanvas`, нет — холст вне документа) и перенос кадра в 2D хозяина
// (`transferToImageBitmap` → `drawImage`). Камера ¾ с покачиванием и следованием
// (`camera-rig.ts`), свет, отражения `RoomEnvironment`, ACES, пол с сеткой и свечением под
// объектом, туман, свечение (bloom) и MSAA в цели композитора, уровни качества, объекты из реестра.
//
// Время — только из входа (`time`, `now`): ни `performance.now`, ни `Date.now`, ни случайных чисел.
// Живой режим (`now` > 0) сглаживает высоту взгляда по `now` (как образец); ролик — без
// накопления, кадр — функция входа.
//
// Потеря контекста: кадр — последний удачный, предупреждение раз в минуту, после восстановления
// ресурсы пересобираются; три потери за 10 минут — отказ с сообщением.
//
// Прозрачность (design «Прозрачность и пол»): холст с альфой, очистка — прозрачная, материалы мира —
// с умноженной альфой (`premultipliedAlpha`), композитор (свечение, выход) альфу сохраняет. Пол — своей
// непрозрачностью (`floor.opacity`), сетка и свечение под объектом — своей.
//
// Туман (design «Туман: растворять», `fog.fade`): «Растворять» (умолчание) — при любом фоне (цвет, пятно,
// прозрачный) дальние объекты теряют непрозрачность (`FOG_FADE`: альфа × (1 − коэффициент тумана)), и сквозь
// них виден фон хозяина или слои сцены ниже; выход композитора при этом выводит частичную альфу по цвету
// покрытия (`output.ts`). «Цветом» — тривиальный туман three.js: дальние объекты красятся цветом тумана,
// выход — формула `OutputPass`, вид и числа прежние.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { cameraPose, dampTo, lookHeight } from '../camera-rig';
import { fogModeOf } from '../normalize';
import type { Vec3, World3DLightV1, World3DObjectV1, World3DV1 } from '../types';
import { WorldOutputPass } from './output';
import { OBJECT_TYPES, type WorldObject3d } from './registry';
import { drawFloorTexture, glowTexture, textureCanvas } from './textures';

export type World3dLog = (level: 'debug' | 'info' | 'warn' | 'error', text: string) => void;

export type World3dRenderInput = {
	world: World3DV1;
	/** Модели кадра по id объекта (у `chart` — `ChartObjectModel`). */
	models: Readonly<Record<string, unknown>>;
	/** Секунды для покачивания: ролик — `t`, живой — часы. */
	time: number;
	/** Часы живого режима, мс; ≤ 0 — без сглаживания (ролик). */
	now: number;
	/** Размер кадра 3D, пиксели. */
	width: number;
	height: number;
	/**
	 * «Держать в кадре» (`camera.keepInFrame`): точка части (локально у объекта-цели) должна стоять
	 * по x на `x` пикселях кадра 3D. Нет — камера не сдвигается.
	 */
	keep?: { local: Vec3; x: number };
};

export type World3dImage = ImageBitmap | OffscreenCanvas | HTMLCanvasElement;

export type World3dFrame =
	| { ok: true; image: World3dImage; calls: number; triangles: number; /** Живой режим: кадр скопирован про запас (показывается при потере контекста) — время копии, мс; копии не было — поля нет. */ copyMs?: number }
	| { ok: false; message: string };

export interface World3d {
	/** Нарисовать кадр мира. Картинка принадлежит движку: рисовать сразу, не закрывать. */
	render(input: World3dRenderInput): World3dFrame;
	/** Точка (локально у объекта; без объекта — мир) → пиксели кадра 3D и глубина; за камерой — null. */
	project(objectId: string | null, local: Vec3): { x: number; y: number; z: number } | null;
	/** Прямоугольник проекции объекта (пиксели кадра 3D); не виден — null. */
	objectRect(objectId: string): { x: number; y: number; w: number; h: number } | null;
	dispose(): void;
}

/** Сглаживание высоты взгляда в живом режиме (образец: 1/с). */
const FOLLOW_RATE = 1.0;
const LOSS_WINDOW_MS = 10 * 60_000;
const LOSS_LIMIT = 3;
/** Живой режим: запасной кадр (на потерю контекста) обновляется не чаще раза в столько мс. */
const COPY_EVERY_MS = 1_000;

type Surface = {
	canvas: OffscreenCanvas | HTMLCanvasElement;
	renderer: THREE.WebGLRenderer;
};

function createSurface(): Surface {
	let canvas: OffscreenCanvas | HTMLCanvasElement;
	if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(16, 16);
	else if (typeof document !== 'undefined') canvas = document.createElement('canvas');
	else throw new Error('нет холста (OffscreenCanvas)');
	const attrs: WebGLContextAttributes = { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance', depth: true, stencil: false };
	const gl = (canvas as OffscreenCanvas).getContext('webgl2', attrs) as WebGL2RenderingContext | null;
	if (!gl) throw new Error('нет WebGL2');
	const renderer = new THREE.WebGLRenderer({ canvas: canvas as HTMLCanvasElement, context: gl, alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
	renderer.setPixelRatio(1);
	renderer.setClearColor(0x000000, 0);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.info.autoReset = false;
	return { canvas, renderer };
}

const euler = new THREE.Euler();
const DEG = Math.PI / 180;

/** Туман «до прозрачности»: тот же коэффициент, что у three.js, но гасит альфу, а не красит цвет. */
const FOG_FADE = `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.a *= 1.0 - fogFactor;
#endif
`;

export function createWorld3d(opts: { log: World3dLog }): World3d {
	const log = opts.log;
	let surface: Surface | null = null;
	let failed: string | null = null;
	let disposed = false;

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 200);
	const lightGroup = new THREE.Group();
	scene.add(lightGroup);

	// Пол образца: плоскость 100 × 50 с сеткой, свечение под объектом — пятно 9 × 9 сложением.
	const floorTex = textureCanvas(1024);
	const floorMap = floorTex ? new THREE.CanvasTexture(floorTex.canvas as HTMLCanvasElement) : null;
	if (floorMap) {
		floorMap.colorSpace = THREE.SRGBColorSpace;
		floorMap.wrapS = floorMap.wrapT = THREE.RepeatWrapping;
		floorMap.anisotropy = 8;
	}
	const floorGeo = new THREE.PlaneGeometry(100, 50);
	const floorMat = new THREE.MeshBasicMaterial({ map: floorMap, color: floorMap ? 0xffffff : 0x05070b });
	const floor = new THREE.Mesh(floorGeo, floorMat);
	floor.rotation.x = -Math.PI / 2;
	floor.position.set(-20, 0, 0);
	scene.add(floor);
	const glowMap = glowTexture();
	const glowGeo = new THREE.PlaneGeometry(9, 9);
	const glowMat = new THREE.MeshBasicMaterial({ map: glowMap, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
	// Пятно — свет, а не покрытие: аддитивное смешивание three.js прибавляет и альфу (SRC_ALPHA, ONE / ONE, ONE),
	// и пятно под живой свечью повышало бы прозрачность пола под ним — на светлом фоне выглядело тёмным. Здесь
	// прибавляется только цвет, альфа пикселя остаётся альфой поверхностей под пятном.
	glowMat.blending = THREE.CustomBlending;
	glowMat.blendEquation = THREE.AddEquation;
	glowMat.blendSrc = THREE.SrcAlphaFactor;
	glowMat.blendDst = THREE.OneFactor;
	glowMat.blendEquationAlpha = THREE.AddEquation;
	glowMat.blendSrcAlpha = THREE.ZeroFactor;
	glowMat.blendDstAlpha = THREE.OneFactor;
	const glow = new THREE.Mesh(glowGeo, glowMat);
	glow.rotation.x = -Math.PI / 2;
	glow.position.y = 0.01;
	scene.add(glow);

	const objects = new Map<string, { type: string; obj: WorldObject3d; key: string }>();

	// Обработка кадра: цель композитора с MSAA, свечение, выход (тонмаппинг и sRGB).
	let composer: EffectComposer | null = null;
	let bloom: UnrealBloomPass | null = null;
	/** Выход композитора: в режиме растворения выводит частичную альфу по цвету покрытия (`output.ts`). */
	let output: WorldOutputPass | null = null;
	let composerSamples = -1;
	let bloomScale = 1;
	let envTexture: THREE.Texture | null = null;
	let envDirty = true;

	let world: World3DV1 | null = null;
	const keys = { lights: '', floor: '', fog: '' };
	let size = { w: 0, h: 0 };
	let lastImage: ImageBitmap | null = null;
	/**
	 * Запасной кадр вне контекста WebGL — на случай потери контекста: карта из `transferToImageBitmap()` (и холст без
	 * OffscreenCanvas) пустеет вместе с контекстом, а 2D-копия живёт. Только живой режим (`input.now`): в ролике
	 * замороженный кадр чужого `t` был бы неверным кадром фильма — там честный отказ.
	 */
	let lastCopy: OffscreenCanvas | HTMLCanvasElement | null = null;
	let copyCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
	/** `input.now` последней копии, мс. */
	let copyAt = -1;
	let lost = false;
	const losses: number[] = [];
	let lastClock = 0;
	let warnedAt = -Infinity;
	let follow: { y: number; at: number } | null = null;
	/** Туман «Растворять» (`fog.fade`, любой фон): гасит альфу (`FOG_FADE`), а не красит цветом тумана. */
	let fogFade = false;
	/**
	 * Растворение включено (туман «Растворять» и виден): материалы с туманом — прозрачные, с обычным
	 * смешиванием (умноженная альфа): сквозь полупрозрачную свечу видно пол за ней, а не фон хозяина.
	 * Без смешивания пиксель свечи был бы «цвет × альфа» поверх чистого фона — на светлом фоне свеча
	 * светлее затуманенного пола вокруг («светлые дыры»). Глубина пишется: свеча за свечой не просвечивает.
	 */
	let fading = false;
	/** Прежняя непрозрачность материала — возвращается, когда растворение выключено. */
	const wasTransparent = new Map<THREE.Material, boolean>();
	const patched = new Set<THREE.Material>();

	/** Материалы мира: умноженная альфа и туман по режиму фона (программа шейдера — своя на режим). */
	function patchMaterials() {
		scene.traverse((node) => {
			const mesh = node as THREE.Mesh;
			if (!mesh.isMesh) return;
			for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
				if (patched.has(m)) continue;
				patched.add(m);
				m.premultipliedAlpha = true;
				// Правка шейдера объекта (например, билборд ореола пламени, add-chart-3d 4а.3) сохраняется: своя правка — после неё.
				const before = m.onBeforeCompile.bind(m);
				const keyBefore = m.customProgramCacheKey();
				m.onBeforeCompile = (shader, renderer) => {
					before(shader, renderer);
					if (fogFade) shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', FOG_FADE);
				};
				m.customProgramCacheKey = () => (fogFade ? 'w3d-fog-fade' : 'w3d') + keyBefore;
				m.needsUpdate = true;
				// `fog` есть у материалов мешей, в базовом типе three.js его нет.
				if ((m as { fog?: boolean }).fog) wasTransparent.set(m, m.transparent);
			}
		});
		applyFading();
	}

	/** Растворение: материалы с туманом — прозрачные; выключено — прежняя непрозрачность. */
	function applyFading() {
		for (const [m, was] of wasTransparent) {
			const want = fading ? true : was;
			if (m.transparent === want) continue;
			m.transparent = want;
			m.needsUpdate = true;
		}
	}

	const qualityOf = (w: World3DV1) => w.quality;
	const msaaOf = (w: World3DV1) => (w.quality === 'low' ? 0 : w.quality === 'medium' ? Math.min(2, w.post.msaa) : w.post.msaa);

	/**
	 * Освободить композитор вместе с проходами (ревизия 2026-12-23): `EffectComposer.dispose()` three.js освобождает
	 * только свои цели и проход копирования — цели и материалы свечения (`UnrealBloomPass`), выхода и прохода сцены
	 * остались бы в памяти GPU на каждую смену качества или MSAA.
	 */
	function disposeComposer() {
		if (!composer) return;
		for (const pass of composer.passes) pass.dispose();
		composer.dispose();
		composer = null;
		bloom = null;
		output = null;
	}

	function buildComposer(s: Surface, samples: number) {
		disposeComposer();
		const rt = new THREE.WebGLRenderTarget(Math.max(1, size.w), Math.max(1, size.h), { samples, type: THREE.HalfFloatType });
		composer = new EffectComposer(s.renderer, rt);
		composer.setPixelRatio(1);
		composer.addPass(new RenderPass(scene, camera));
		bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, size.w), Math.max(1, size.h)), 0.6, 0.55, 0.8);
		// Свет свечения — не покрытие: three.js складывает свечение с кадром и по цвету, и по альфе (ONE, ONE), и
		// ореол вокруг яркой свечи получал бы альфу — считался бы покрытием: поверх прозрачного фона затемнял слой
		// сцены ниже и подпадал под 2D-наложения слоя (`source-atop`). Здесь свечение добавляется только к цвету,
		// альфа кадра остаётся альфой поверхностей. Для непрозрачного фона вид тот же.
		const bloomBlend = bloom.blendMaterial;
		bloomBlend.blending = THREE.CustomBlending;
		bloomBlend.blendEquation = THREE.AddEquation;
		bloomBlend.blendSrc = THREE.OneFactor;
		bloomBlend.blendDst = THREE.OneFactor;
		bloomBlend.blendEquationAlpha = THREE.AddEquation;
		bloomBlend.blendSrcAlpha = THREE.ZeroFactor;
		bloomBlend.blendDstAlpha = THREE.OneFactor;
		bloomBlend.needsUpdate = true;
		// Среднее и низкое качество — свечение в половину разрешения.
		const setSize = bloom.setSize.bind(bloom);
		bloom.setSize = (w: number, h: number) => setSize(Math.max(1, Math.round(w * bloomScale)), Math.max(1, Math.round(h * bloomScale)));
		composer.addPass(bloom);
		output = new WorldOutputPass();
		composer.addPass(output);
		composer.setSize(Math.max(1, size.w), Math.max(1, size.h));
		composerSamples = samples;
	}

	function ensureSurface(): Surface | null {
		if (surface || failed) return surface;
		try {
			surface = createSurface();
		} catch (e) {
			failed = `3D недоступен: ${e instanceof Error ? e.message : String(e)}`;
			log('warn', failed);
			return null;
		}
		const canvas = surface.canvas as HTMLCanvasElement;
		canvas.addEventListener('webglcontextlost', (event: Event) => {
			// Закрытый мир сам теряет контекст (`forceContextLoss`) — это не потеря.
			if (disposed) return;
			event.preventDefault();
			lost = true;
			losses.push(lastClock);
			while (losses.length && lastClock - losses[0] > LOSS_WINDOW_MS) losses.shift();
			if (losses.length >= LOSS_LIMIT) failed = '3D недоступен: контекст WebGL терялся трижды за 10 минут';
			if (lastClock - warnedAt > 60_000 || warnedAt === -Infinity) {
				warnedAt = lastClock;
				log('warn', lastCopy ? '3D: контекст WebGL потерян — показываю последний кадр, жду восстановления' : '3D: контекст WebGL потерян — жду восстановления');
			}
		});
		canvas.addEventListener('webglcontextrestored', () => {
			if (disposed) return;
			lost = false;
			envDirty = true;
			composerSamples = -1;
			log('info', '3D: контекст WebGL восстановлен');
		});
		return surface;
	}

	function makeLight(l: World3DLightV1): THREE.Light {
		const color = new THREE.Color(l.color);
		let light: THREE.Light;
		if (l.kind === 'hemisphere') light = new THREE.HemisphereLight(color, new THREE.Color(l.groundColor ?? '#000000'), l.intensity);
		else if (l.kind === 'ambient') light = new THREE.AmbientLight(color, l.intensity);
		else if (l.kind === 'point') light = new THREE.PointLight(color, l.intensity, 0, 2);
		else light = new THREE.DirectionalLight(color, l.intensity);
		if (l.position) light.position.set(...l.position);
		light.name = l.id;
		return light;
	}

	function applyWorld(next: World3DV1, s: Surface) {
		const lightsKey = JSON.stringify(next.lights);
		if (lightsKey !== keys.lights) {
			keys.lights = lightsKey;
			for (const child of [...lightGroup.children]) {
				lightGroup.remove(child);
				(child as THREE.Light).dispose?.();
			}
			for (const l of next.lights) lightGroup.add(makeLight(l));
		}

		// Отражения: низкое качество — без них.
		const reflect = next.environment.reflections === 'room' && qualityOf(next) !== 'low';
		if (reflect && (envDirty || !envTexture)) {
			envTexture?.dispose();
			const pmrem = new THREE.PMREMGenerator(s.renderer);
			const room = new RoomEnvironment();
			envTexture = pmrem.fromScene(room, 0.04).texture;
			room.dispose?.();
			pmrem.dispose();
			envDirty = false;
		}
		scene.environment = reflect ? envTexture : null;
		scene.environmentIntensity = next.environment.intensity;
		s.renderer.toneMapping = next.environment.toneMapping === 'aces' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
		s.renderer.toneMappingExposure = next.environment.exposure;

		const f = next.floor;
		const floorKey = JSON.stringify([f.color, f.opacity, f.grid, f.gridColor, f.gridOpacity]);
		if (floorKey !== keys.floor && floorTex && floorMap) {
			keys.floor = floorKey;
			drawFloorTexture(floorTex.ctx, 1024, f);
			floorMap.needsUpdate = true;
		}
		if (!floorMap) floorMat.color.set(f.color);
		// Пол с прозрачностью — прозрачный материал (рисуется после свечей, глубину свечей не портит).
		const floorClear = f.opacity < 1 || (f.grid && !floorMap);
		if (floorMat.transparent !== floorClear) {
			floorMat.transparent = floorClear;
			floorMat.needsUpdate = true;
		}
		if (!floorMap) floorMat.opacity = f.opacity;
		floorMap?.repeat.set(f.repeat[0], f.repeat[1]);
		floor.visible = f.visible;

		const fogKey = JSON.stringify(next.fog);
		if (fogKey !== keys.fog) {
			keys.fog = fogKey;
			scene.fog = next.fog.visible ? new THREE.Fog(new THREE.Color(next.fog.color), next.fog.near, next.fog.far) : null;
		}

		const nextScale = qualityOf(next) === 'high' ? 1 : 0.5;
		const samples = msaaOf(next);
		if (samples !== composerSamples || nextScale !== bloomScale || !composer) {
			bloomScale = nextScale;
			buildComposer(s, samples);
		}
		if (bloom) {
			bloom.enabled = next.post.bloom.enabled;
			bloom.strength = next.post.bloom.strength;
			bloom.radius = next.post.bloom.radius;
			bloom.threshold = next.post.bloom.threshold;
		}

		// Объекты по id: новый — создать, тип сменился — пересоздать, пропал — убрать.
		const seen = new Set<string>();
		for (const o of next.objects) {
			const factory = OBJECT_TYPES[o.type];
			if (!factory) continue;
			seen.add(o.id);
			let entry = objects.get(o.id);
			if (entry && entry.type !== o.type) {
				scene.remove(entry.obj.group);
				entry.obj.dispose();
				entry = undefined;
			}
			if (!entry) {
				entry = { type: o.type, obj: factory(), key: '' };
				entry.obj.group.name = o.id;
				scene.add(entry.obj.group);
				objects.set(o.id, entry);
			}
			const key = JSON.stringify(o);
			if (key !== entry.key) {
				entry.key = key;
				entry.obj.update(o);
				placeObject(entry.obj.group, o);
			}
		}
		for (const [id, entry] of objects) {
			if (seen.has(id)) continue;
			scene.remove(entry.obj.group);
			entry.obj.dispose();
			objects.delete(id);
		}

		// Туман: «Растворять» — при любом фоне гасит альфу (мир без поля — тоже); «Цветом» — в цвет тумана, как у образца.
		const fade = fogModeOf(next.fog) === 'fade';
		patchMaterials();
		if (output) output.fade = fade;
		if (fade !== fogFade) {
			fogFade = fade;
			for (const m of patched) m.needsUpdate = true;
		}
		const on = fade && next.fog.visible;
		if (on !== fading) {
			fading = on;
			applyFading();
		}
	}

	function placeObject(group: THREE.Group, o: World3DObjectV1) {
		const t = o.transform;
		group.position.set(...t.position);
		euler.set(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG);
		group.rotation.copy(euler);
		if (Array.isArray(t.scale)) group.scale.set(...t.scale);
		else group.scale.setScalar(t.scale);
		group.visible = o.visible;
	}

	const tmp = new THREE.Vector3();
	const toWorld = (id: string | null, local: Vec3): THREE.Vector3 => {
		tmp.set(local[0], local[1], local[2]);
		const entry = id ? objects.get(id) : undefined;
		if (entry) {
			entry.obj.group.updateMatrixWorld();
			tmp.applyMatrix4(entry.obj.group.matrixWorld);
		}
		return tmp;
	};

	function projectWorld(p: THREE.Vector3): { x: number; y: number; z: number } | null {
		const v = p.clone().applyMatrix4(camera.matrixWorldInverse);
		if (v.z > -camera.near) return null;
		v.applyMatrix4(camera.projectionMatrix);
		return { x: (v.x * 0.5 + 0.5) * size.w, y: (-v.y * 0.5 + 0.5) * size.h, z: v.z };
	}

	function setCamera(next: World3DV1, input: World3dRenderInput) {
		const cam = next.camera;
		const targetId = cam.target.object && objects.has(cam.target.object) ? cam.target.object : null;
		const entry = targetId ? objects.get(targetId)! : null;
		let target: Vec3 = cam.target.point ? [...cam.target.point] : [0, 0, 0];
		let restY = target[1];
		if (entry) {
			const local = entry.obj.target(cam.target.part) ?? [0, 0, 0];
			const w = toWorld(targetId, local);
			target = [w.x, w.y, w.z];
			restY = toWorld(targetId, [local[0], entry.obj.restY(), local[2]]).y;
		}
		// Живой режим: высота взгляда догоняет цель (образец — 1/с); ролик — сразу.
		let lookY: number | undefined;
		if (input.now > 0 && Number.isFinite(input.now)) {
			const want = lookHeight(cam, target[1], restY);
			const y = follow ? dampTo(follow.y, want, FOLLOW_RATE, input.now - follow.at) : want;
			follow = { y, at: input.now };
			lookY = y;
		} else follow = null;

		camera.aspect = size.w > 0 && size.h > 0 ? size.w / size.h : 16 / 9;
		const place = (fit: number) => {
			// «Шторм» рынка у объекта-цели — покачивание сильнее (`swayStorm`, add-chart-3d 6.2); 0 — поза прежняя.
			const pose = cameraPose(cam, target, restY, input.time, { fit, lookY, storm: entry ? (entry.obj.swayStorm?.() ?? 0) : 0 });
			camera.fov = pose.fov;
			camera.position.set(...pose.position);
			camera.lookAt(pose.look[0], pose.look[1], pose.look[2]);
			camera.updateProjectionMatrix();
			camera.updateMatrixWorld();
		};
		// «Держать в кадре»: сдвиг вдоль ленты, при котором точка части стоит на нужном x
		// (как `camFit` образца, но решением на каждый кадр, без накопления), в пределах −1,5…3.
		let fit = 0;
		place(fit);
		if (input.keep && targetId && cam.keepInFrame?.length) {
			const keep = input.keep;
			const xAt = (f: number) => {
				place(f);
				const p = projectWorld(toWorld(targetId, keep.local).clone());
				return p ? p.x - keep.x : null;
			};
			let a = 0;
			let fa = xAt(a);
			let b = 0.5;
			let fb = xAt(b);
			for (let i = 0; i < 6 && fa !== null && fb !== null && Math.abs(fb) > 0.25 && fb !== fa; i++) {
				const c = Math.min(3, Math.max(-1.5, b - (fb * (b - a)) / (fb - fa)));
				a = b;
				fa = fb;
				b = c;
				fb = xAt(b);
			}
			fit = fb !== null ? b : 0;
			place(fit);
		}
	}

	function placeGlow(next: World3DV1) {
		glowMat.opacity = 0;
		const under = next.floor.glowUnder;
		if (!under || !next.floor.visible) return;
		const entry = objects.get(under);
		const at = entry?.obj.glowAt();
		if (!entry || !at || !entry.obj.group.visible) return;
		const w = toWorld(under, at.local);
		glow.position.set(w.x, 0.01, w.z);
		glowMat.color.set(at.color);
		glowMat.opacity = next.floor.glow * at.amount;
	}

	/**
	 * Запасной кадр (живой режим): 2D-копия того же размера вне контекста WebGL. Возвращает время копии, мс (для
	 * стендов); `null` — часов нет либо 2D-контекст не создан (тогда копии нет). Копия восьмибитная с умноженной альфой:
	 * свет свечения над прозрачными местами (цвет без альфы) в ней не сохраняется — для замороженного кадра неважно.
	 */
	function keepFrame(source: CanvasImageSource, w: number, h: number): number | null {
		const t0 = typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : null;
		if (!lastCopy || lastCopy.width !== w || lastCopy.height !== h) {
			if (typeof OffscreenCanvas !== 'undefined') lastCopy = new OffscreenCanvas(w, h);
			else if (typeof document !== 'undefined') {
				lastCopy = document.createElement('canvas');
				lastCopy.width = w;
				lastCopy.height = h;
			} else lastCopy = null;
			copyCtx = (lastCopy?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null) ?? null;
		}
		const ctx = copyCtx;
		if (!lastCopy || !ctx) {
			lastCopy = null;
			copyCtx = null;
			return null;
		}
		ctx.clearRect(0, 0, w, h);
		ctx.drawImage(source, 0, 0);
		return t0 === null ? null : globalThis.performance.now() - t0;
	}

	return {
		render(input) {
			if (disposed) return { ok: false, message: '3D: мир закрыт' };
			if (input.now > 0) lastClock = input.now;
			const s = ensureSurface();
			if (failed || !s) return { ok: false, message: failed ?? '3D недоступен' };
			if (lost) {
				// Пока контекст потерян — запасная копия того же размера (старый кадр на новый размер не растягивается);
				// копии нет (ролик, потеря до первой копии) — честный отказ.
				const fw = Math.max(1, Math.round(input.width));
				const fh = Math.max(1, Math.round(input.height));
				if (lastCopy && lastCopy.width === fw && lastCopy.height === fh) return { ok: true, image: lastCopy, calls: 0, triangles: 0 };
				return { ok: false, message: '3D: контекст WebGL потерян — восстанавливается' };
			}
			const w = Math.max(1, Math.round(input.width));
			const h = Math.max(1, Math.round(input.height));
			let changed = false;
			if (w !== size.w || h !== size.h) {
				size = { w, h };
				s.renderer.setSize(w, h, false);
				composer?.setSize(w, h);
				changed = true;
			}
			if (input.world !== world) {
				world = input.world;
				applyWorld(world, s);
				changed = true;
			} else if (envDirty || composerSamples < 0) {
				applyWorld(world, s);
				changed = true;
			}
			// Живой режим: запасной кадр — первый, после смены мира или размера и дальше не чаще раза в COPY_EVERY_MS.
			const live = input.now > 0 && Number.isFinite(input.now);
			const copy = live && (!lastCopy || lastCopy.width !== w || lastCopy.height !== h || changed || input.now < copyAt || input.now - copyAt >= COPY_EVERY_MS);
			if (copy) copyAt = input.now;

			for (const [id, entry] of objects) entry.obj.frame(input.models[id]);
			setCamera(world, input);
			placeGlow(world);

			s.renderer.info.reset();
			composer!.render();
			const calls = s.renderer.info.render.calls;
			const triangles = s.renderer.info.render.triangles;
			if (typeof OffscreenCanvas !== 'undefined' && s.canvas instanceof OffscreenCanvas) {
				const image = s.canvas.transferToImageBitmap();
				lastImage?.close();
				lastImage = image;
				const copyMs = copy ? keepFrame(image, w, h) : null;
				return { ok: true, image, calls, triangles, ...(copy && copyMs !== null ? { copyMs } : {}) };
			}
			const copyMs = copy ? keepFrame(s.canvas, w, h) : null;
			return { ok: true, image: s.canvas, calls, triangles, ...(copy && copyMs !== null ? { copyMs } : {}) };
		},
		project(objectId, local) {
			if (!size.w) return null;
			return projectWorld(toWorld(objectId, local).clone());
		},
		objectRect(objectId) {
			const entry = objects.get(objectId);
			const box = entry?.obj.bounds();
			if (!entry || !box || !entry.obj.group.visible || !size.w) return null;
			let x0 = Infinity;
			let y0 = Infinity;
			let x1 = -Infinity;
			let y1 = -Infinity;
			for (let i = 0; i < 8; i++) {
				const p = projectWorld(toWorld(objectId, [i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z]).clone());
				if (!p) continue;
				x0 = Math.min(x0, p.x);
				y0 = Math.min(y0, p.y);
				x1 = Math.max(x1, p.x);
				y1 = Math.max(y1, p.y);
			}
			x0 = Math.max(0, x0);
			y0 = Math.max(0, y0);
			x1 = Math.min(size.w, x1);
			y1 = Math.min(size.h, y1);
			return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			for (const entry of objects.values()) entry.obj.dispose();
			patched.clear();
			wasTransparent.clear();
			objects.clear();
			for (const child of [...lightGroup.children]) (child as THREE.Light).dispose?.();
			floorGeo.dispose();
			floorMat.dispose();
			floorMap?.dispose();
			glowGeo.dispose();
			glowMat.dispose();
			glowMap?.dispose();
			envTexture?.dispose();
			disposeComposer();
			lastImage?.close();
			lastImage = null;
			lastCopy = null;
			copyCtx = null;
			if (surface) {
				surface.renderer.dispose();
				surface.renderer.forceContextLoss();
				surface = null;
			}
		},
	};
}
