// HTTP-договор CI с каталогом сайта — ровно тот, что реализует сайт
// (innovation-hub: app/api/plugins/publish[/state]/route.ts). Другого формата нет:
// mock-приёмник тестов (plugin-mock-catalog.mjs) отвечает так же.
//
//   GET  /api/plugins/publish/state → {plugins: {<id>: {<line>: {build, hash}}}}
//        Сайт отдаёт все линии; отсутствующая линия = новая (latest null). Номер
//        считается для пары id+line от последней записи; глобального счётчика нет.
//   POST /api/plugins/publish (multipart):
//        build.json — канонические подписанные байты (buildSigningBytes), без envelope;
//        signature  — base64 ed25519 этих байтов; key_id — id ключа; archive — zip.
//        → {build: PluginBuildRecord, draft: number|null, idempotent: boolean}
//        Единственный открытый draft обеспечивает сайт; publishRunId не существует.

import { buildSigningBytes, PLUGIN_ID_RE, PLUGIN_LINE_RE, unsignedBuildPayload } from './plugin-signature.js';

export class PluginPublishError extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isHash = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isBuildNumber = (value) => Number.isSafeInteger(value) && value >= 1;

export function assertPluginLine(value) {
	if (!isObject(value) || typeof value.id !== 'string' || !PLUGIN_ID_RE.test(value.id) || typeof value.line !== 'string' || !PLUGIN_LINE_RE.test(value.line)) {
		throw new PluginPublishError('Ожидается {id, line}: id из букв/цифр/«_.-», линия — числа через точку');
	}
	return { id: value.id, line: value.line };
}

const lineKey = ({ id, line }) => `${id}\0${line}`;

/**
 * Разобрать ответ сайта publish/state. Результат — внутреннее состояние клиента
 * (Map последних сборок по id+line); planPluginPublication принимает только его.
 */
export function parsePublishState(value) {
	if (!isObject(value) || !isObject(value.plugins)) throw new PluginPublishError('publish/state: ожидается {plugins} сайта');
	const latest = new Map();
	for (const [id, byLine] of Object.entries(value.plugins)) {
		if (!isObject(byLine)) throw new PluginPublishError(`publish/state: некорректные линии ${id}`);
		for (const [line, raw] of Object.entries(byLine)) {
			assertPluginLine({ id, line });
			if (!isObject(raw) || !isBuildNumber(raw.build) || !isHash(raw.hash)) {
				throw new PluginPublishError(`publish/state: некорректная последняя сборка ${id}@${line}`);
			}
			latest.set(lineKey({ id, line }), { build: raw.build, version: `${line}.${raw.build}`, hash: raw.hash });
		}
	}
	return { latest };
}

function endpoint(baseUrl, route) {
	const url = new URL(baseUrl);
	if (url.username || url.password || url.search || url.hash) throw new PluginPublishError('URL каталога не должен содержать учётные данные, query или hash');
	return new URL(route, url);
}

