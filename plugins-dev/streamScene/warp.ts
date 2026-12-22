// Перспектива слоя (`corners` договора; add-stream-tool, правка владельца 2026-12-21): слой уже
// нарисован в своём холсте размером с рамку, здесь его переносят на четырёхугольник проективно.
//
//   GlWarper — один WebGL-контекст на сцену: фрагментный шейдер берёт для точки кадра обратную
//              матрицу (`sceneHomographyInverse`), находит точку в рамке и читает текстуру; край
//              сглаживается на ~1 пиксель по аналитическому якобиану той же матрицы (без
//              OES_standard_derivatives — одинаково в WebGL1 и WebGL2). Рисуется только охватывающий
//              прямоугольник четырёхугольника — в левый верхний угол холста WebGL (холст растёт до
//              самого большого прямоугольника, не больше кадра), потом он одним `drawImage` встаёт на
//              своё место в кадре. Маленький холст — дешёвое копирование, если 2D-холст кадра хозяина
//              не на GPU (тогда `drawImage` из WebGL читает пиксели обратно).
//   drawMesh — запасной путь без WebGL (или после потери контекста): сетка 12 × 12 аффинных
//              треугольников (clip + setTransform + drawImage), куски чуть раздвинуты от шва.

import type { LayerContext2D } from '../../kit/plugin/contract';
import { MESH_CELLS, expandTriangle, meshTriangles, triangleAffine, type Point, type Rect } from './geometry';

type GL = WebGLRenderingContext | WebGL2RenderingContext;
type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

