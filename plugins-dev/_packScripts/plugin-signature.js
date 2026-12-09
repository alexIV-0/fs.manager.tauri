// Подпись сборок плагинов. Это отдельный от Tauri updater/minisign контур доверия.
//
// Единственный формат (CI → сайт → программа): build.json — это канонические UTF-8
// байты canonicalJson({apiVersion, build, hash, id, line, minApp, version}) — ключи
// отсортированы, без пробелов, ровно эти семь полей. Подпись ed25519 — над этими
// байтами; сайт хранит и отдаёт их без пересборки, программа проверяет подпись по ним
// же и только потом сверяет поля. Подпись и keyId идут рядом, а не внутри build.json.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { hashPluginDirectory } from './plugin-hash.js';
import { canonicalJson } from './plugin-canonical-json.js';

export { canonicalJson } from './plugin-canonical-json.js';

const PAYLOAD_KEYS = ['id', 'line', 'build', 'version', 'hash', 'apiVersion', 'minApp'];

export class PluginSignatureError extends Error {}

function publicKeyOf(value) {
	try {
		if (value && typeof value === 'object' && value.type === 'public' && value.asymmetricKeyType) return value;
		return createPublicKey(value);
	} catch (error) {
		throw new PluginSignatureError(`Некорректный открытый ключ ed25519: ${error instanceof Error ? error.message : String(error)}`);
	}
}

export function pluginKeyId(publicKey) {
	const key = publicKeyOf(publicKey);
	if (key.asymmetricKeyType !== 'ed25519') throw new PluginSignatureError('Ключ подписи плагинов должен быть ed25519');
	const der = key.export({ format: 'der', type: 'spki' });
	return createHash('sha256').update(der).digest('hex');
}

function normalizeTrustedKeys(trustedKeys) {
	if (!Array.isArray(trustedKeys) || trustedKeys.length === 0) throw new PluginSignatureError('Список доверенных открытых ключей пуст');
	const keys = new Map();
	for (const item of trustedKeys) {
		const publicKey = publicKeyOf(typeof item === 'string' ? item : item?.publicKey);
		const derivedId = pluginKeyId(publicKey);
		if (typeof item === 'object' && item.keyId !== undefined && item.keyId !== derivedId) {
			throw new PluginSignatureError('keyId доверенного ключа не соответствует его открытому ключу');
		}
		keys.set(derivedId, publicKey);
	}
	return keys;
}

export function unsignedBuildPayload(build) {
	if (build === null || typeof build !== 'object' || Array.isArray(build)) throw new PluginSignatureError('build.json должен быть объектом');
	const extra = Object.keys(build).filter((key) => ![...PAYLOAD_KEYS, 'signature'].includes(key));
	if (extra.length) throw new PluginSignatureError(`build.json: неподписанные лишние поля: ${extra.join(', ')}`);
	const payload = {};
	for (const key of PAYLOAD_KEYS) payload[key] = build[key];
	validateBuildPayload(payload);
	return payload;
}

// Те же правила, что у сайта (lib/plugins/catalog-package.ts) и программы
// (plugin_catalog.rs): id и линия становятся ключом склада и именем папки.
export const PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
export const PLUGIN_LINE_RE = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function validateBuildPayload(payload) {
	if (typeof payload.id !== 'string' || !PLUGIN_ID_RE.test(payload.id)) throw new PluginSignatureError('build.json: некорректный id');
	if (typeof payload.line !== 'string' || !PLUGIN_LINE_RE.test(payload.line)) throw new PluginSignatureError('build.json: некорректная line');
	if (!Number.isSafeInteger(payload.build) || payload.build < 1) throw new PluginSignatureError('build.json: build — положительное целое');
	if (payload.version !== `${payload.line}.${payload.build}`) throw new PluginSignatureError('build.json: version не равна <line>.<build>');
	if (typeof payload.hash !== 'string' || !/^[0-9a-f]{64}$/.test(payload.hash)) throw new PluginSignatureError('build.json: hash — 64 строчных hex-символа');
	if (!Number.isSafeInteger(payload.apiVersion) || payload.apiVersion < 1) throw new PluginSignatureError('build.json: некорректный apiVersion');
	if (typeof payload.minApp !== 'string' || !SEMVER_RE.test(payload.minApp)) throw new PluginSignatureError('build.json: minApp — semver');
}