async function responseJson(response, where) {
	let value;
	try {
		value = await response.json();
	} catch {
		if (!response.ok) throw new PluginPublishError(`${where}: HTTP ${response.status}`, response.status);
		throw new PluginPublishError(`${where}: ответ не JSON`);
	}
	if (!response.ok) {
		const detail = [value?.code, value?.message].filter((item) => typeof item === 'string' && item).join(': ');
		throw new PluginPublishError(`${where}: HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status);
	}
	return value;
}

/** GET /api/plugins/publish/state. Сайт отдаёт состояние всех линий одним ответом. */
export async function fetchPublishState({ baseUrl, token, fetchImpl = globalThis.fetch }) {
	if (typeof fetchImpl !== 'function') throw new PluginPublishError('Нет fetch для publish/state');
	if (typeof token !== 'string' || !token) throw new PluginPublishError('Нет токена публикации для publish/state');
	const raw = await responseJson(await fetchImpl(endpoint(baseUrl, '/api/plugins/publish/state'), {
		method: 'GET',
		headers: { accept: 'application/json', authorization: `Bearer ${token}` },
		redirect: 'error',
	}), 'publish/state');
	return parsePublishState(raw);
}

/**
 * Решение по одной линии. Совпадающий hash пропускается; другой получает latest.build+1,
 * новая линия — 1. Это ожидаемый номер для POST, не локальное выделенное значение.
 */
export function planPluginPublication({ id, line, hash }, state) {
	const ref = assertPluginLine({ id, line });
	if (!isHash(hash)) throw new PluginPublishError(`Некорректный SHA-256 для ${id}@${line}`);
	if (!(state?.latest instanceof Map)) throw new PluginPublishError('planPluginPublication ждёт результат parsePublishState');
	const latest = state.latest.get(lineKey(ref)) ?? null;
	if (latest?.hash === hash) {
		return { action: 'skip', ...ref, hash, build: latest.build, version: latest.version, reason: 'unchanged' };
	}
	const build = (latest?.build ?? 0) + 1;
	return { action: 'publish', ...ref, hash, build, version: `${line}.${build}` };
}

/**
 * Receipt сайта: {build: PluginBuildRecord, draft: number|null, idempotent}. В записи
 * id — UUID сборки, pluginId — id плагина, buildJson — сохранённые подписанные байты.
 */
export function parsePublishReceipt(value) {
	if (!isObject(value) || !isObject(value.build)) throw new PluginPublishError('publish: ожидается {build, draft, idempotent} сайта');
	const record = value.build;
	const { id, line } = assertPluginLine({ id: record.pluginId, line: record.line });
	if (!isBuildNumber(record.build) || !isHash(record.hash)) throw new PluginPublishError(`publish: некорректная принятая сборка ${id}@${line}`);
	if (typeof record.id !== 'string' || !record.id) throw new PluginPublishError('publish: у сборки сайта нет id (UUID)');
	if (typeof record.buildJson !== 'string' || typeof record.keyId !== 'string' || typeof record.signature !== 'string') {
		throw new PluginPublishError('publish: в принятой сборке нет buildJson/keyId/signature');
	}
	if (value.draft !== null && !isBuildNumber(value.draft)) throw new PluginPublishError('publish: draft — номер набора или null');
	if (typeof value.idempotent !== 'boolean') throw new PluginPublishError('publish: нет признака idempotent');
	return {
		build: {
			id,
			buildId: record.id,
			line,
			build: record.build,
			version: `${line}.${record.build}`,
			hash: record.hash,
			buildJson: record.buildJson,
			keyId: record.keyId,
			signature: record.signature,
		},
		draft: value.draft,
		idempotent: value.idempotent,
	};
}

/**
 * POST /api/plugins/publish: multipart build.json (ровно подписанные канонические
 * байты без envelope), signature (base64), key_id и archive (zip). Сайт обязан
 * подтвердить ту же сборку теми же байтами и подписью — иначе ошибка, а не успех.
 */
export async function postPluginPublication({ baseUrl, token, archive, build, fetchImpl = globalThis.fetch }) {
	if (typeof fetchImpl !== 'function') throw new PluginPublishError('Нет fetch для publish');
	if (typeof token !== 'string' || !token) throw new PluginPublishError('Нет токена публикации для publish');
	const payload = unsignedBuildPayload(build);
	if (!isObject(build.signature) || build.signature.algorithm !== 'ed25519' || typeof build.signature.value !== 'string' || typeof build.signature.keyId !== 'string') {
		throw new PluginPublishError('POST publish требует подписанный build.json');
	}
	if (!(archive instanceof Uint8Array)) throw new PluginPublishError('Архив публикации должен быть Uint8Array');
	const signedBytes = buildSigningBytes(build);
	const form = new FormData();
	form.append('build.json', new Blob([signedBytes], { type: 'application/json' }), 'build.json');
	form.append('signature', build.signature.value);
	form.append('key_id', build.signature.keyId);
	form.append('archive', new Blob([archive], { type: 'application/zip' }), `${payload.id}@${payload.version}.zip`);
	const response = await fetchImpl(endpoint(baseUrl, '/api/plugins/publish'), {
		method: 'POST',
		body: form,
		headers: { accept: 'application/json', authorization: `Bearer ${token}` },
		redirect: 'error',
	});
	const receipt = parsePublishReceipt(await responseJson(response, 'publish'));
	if (
		receipt.build.id !== payload.id ||
		receipt.build.line !== payload.line ||
		receipt.build.build !== payload.build ||
		receipt.build.hash !== payload.hash ||
		receipt.build.buildJson !== signedBytes.toString('utf8') ||
		receipt.build.keyId !== build.signature.keyId ||
		receipt.build.signature !== build.signature.value
	) {
		throw new PluginPublishError('publish: сайт подтвердил другую сборку');
	}
	return receipt;
}
