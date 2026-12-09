/**
 * Тема kit/ui — та же, что у сайта (innovation-hub/tailwind.config.ts).
 *
 * Окна плагинов и NODE_WIN должны выглядеть одинаково в программе и на сайте,
 * поэтому шкалы отступов и скруглений, имена цветов и шрифтов повторяют сайт.
 * Значения цветов — CSS-переменные; их задаёт хозяин (NODE_WIN — node-win.css,
 * сайт — globals.css). Меняется сайт — сверить этот файл.
 */
const defaultTheme = require('tailwindcss/defaultTheme');

const scaledSpacing = {
	...Object.fromEntries(
		Object.entries(defaultTheme.spacing).map(([key, value]) => [
			key,
			value.endsWith('rem') ? `calc(${value} * var(--space, 1))` : value,
		]),
	),
	block: 'calc(1.5rem * var(--space-block, var(--space, 1)))',
};

const radius = (rem) => `calc(${rem}rem * var(--radius-scale, 1))`;
const scaledRadius = {
	none: '0px',
	sm: radius(0.5),
	DEFAULT: radius(0.25),
	md: radius(0.625),
	lg: radius(0.75),
	lgx: radius(1),
	xl: radius(1.25),
	'2xl': radius(1),
	'3xl': radius(1.5),
	full: '9999px',
	...Object.fromEntries([2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 18].map((px) => [String(px), radius(px / 16)])),
};

const hsl = (name) => `hsl(var(--${name}))`;

/** @type {import('tailwindcss').Config} */
module.exports = {
	darkMode: ['class'],
	theme: {
		padding: scaledSpacing,
		margin: { auto: 'auto', ...scaledSpacing },
		gap: scaledSpacing,
		space: scaledSpacing,
		borderRadius: scaledRadius,
		extend: {
			fontFamily: {
				sans: ['var(--font-body)', 'sans-serif'],
				display: ['var(--font-heading)', 'sans-serif'],
			},
			colors: {
				background: hsl('background'),
				foreground: hsl('foreground'),
				surface: { 1: hsl('surface-1'), 2: hsl('surface-2'), 3: hsl('surface-3'), overlay: hsl('surface-overlay') },
				card: { DEFAULT: hsl('card'), foreground: hsl('card-foreground') },
				popover: { DEFAULT: hsl('popover'), foreground: hsl('popover-foreground') },
				primary: { DEFAULT: hsl('primary'), foreground: hsl('primary-foreground'), hover: hsl('primary-hover') },
				secondary: { DEFAULT: hsl('secondary'), foreground: hsl('secondary-foreground') },
				muted: { DEFAULT: hsl('muted'), foreground: hsl('muted-foreground') },
				accent: { DEFAULT: hsl('accent'), foreground: hsl('accent-foreground') },
				destructive: { DEFAULT: hsl('destructive'), foreground: hsl('destructive-foreground') },
				border: hsl('border'),
				input: hsl('input'),
				ring: hsl('ring'),
				success: hsl('success'),
				warning: hsl('warning'),
				info: hsl('info'),
				violet: hsl('violet'),
				ws: {
					well: hsl('ws-well'),
					panel: hsl('ws-panel'),
					node: hsl('ws-node'),
					control: hsl('ws-control'),
					raised: hsl('ws-raised'),
					bubble: hsl('ws-bubble'),
					hover: hsl('ws-hover'),
					1: hsl('ws-text-1'),
					2: hsl('ws-text-2'),
					3: hsl('ws-text-3'),
					4: hsl('ws-text-4'),
					5: hsl('ws-text-5'),
					accent: hsl('ws-accent'),
					action: hsl('ws-action'),
					'action-hover': hsl('ws-action-hover'),
					select: hsl('ws-select'),
					out: hsl('ws-out'),
					playhead: hsl('ws-playhead'),
				},
			},
			boxShadow: {
				'ws-panel': '0 3px 12px rgb(0 0 0 / 0.22)',
				'ws-menu': '0 18px 44px rgb(0 0 0 / 0.55)',
				'ws-inset': 'inset 0 1px 0 rgb(255 255 255 / 0.08)',
			},
			keyframes: {
				'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
				'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out',
			},
		},
	},
	plugins: [require('tailwindcss-animate')],
};
