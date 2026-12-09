/**
 * Tailwind для всей программы (openspec/changes/move-program-ui-to-tailwind).
 * Директивы @tailwind — в src/ui-theme.css, его подключают все четыре окна.
 */
/** @type {import('tailwindcss').Config} */
module.exports = {
	presets: [require('./kit/tailwind-preset.cjs')],
	content: ['./src/**/*.{ts,tsx}', './kit/ui/**/*.{ts,tsx}'],
};
