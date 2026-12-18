// Пакеты в Rust — транспорт т1 (design Д2): команда `stream_push`, тело в base64.
//
// Вызовы идут строго по одному: FLV-писатель в Rust ждёт видео по возрастанию тактов и
// звук подряд, а параллельные `invoke` могли бы прийти в другом порядке. Заодно
// меряется цена транспорта: кодирование base64 (`serMs`) и время вызова туда-обратно
// (`invokeMs`, уходит со следующим пакетом) — по ним решается т1 или т2 (задача 1.3).
import { commands } from '@/Utils/specta';
import type { StreamPushMeta } from '@/bindings';
import { reportError } from './report';

type Base64Capable = Uint8Array & { toBase64?: () => string };

/** base64 без лишних копий: встроенный `toBase64` (Safari 18.2+), иначе кусками через btoa. */
export function toBase64(bytes: Uint8Array): string {
	const native = (bytes as Base64Capable).toBase64;
	if (typeof native === 'function') return native.call(bytes);
	let s = '';
	const CHUNK = 0x8000;
	for (let i = 0; i < bytes.length; i += CHUNK) {
		s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
	}
	return btoa(s);
}

export type PushKind = 'video' | 'audio';

export interface Pusher {
	push(kind: PushKind, bytes: Uint8Array, meta: StreamPushMeta): void;
	/** Дождаться, пока уйдут все поставленные пакеты. */
	drain(): Promise<void>;
	/** Сколько вызовов ещё в очереди. */
	pending(): number;
}

export function createPusher(): Pusher {
	let chain: Promise<void> = Promise.resolve();
	let lastInvokeMs = 0;
	let queued = 0;
	return {
		push(kind, bytes, meta) {
			queued++;
			chain = chain.then(async () => {
				try {
					const s0 = performance.now();
					const b64 = toBase64(bytes);
					const serMs = performance.now() - s0;
					const i0 = performance.now();
					const r = await commands.streamPush(kind, b64, { ...meta, serMs, invokeMs: lastInvokeMs });
					lastInvokeMs = performance.now() - i0;
					if (r.status === 'error') reportError(`stream_push(${kind}): ${r.error}`);
				} catch (e) {
					reportError(`stream_push(${kind}): ${String(e)}`);
				} finally {
					queued--;
				}
			});
		},
		drain() {
			return chain;
		},
		pending() {
			return queued;
		},
	};
}