const VERTEX = `
attribute vec2 a_unit;
uniform vec2 u_extent;
uniform vec2 u_size;
void main() {
	vec2 px = a_unit * u_extent;
	gl_Position = vec4(px.x / u_size.x * 2.0 - 1.0, 1.0 - px.y / u_size.y * 2.0, 0.0, 1.0);
}`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
uniform mat3 u_inv;
uniform vec4 u_rect;
uniform vec2 u_origin;
uniform float u_height;
void main() {
	vec2 p = u_origin + vec2(gl_FragCoord.x, u_height - gl_FragCoord.y);
	vec3 q = u_inv * vec3(p, 1.0);
	if (q.z <= 0.0) discard;
	vec2 r = q.xy / q.z;
	vec2 uv = (r - u_rect.xy) / u_rect.zw;
	// Якобиан точки рамки по точке кадра: сколько пикселей кадра до края рамки.
	vec3 cx = u_inv[0];
	vec3 cy = u_inv[1];
	vec2 rx = (cx.xy * q.z - q.xy * cx.z) / (q.z * q.z) / u_rect.zw;
	vec2 ry = (cy.xy * q.z - q.xy * cy.z) / (q.z * q.z) / u_rect.zw;
	float gu = max(length(vec2(rx.x, ry.x)), 1e-6);
	float gv = max(length(vec2(rx.y, ry.y)), 1e-6);
	float cover = clamp(min(uv.x, 1.0 - uv.x) / gu + 0.5, 0.0, 1.0) * clamp(min(uv.y, 1.0 - uv.y) / gv + 0.5, 0.0, 1.0);
	if (cover <= 0.0) discard;
	gl_FragColor = texture2D(u_tex, clamp(uv, 0.0, 1.0)) * cover;
}`;

function compile(gl: GL, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error('WebGL: шейдер не создан');
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`WebGL: шейдер не собрался: ${gl.getShaderInfoLog(shader) ?? ''}`);
	return shader;
}

/** Новый холст: `OffscreenCanvas`, если есть, иначе элемент документа; нет ни того ни другого — `null`. */
function newCanvas(kind: 'offscreen' | 'document', width: number, height: number): AnyCanvas | null {
	if (kind === 'offscreen') return typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : null;
	if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
	return Object.assign(document.createElement('canvas'), { width, height });
}

/** Контекст WebGL2 или WebGL1 с нужными настройками; не дали — `null`. */
function glOf(canvas: AnyCanvas): GL | null {
	const options: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false, stencil: false };
	for (const type of ['webgl2', 'webgl'] as const) {
		try {
			const gl = (canvas as HTMLCanvasElement).getContext(type, options) as GL | null;
			if (gl && typeof gl.createShader === 'function') return gl;
		} catch {
			// следующий вид
		}
	}
	return null;
}

/** Один WebGL-контекст сцены для всех слоёв с перспективой. */
export class GlWarper {
	readonly canvas: AnyCanvas;
	private readonly gl: GL;
	private readonly program: WebGLProgram;
	private readonly texture: WebGLTexture;
	private readonly u: Record<'extent' | 'size' | 'inv' | 'rect' | 'origin' | 'height' | 'tex', WebGLUniformLocation | null>;
	/** Самый большой холст, до которого можно вырасти, — кадр. */
	private readonly max: { w: number; h: number };
	private lost = false;
	private texSize = { w: 0, h: 0 };

	private constructor(canvas: AnyCanvas, gl: GL, max: { w: number; h: number }) {
		this.canvas = canvas;
		this.gl = gl;
		this.max = max;
		const program = gl.createProgram();
		const texture = gl.createTexture();
		const buffer = gl.createBuffer();
		if (!program || !texture || !buffer) throw new Error('WebGL: нет программы, текстуры или буфера');
		gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
		gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`WebGL: программа не связалась: ${gl.getProgramInfoLog(program) ?? ''}`);
		gl.useProgram(program);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
		const at = gl.getAttribLocation(program, 'a_unit');
		gl.enableVertexAttribArray(at);
		gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.disable(gl.BLEND);
		gl.disable(gl.DEPTH_TEST);
		gl.enable(gl.SCISSOR_TEST);
		gl.clearColor(0, 0, 0, 0);
		this.program = program;
		this.texture = texture;
		const loc = (name: string) => gl.getUniformLocation(program, name);
		this.u = { extent: loc('u_extent'), size: loc('u_size'), inv: loc('u_inv'), rect: loc('u_rect'), origin: loc('u_origin'), height: loc('u_height'), tex: loc('u_tex') };
		gl.uniform1i(this.u.tex, 0);
		const target = canvas as unknown as EventTarget;
		target.addEventListener?.('webglcontextlost', (event) => {
			event.preventDefault?.();
			this.lost = true;
		});
	}

	/** WebGL-контекст для кадра `width × height`; нет WebGL или шейдер не собрался — `null`. */
	static create(width: number, height: number): GlWarper | null {
		for (const kind of ['offscreen', 'document'] as const) {
			const canvas = newCanvas(kind, Math.min(width, 512), Math.min(height, 512));
			const gl = canvas ? glOf(canvas) : null;
			if (!canvas || !gl) continue;
			try {
				return new GlWarper(canvas, gl, { w: width, h: height });
			} catch {
				// следующий вид холста
			}
		}
		return null;
	}

	/** Контекст жив. */
	get ok(): boolean {
		if (this.lost) return false;
		if (this.gl.isContextLost()) this.lost = true;
		return !this.lost;
	}

	/**
	 * Перенести `source` (холст слоя: рамка `rect` целиком) на кадр по обратной матрице `inv`
	 * (`sceneHomographyInverse`, по строкам) в пределах `bounds` (прямоугольник кадра, не больше
	 * кадра). Готовое — в `this.canvas` в прямоугольнике `0, 0, bounds.w, bounds.h`. Контекст
	 * потерян — `false`.
	 */
	warp(source: TexImageSource, inv: readonly number[], rect: Rect, bounds: Rect): boolean {
		if (!this.ok) return false;
		const gl = this.gl;
		// Холст растёт до прямоугольника слоя (не больше кадра); размер меняется редко — смена сбрасывает буфер.
		const needW = Math.min(this.max.w, Math.max(this.canvas.width, bounds.w));
		const needH = Math.min(this.max.h, Math.max(this.canvas.height, bounds.h));
		if (needW !== this.canvas.width) this.canvas.width = needW;
		if (needH !== this.canvas.height) this.canvas.height = needH;
		const { width, height } = this.canvas;
		gl.useProgram(this.program);
		gl.viewport(0, 0, width, height);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.texture);
		const sw = (source as { width: number }).width;
		const sh = (source as { height: number }).height;
		if (sw === this.texSize.w && sh === this.texSize.h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
		else {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
			this.texSize = { w: sw, h: sh };
		}
		// GLSL — по столбцам.
		gl.uniformMatrix3fv(this.u.inv, false, [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]]);
		gl.uniform4f(this.u.rect, rect.x, rect.y, rect.w, rect.h);
		gl.uniform2f(this.u.origin, bounds.x, bounds.y);
		gl.uniform2f(this.u.extent, bounds.w, bounds.h);
		gl.uniform2f(this.u.size, width, height);
		gl.uniform1f(this.u.height, height);
		gl.scissor(0, height - bounds.h, bounds.w, bounds.h);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		return !gl.isContextLost();
	}

	dispose(): void {
		try {
			const gl = this.gl;
			gl.deleteTexture(this.texture);
			gl.deleteProgram(this.program);
			(gl.getExtension('WEBGL_lose_context') as { loseContext?: () => void } | null)?.loseContext?.();
		} catch {
			// контекст уже потерян
		}
		this.lost = true;
	}
}

/** На сколько пикселей раздвигать куски сетки (шов между ними не просвечивает). */
export const MESH_BLEED = 0.6;

/**
 * Запасной путь: нарисовать холст слоя `source` (рамка `rect`, `source` — `scaleX × scaleY` пикселей на
 * пиксель рамки) на `ctx` по проективной матрице `m` сеткой аффинных треугольников. `origin` — где у
 * `ctx` левый верхний угол кадра (у промежуточного холста — сдвиг). Вернёт число нарисованных кусков.
 */
export function drawMesh(
	ctx: LayerContext2D,
	source: CanvasImageSource & { width: number; height: number },
	rect: Rect,
	m: readonly number[],
	origin: Point = [0, 0],
	n = MESH_CELLS,
): number {
	const scaleX = source.width / rect.w;
	const scaleY = source.height / rect.h;
	let drawn = 0;
	for (const tri of meshTriangles(rect, m, n)) {
		const src = tri.src.map(([x, y]): Point => [(x - rect.x) * scaleX, (y - rect.y) * scaleY]);
		const dst = tri.dst.map(([x, y]): Point => [x - origin[0], y - origin[1]]);
		const t = triangleAffine(src, dst);
		if (!t) continue;
		const clip = expandTriangle(dst, MESH_BLEED);
		// Кусок источника вокруг треугольника — с запасом под раздвинутый край.
		const sx = Math.max(0, Math.floor(Math.min(src[0][0], src[1][0], src[2][0])) - 1);
		const sy = Math.max(0, Math.floor(Math.min(src[0][1], src[1][1], src[2][1])) - 1);
		const ex = Math.min(source.width, Math.ceil(Math.max(src[0][0], src[1][0], src[2][0])) + 1);
		const ey = Math.min(source.height, Math.ceil(Math.max(src[0][1], src[1][1], src[2][1])) + 1);
		if (!(ex > sx && ey > sy)) continue;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.beginPath();
		ctx.moveTo(clip[0][0], clip[0][1]);
		ctx.lineTo(clip[1][0], clip[1][1]);
		ctx.lineTo(clip[2][0], clip[2][1]);
		ctx.closePath();
		ctx.clip();
		ctx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
		ctx.drawImage(source, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
		ctx.restore();
		drawn++;
	}
	return drawn;
}