export function buildSigningBytes(build) {
	return Buffer.from(canonicalJson(unsignedBuildPayload(build)), 'utf8');
}

/**
 * Разбор присланных байтов build.json на стороне получателя (mock-приёмник, тесты):
 * ровно семь полей и ровно каноническая запись — второго представления нет.
 */
export function parseSignedBuildBytes(bytes) {
	let text;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		throw new PluginSignatureError('build.json: не UTF-8');
	}
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		throw new PluginSignatureError('build.json: не JSON');
	}
	if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new PluginSignatureError('build.json должен быть объектом');
	const keys = Object.keys(raw).sort();
	if (keys.join(',') !== [...PAYLOAD_KEYS].sort().join(',')) throw new PluginSignatureError('build.json: ровно поля id, line, build, version, hash, apiVersion, minApp');
	const payload = unsignedBuildPayload(raw);
	if (canonicalJson(payload) !== text) throw new PluginSignatureError('build.json: байты не в каноническом виде');
	return payload;
}

/** Подписать манифест. Приватный ключ не возвращается и не журналируется. */
export function signBuildManifest(build, privateKeyPem) {
	const payload = unsignedBuildPayload(build);
	let privateKey;
	try {
		privateKey = createPrivateKey(privateKeyPem);
	} catch (error) {
		throw new PluginSignatureError(`Некорректный закрытый ключ ed25519: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (privateKey.asymmetricKeyType !== 'ed25519') throw new PluginSignatureError('Закрытый ключ подписи плагинов должен быть ed25519');
	const publicKey = createPublicKey(privateKey);
	const signature = sign(null, buildSigningBytes(payload), privateKey);
	return {
		...payload,
		signature: { algorithm: 'ed25519', keyId: pluginKeyId(publicKey), value: signature.toString('base64') },
	};
}

/** Проверить схему, доверенный keyId и саму подпись. Возвращает полезный payload. */
export function verifyBuildManifest(build, trustedKeys) {
	const payload = unsignedBuildPayload(build);
	const signature = build.signature;
	if (signature === null || typeof signature !== 'object' || Array.isArray(signature)) throw new PluginSignatureError('build.json: отсутствует подпись');
	if (signature.algorithm !== 'ed25519') throw new PluginSignatureError('build.json: алгоритм подписи должен быть ed25519');
	if (typeof signature.keyId !== 'string' || typeof signature.value !== 'string') throw new PluginSignatureError('build.json: некорректная подпись');
	const keys = normalizeTrustedKeys(trustedKeys);
	const publicKey = keys.get(signature.keyId);
	if (!publicKey) throw new PluginSignatureError('build.json подписан неизвестным ключом');
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(signature.value)) throw new PluginSignatureError('build.json: подпись не base64');
	const signatureBytes = Buffer.from(signature.value, 'base64');
	if (signatureBytes.length !== 64 || !verify(null, buildSigningBytes(payload), publicKey, signatureBytes)) {
		throw new PluginSignatureError('build.json: подпись недействительна');
	}
	return payload;
}

/** Общая проверка потребителя: сначала подпись, затем соответствие манифестов и хеш. */
export async function verifyPluginDirectory({ directory, build, trustedKeys }) {
	const payload = verifyBuildManifest(build, trustedKeys);
	let manifest;
	try {
		manifest = JSON.parse(await fs.readFile(path.join(directory, 'plugin.json'), 'utf8'));
	} catch (error) {
		throw new PluginSignatureError(`plugin.json не разбирается: ${error instanceof Error ? error.message : String(error)}`);
	}
	// plugin.json хранит линию в version и номер в build — как читают его программа и сайт.
	if (manifest.id !== payload.id || manifest.version !== payload.line || manifest.build !== payload.build || manifest.apiVersion !== payload.apiVersion) {
		throw new PluginSignatureError('plugin.json не соответствует подписанному build.json');
	}
	if (manifest.hash !== payload.hash) throw new PluginSignatureError('hash в plugin.json не соответствует build.json');
	if (manifest.minApp !== payload.minApp) throw new PluginSignatureError('minApp в plugin.json не соответствует build.json');
	const actualHash = await hashPluginDirectory(directory);
	if (actualHash !== payload.hash) throw new PluginSignatureError(`Хеш содержимого не совпадает: получен ${actualHash}, подписан ${payload.hash}`);
	return payload;
}
