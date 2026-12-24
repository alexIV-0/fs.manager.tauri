// Модели Qwen3-TTS больше не перечисляются фиксированным списком: источник правды —
// папка «Озвучка (TTS)» (`folderPath.tts[0]` или `deps_tts_models_dir`). Здесь только
// умолчание (рекомендуемая Q8_0) и языки озвучки.

/** Рекомендуемая модель — значение поля по умолчанию (если она установлена в папке). */
export const DEFAULT_TTS_MODEL = 'Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf';

export const TTS_LANGUAGES = ['ru', 'en'] as const;
