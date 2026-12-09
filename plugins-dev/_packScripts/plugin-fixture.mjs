// Локальные временные фикстуры для автотестов выпуска. Закрытые ключи создаются
// заново в памяти и никогда не записываются в репозиторий.

import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from './build-plugin-v2.js';
import { buildSigningBytes, signBuildManifest } from './plugin-signature.js';

export const fixtureRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function temporaryKeyPair() {
	const { privateKey, publicKey } = generateKeyPairSync('ed25519');
	return {
		privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }),
		publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }),
	};
}

export async function makeSignedPluginFixture({ id = 'fileInfo', buildNumber = 1, keyPair = temporaryKeyPair() } = {}) {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), `ffw-signed-${id}-`));
	const pluginDir = path.join(fixtureRoot, 'plugins-dev', id);
	const source = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	try {
		const result = await buildPluginV2({ root: fixtureRoot, pluginDir, manifest: source, buildNumber, outputRoot });
		const build = signBuildManifest(result.build, keyPair.privateKeyPem);
		await fs.writeFile(path.join(result.outDir, 'build.json'), buildSigningBytes(build));
		await fs.writeFile(path.join(result.outDir, 'build.json.sig'), JSON.stringify(build.signature) + '\n');
		return {
			...result,
			build,
			keyPair,
			cleanup: () => fs.rm(outputRoot, { recursive: true, force: true }),
		};
	} catch (error) {
		await fs.rm(outputRoot, { recursive: true, force: true });
		throw error;
	}
}
