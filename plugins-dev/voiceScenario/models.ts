// Фиксированные пары Qwen3-TTS — те же имена, что в TTS_MODEL_SPECS (`src-tauri/src/commands/deps_commands.rs`):
// там их скачивает и проверяет программа. Менять — только вместе с Rust и плагином.

export type TtsModelSpec = {
	name: string;
	filename: string;
	mmprojFilename: string;
};

export const TTS_MODELS: readonly TtsModelSpec[] = [
	{
		name: 'Qwen3-TTS 1.7B Base Q8_0',
		filename: 'Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf',
		mmprojFilename: 'mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf',
	},
	{
		name: 'Qwen3-TTS 1.7B Base Q4_K_M',
		filename: 'Qwen3-TTS-12Hz-1.7B-Base-Q4_K_M.gguf',
		mmprojFilename: 'mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf',
	},
	{
		name: 'Qwen3-TTS 1.7B Base bf16',
		filename: 'Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf',
		mmprojFilename: 'mmproj-Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf',
	},
];

/** Рекомендуемая пара — по умолчанию в поле модели. */
export const DEFAULT_TTS_MODEL = 'Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf';

export const TTS_LANGUAGES = ['ru', 'en'] as const;

export function ttsModelByFilename(filename: string): TtsModelSpec | undefined {
	return TTS_MODELS.find((model) => model.filename === filename);
}
