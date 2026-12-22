// Выход композитора: тонмаппинг и sRGB — как `OutputPass` three.js, а в режиме растворения (туман
// «Растворять», add-chart-3d «Туман: растворять») — для кадра с умноженной альфой.
//
// Материалы мира пишут цвет, уже умноженный на альфу (`premultipliedAlpha`), а `OutputPass` применяет
// тонмаппинг и sRGB к нему как есть: у полупрозрачного пикселя (растворяющаяся свеча) они гасят цвет
// слабее, чем нужно (sRGB(0,5 · C) ≈ 0,73 · sRGB(C); с «носком» ACES — ещё меньше), и растворение идёт
// нелинейно: свеча с альфой 0,1 остаётся видимой на 20–40 %. Здесь в режиме растворения цвет пикселя с
// частичной альфой делится на альфу, проходит тонмаппинг и sRGB и умножается обратно — пиксель кадра
// получается ровно «цвет покрытия × альфа», и сквозь него виден фон хозяина на (1 − альфа). Альфа 1 —
// формула та же, что раньше; альфа 0 — чистый свет свечения (bloom) как раньше.
//
// Свет свечения лежит в rgb с чужой альфой: при малой альфе он не делится — мост между «чистый свет»
// (альфа 0) и «цвет покрытия» (альфа ≥ `FADE_ALPHA_MIN`). Вне режима растворения («Цветом») выход
// побайтно тот же, что у `OutputPass`, — вид и числа прежние.

import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/** Минимальная альфа, до которой цвет ещё делится на альфу; меньше — мост к чистому свету. */
export const FADE_ALPHA_MIN = 0.05;

/** Тонмаппинг и sRGB — формула `OutputShader` three.js (те же включает, те же define). */
const FRAGMENT = /* glsl */ `
	precision highp float;

	uniform sampler2D tDiffuse;
	uniform float fade;
	uniform float alphaMin;

	#include <tonemapping_pars_fragment>
	#include <colorspace_pars_fragment>

	varying vec2 vUv;

	vec3 display( vec3 color ) {

		#ifdef LINEAR_TONE_MAPPING

			color = LinearToneMapping( color );

		#elif defined( REINHARD_TONE_MAPPING )

			color = ReinhardToneMapping( color );

		#elif defined( CINEON_TONE_MAPPING )

			color = CineonToneMapping( color );

		#elif defined( ACES_FILMIC_TONE_MAPPING )

			color = ACESFilmicToneMapping( color );

		#elif defined( AGX_TONE_MAPPING )

			color = AgXToneMapping( color );

		#elif defined( NEUTRAL_TONE_MAPPING )

			color = NeutralToneMapping( color );

		#elif defined( CUSTOM_TONE_MAPPING )

			color = CustomToneMapping( color );

		#endif

		#ifdef SRGB_TRANSFER

			color = sRGBTransferOETF( vec4( color, 1.0 ) ).rgb;

		#endif

		return color;

	}

	void main() {

		vec4 texel = texture2D( tDiffuse, vUv );
		float a = clamp( texel.a, 0.0, 1.0 );

		// Как у OutputPass three.js: альфа 1 и 0 (свет свечения поверх прозрачного) и весь режим «Цветом».
		if ( fade < 0.5 || a >= 1.0 || a <= 0.0 ) {

			gl_FragColor = vec4( display( texel.rgb ), texel.a );
			return;

		}

		// Растворение: цвет покрытия — тонмаппинг и sRGB по цвету без альфы, обратно — с альфой.
		vec3 light = display( texel.rgb );
		vec3 covered = display( texel.rgb / max( a, alphaMin ) ) * a;
		gl_FragColor = vec4( mix( light, covered, smoothstep( 0.0, alphaMin, a ) ), texel.a );

	}
`;

/** Выход композитора мира: `OutputPass` с режимом растворения (`fade`). */
export class WorldOutputPass extends OutputPass {
	constructor() {
		super();
		this.material.name = 'WorldOutput';
		this.uniforms.fade = { value: 0 };
		this.uniforms.alphaMin = { value: FADE_ALPHA_MIN };
		this.material.fragmentShader = FRAGMENT;
		this.material.needsUpdate = true;
	}

	/** Режим растворения: пиксели с частичной альфой выходят цветом покрытия, умноженным на альфу. */
	set fade(on: boolean) {
		this.uniforms.fade.value = on ? 1 : 0;
	}
}
