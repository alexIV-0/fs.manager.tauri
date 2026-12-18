// Кодирование кадра в окне эфира (design Д2, вариант А): `VideoEncoder` H.264, пакеты
// AVCC (`avc.format: 'avc'`), первый пакет несёт avcC (`decoderConfig.description`).
// Опорный кадр задаёт Rust в такте (`keyFrame`), чтобы после переподключения поток
// начинался с него (Д10).
import type { StreamWindowConfig } from '@/bindings';

export interface EncodedPacket {
	/** Такт кадра — из метки времени `n × 1e6 / fps` мкс. */
	n: number;
	key: boolean;
	data: Uint8Array;
	/** avcC, если он новый (первый пакет или кодировщик перенастроен). */
	avcc: Uint8Array | null;
	/** От `encode()` до выхода пакета, мс. */
	encMs: number;
}

export interface StreamEncoder {
	/** Настройки, которые кодировщик принял на самом деле. */
	info: Record<string, unknown>;
	encode(source: CanvasImageSource, n: number, keyFrame: boolean): void;
	flush(): Promise<void>;
	close(): void;
	/** Кадров в очереди кодировщика. */
	queueSize(): number;
}

function toBytes(src: AllowSharedBufferSource): Uint8Array {
	if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0));
	if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
	return new Uint8Array(src as unknown as ArrayBufferLike).slice();
}

function sameBytes(a: Uint8Array | null, b: Uint8Array): boolean {
	if (!a || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/**
 * Кандидаты настроек по убыванию желательности. Д2 — первый; остальные — запасные, чтобы
 * прототип показал, что именно умеет кодировщик этой машины (итог уходит в `ready`).
 */
function candidates(cfg: StreamWindowConfig): VideoEncoderConfig[] {
	const base: VideoEncoderConfig = {
		codec: 'avc1.640028', // High 4.0 — 1080p30
		width: cfg.width,
		height: cfg.height,
		bitrate: cfg.videoKbps * 1000,
		bitrateMode: 'constant',
		framerate: cfg.fps,
		latencyMode: 'realtime',
		hardwareAcceleration: 'prefer-hardware',
		avc: { format: 'avc' },
	};
	return [
		base,
		{ ...base, bitrateMode: 'variable' },
		{ ...base, codec: 'avc1.4d0028' }, // Main 4.0
		{ ...base, hardwareAcceleration: 'no-preference' },
	];
}

export async function createEncoder(
	cfg: StreamWindowConfig,
	onPacket: (p: EncodedPacket) => void,
	onError: (message: string) => void,
): Promise<StreamEncoder> {
	if (typeof VideoEncoder === 'undefined') throw new Error('VideoEncoder в этом webview недоступен');
	let chosen: VideoEncoderConfig | null = null;
	const tried: string[] = [];
	for (const c of candidates(cfg)) {
		try {
			const s = await VideoEncoder.isConfigSupported(c);
			tried.push(`${c.codec}/${c.bitrateMode}/${c.hardwareAcceleration}: ${s.supported ? 'да' : 'нет'}`);
			if (s.supported) {
				chosen = { ...c, ...(s.config ?? {}) };
				break;
			}
		} catch (e) {
			tried.push(`${c.codec}/${c.bitrateMode}: ${String(e)}`);
		}
	}
	if (!chosen) throw new Error(`H.264 ${cfg.width}×${cfg.height} кодировщик не принял ни одной настройки: ${tried.join('; ')}`);

	const fps = cfg.fps;
	const startedAt = new Map<number, number>();
	let lastAvcc: Uint8Array | null = null;
	const encoder = new VideoEncoder({
		output: (chunk, metadata) => {
			const n = Math.round((chunk.timestamp * fps) / 1e6);
			const data = new Uint8Array(chunk.byteLength);
			chunk.copyTo(data);
			let avcc: Uint8Array | null = null;
			const desc = metadata?.decoderConfig?.description;
			if (desc) {
				const bytes = toBytes(desc);
				if (!sameBytes(lastAvcc, bytes)) {
					avcc = bytes;
					lastAvcc = bytes;
				}
			}
			const t0 = startedAt.get(n);
			startedAt.delete(n);
			onPacket({ n, key: chunk.type === 'key', data, avcc, encMs: t0 === undefined ? 0 : performance.now() - t0 });
		},
		error: (e) => onError(`VideoEncoder: ${e.message}`),
	});
	encoder.configure(chosen);

	return {
		info: {
			codec: chosen.codec,
			bitrate: chosen.bitrate,
			bitrateMode: chosen.bitrateMode,
			hardwareAcceleration: chosen.hardwareAcceleration,
			latencyMode: chosen.latencyMode,
			tried,
		},
		encode(source, n, keyFrame) {
			// Метка — в микросекундах от номера такта: пропуск такта не сдвигает время.
			const frame = new VideoFrame(source, { timestamp: Math.round((n * 1e6) / fps), duration: Math.round(1e6 / fps) });
			startedAt.set(n, performance.now());
			try {
				encoder.encode(frame, { keyFrame });
			} finally {
				frame.close();
			}
		},
		flush() {
			return encoder.state === 'configured' ? encoder.flush() : Promise.resolve();
		},
		close() {
			if (encoder.state !== 'closed') encoder.close();
		},
		queueSize() {
			return encoder.encodeQueueSize;
		},
	};
}
