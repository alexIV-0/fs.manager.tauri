// Проверка ctx.postLog и ctx.ffmpeg.caps() на реальном hostServices.
// IPC подменён локальным модулем; сеть и приложение не запускаются.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = await esbuild.build({
	stdin: {
		resolveDir: root,
		sourcefile: 'check-plugin-context.ts',
		loader: 'ts',
		contents: `
			import assert from 'node:assert/strict';
			import { hostServices } from './src/PluginAPI/host';
			import { setHwCaps } from './src/Utils/hwaccel';
			const caps = { encoders: [{ id: 'h264_test', codec: 'h264', backend: 'test', quality_mode: 'cq' }] };
			setHwCaps(caps);
			assert.deepEqual(hostServices.ffmpeg.caps(), caps);
			const record = { ts: 1, publishedAt: 2, platform: 'test', account: 'account', file: 'a.mp4', mode: 'test', permalink: 'local:test', status: 'published' };
			await hostServices.postLog({ ...record, projectPath: '/project' });
			const calls = globalThis.__ctxTestCalls;
			assert.equal(calls.length, 1);
			assert.match(calls[0].filePath, new RegExp('^/project/options/_post/[0-9]{2}[.][0-9]{4}[.]jsonl$'));
			assert.deepEqual(JSON.parse(calls[0].content.trim()), record);
			console.log('ctx.postLog + ctx.ffmpeg.caps(): OK (mock IPC, network: not used)');
		`,
	},
	bundle: true,
	platform: 'node',
	format: 'esm',
	target: 'node20',
	write: false,
	plugins: [{
		name: 'local-ipc-fixture',
		setup(build) {
			build.onResolve({ filter: /(^|\/)tauri-api$/ }, () => ({ path: 'tauri-api', namespace: 'fixture' }));
			build.onResolve({ filter: /(^|\/)storageSeam$/ }, () => ({ path: 'storageSeam', namespace: 'fixture' }));
			build.onResolve({ filter: /(^|\/)projectFonts$/ }, () => ({ path: 'projectFonts', namespace: 'fixture' }));
			build.onResolve({ filter: /^@\/Utils\/specta$/ }, () => ({ path: 'specta', namespace: 'fixture' }));
			build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: id }) => {
				if (id === 'tauri-api') return { loader: 'ts', contents: `export const tauriAPI = { invoke: async () => { throw new Error('unexpected IPC'); } };` };
				if (id === 'storageSeam') return { loader: 'ts', contents: `export const ensureLocal = async (p) => p; export const listFolder = async () => ({ files: [], jsonl: [] });` };
				if (id === 'projectFonts') return { loader: 'ts', contents: `export const ensureProjectFont = async () => null; export const normalizeFontName = (s) => s; export const projectFontsDir = (p) => p;` };
				return { loader: 'ts', contents: `
					globalThis.__ctxTestCalls = [];
					export const unwrap = (r) => r.status === 'ok' ? r.data : (() => { throw new Error(r.error ?? 'IPC'); })();
					export const commands = {
						appendFile: async (filePath, content) => { globalThis.__ctxTestCalls.push({ filePath, content }); return { status: 'ok', data: 0 }; },
						checkFilePath: async () => ({ status: 'ok', data: false }),
						writeFileAtomic: async () => ({ status: 'ok', data: undefined }),
						readFileSync: async () => ({ status: 'ok', data: '' }),
					};
				` };
			});
		},
	}],
});
const code = result.outputFiles[0].text;
await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
