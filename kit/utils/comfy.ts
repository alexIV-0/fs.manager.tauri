// Общее исполнение ComfyUI для AIcomfyUI и AIcomfyUI_v2 (линия 0.3).
// Чистый код плагина: HTTP/fs/AE-машина приходят через MachineContext, пути — ctx.output.

import type { MachineContext } from '../plugin/define';
import type { RunInputs, RunParams } from '../plugin/contract';
import { attemptsExhaustedError, ensureServiceAlive } from './onlineService';
import { baseName, dirName, extName } from './fileName';
import { isAbsolutePath, joinPath } from './filePath';

const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 10000;
const FILE_TYPE_SUFFIXES = new Set(['video', 'image', 'audio', 'latent']);

export interface ComfyInputFile {
	path: string;
	filename: string;
	nodeId: string;
	fieldName: string;
}

function mimeType(filename: string): string {
	const map: Record<string, string> = {
		'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
		'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
		'.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
	};
	return map[extName(filename).toLowerCase()] ?? 'application/octet-stream';
}

/** jsonNavigator-пути и значения связей → overrides и файлы для /v2/run. */
export async function collectComfyInputs(
	call: { inputs: RunInputs; params: RunParams },
	ctx: MachineContext,
): Promise<{ inputFiles: ComfyInputFile[]; overrides: Record<string, Record<string, unknown>> }> {
	const { fs, sendToMW } = ctx.machine;
	const inputFiles: ComfyInputFile[] = [];
	const overrides: Record<string, Record<string, unknown>> = {};
	for (const [key, values] of Object.entries(call.inputs)) {
		const navValue = typeof call.params[key] === 'string' ? call.params[key] : '';
		if (!navValue) continue;
		const colonIdx = navValue.lastIndexOf(':');
		const keysStr = colonIdx !== -1 ? navValue.slice(0, colonIdx) : navValue;
		const typeSuffix = colonIdx !== -1 ? navValue.slice(colonIdx + 1).toLowerCase() : '';
		const jsonKeys = keysStr.split('.').filter(Boolean);
		if (jsonKeys.length < 3 || jsonKeys[1] !== 'inputs') {
			sendToMW('log', { text: `⚠️ Пропущен "${key}": путь не в API-формате (nodeId.inputs.field)` });
			continue;
		}
		const nodeId = jsonKeys[0];
		const fieldName = jsonKeys[jsonKeys.length - 1];
		if (!values.length) continue;
		const rawValue = values[0];
		if (rawValue == null) continue;

		let resolvedFilePath: string | null = null;
		if (await fs.existsFile(rawValue)) resolvedFilePath = rawValue;
		else if (!isAbsolutePath(rawValue)) {
			const abs = joinPath(String(ctx.description.projectPathGD ?? ''), rawValue);
			if (await fs.existsFile(abs)) resolvedFilePath = abs;
		}
		if (!resolvedFilePath && FILE_TYPE_SUFFIXES.has(typeSuffix)) sendToMW('log', { text: `⚠️ Файл не найден: ${rawValue}` });

		if (resolvedFilePath) {
			const filename = baseName(resolvedFilePath);
			inputFiles.push({ path: resolvedFilePath, filename, nodeId, fieldName });
			(overrides[nodeId] ??= {})[fieldName] = filename;
			sendToMW('log', { text: `📁 File [${nodeId}.${fieldName}] = ${filename}` });
		} else {
			let value: unknown = rawValue;
			if (typeSuffix === 'number' || typeSuffix === 'float' || typeSuffix === 'int') {
				const num = Number(rawValue);
				value = Number.isNaN(num) ? rawValue : num;
			} else if (typeSuffix === 'boolean') value = rawValue === 'true';
			else value = String(rawValue);
			(overrides[nodeId] ??= {})[fieldName] = value;
			sendToMW('log', { text: `📝 Override [${nodeId}.${fieldName}] = ${JSON.stringify(value)}` });
		}
	}
	sendToMW('log', { text: `📎 Input files: [${inputFiles.map((f) => f.filename).join(', ') || 'none'}]` });
	return { inputFiles, overrides };
}

export interface ComfyWorkflow {
	baseUrl: string;
	serverToken: string;
	workflowJson: unknown;
	inputFiles: ComfyInputFile[];
	overrides: Record<string, Record<string, unknown>>;
}

/** Проверка сервера, POST /v2/run, polling и скачивание outputs. */
export async function runComfyWorkflow(opts: ComfyWorkflow, ctx: MachineContext): Promise<string[]> {
	const headers: [string, string][] = opts.serverToken ? [['Authorization', opts.serverToken]] : [];
	await ensureServiceAlive(ctx.machine.http, 'ComfyUI', opts.baseUrl, headers);
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		try {
			ctx.machine.sendToMW('log', { text: `🚀 ComfyUI attempt ${attempt}/${MAX_ATTEMPTS}` });
			const fields = [
				{ field: 'workflow_json', value: JSON.stringify(opts.workflowJson) },
				{ field: 'timeout_sec', value: '0' },
			];
			if (Object.keys(opts.overrides).length > 0) fields.push({ field: 'overrides_json', value: JSON.stringify(opts.overrides) });
			const files = opts.inputFiles.map((f) => ({ field: 'input_files', path: f.path, mime: mimeType(f.filename), filename: f.filename }));
			ctx.machine.sendToMW('log', { text: `📨 POST ${opts.baseUrl}/v2/run` });
			const res = await ctx.machine.http.upload(`${opts.baseUrl}/v2/run`, { files, fields, headers });
			if (res.status !== 202) throw new Error(`POST /v2/run failed (${res.status}): ${res.body}`);
			const enqueue = JSON.parse(res.body);
			const jobId: string = enqueue.job_id;
			ctx.machine.sendToMW('log', { text: `📦 Job accepted: ${jobId} (status: ${enqueue.status}, status_url: ${enqueue.status_url || 'n/a'})` });
			return await pollAndDownload(opts, ctx, jobId, enqueue.status_url || null);
		} catch (error: any) {
			ctx.machine.sendToMW('log', { text: `❌ Attempt ${attempt} failed: ${error?.message ?? String(error)}` });
			if (attempt >= MAX_ATTEMPTS) throw attemptsExhaustedError('ComfyUI', MAX_ATTEMPTS, error);
			ctx.machine.sendToMW('log', { text: '🔁 Retrying in 5s…' });
			await new Promise((resolve) => setTimeout(resolve, 5000));
		}
	}
	return [];
}

async function pollAndDownload(opts: ComfyWorkflow, ctx: MachineContext, jobId: string, statusUrl: string | null): Promise<string[]> {
	const statusPath = statusUrl?.startsWith('/') ? statusUrl : `/v2/jobs/${jobId}`;
	const statusFullUrl = `${opts.baseUrl}${statusPath}`;
	const headers: [string, string][] = opts.serverToken ? [['Authorization', opts.serverToken]] : [];
	ctx.machine.sendToMW('log', { text: `🔍 Polling: ${statusFullUrl}` });
	let lastStatus = '';
	while (true) {
		ctx.signal.throwIfAborted();
		await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
		const statusRes = await ctx.machine.http.fetch(statusFullUrl, { headers });
		if (!statusRes.ok) throw new Error(`GET ${statusPath} failed: ${statusRes.status}`);
		let statusData: any;
		try {
			statusData = JSON.parse(statusRes.body);
		} catch {
			ctx.machine.sendToMW('log', { text: '⚠️ Failed to parse status response, retrying...' });
			continue;
		}
		const status = String(statusData.status || '').toLowerCase();
		const progress = Number(statusData.progress ?? 0);
		ctx.progress(`${String(ctx.description.curItem ?? '')} — ${progress}%`);
		if (status !== lastStatus) {
			ctx.machine.sendToMW('log', { text: `🔄 Job [${jobId}] status: ${status} (${progress}%)` });
			lastStatus = status;
		}
		if (status === 'done') {
			ctx.machine.sendToMW('log', { text: `📋 Full status response:\n${JSON.stringify(statusData, null, 2)}` });
			return await downloadOutputs(statusData.outputs, opts, ctx);
		}
		if (status === 'failed' || status === 'error' || status === 'cancelled') throw new Error(`Job ${jobId} failed: ${statusData.error || 'Unknown error'}`);
	}
}

async function downloadOutputs(
	outputs: Array<{ url: string; filename: string; output_type: string }>,
	opts: ComfyWorkflow,
	ctx: MachineContext,
): Promise<string[]> {
	const results: string[] = [];
	const usedNames = new Set<string>();
	const serverNames = outputs.map((o) => o.filename);
	const headers: [string, string][] = opts.serverToken ? [['Authorization', opts.serverToken]] : [];
	for (const output of outputs) {
		const fileUrl = output.url.startsWith('http') ? output.url : `${opts.baseUrl}${output.url}`;
		const serverExt = extName(output.filename);
		const allocated = await ctx.output({ ext: serverExt, from: output.filename, fromList: serverNames });
		const base = baseName(allocated, serverExt);
		let fileName = baseName(allocated);
		let targetPath = allocated;
		let dup = 1;
		while (usedNames.has(fileName)) {
			fileName = `${base}_${dup}${serverExt}`;
			targetPath = joinPath(dirName(allocated), fileName);
			dup++;
		}
		usedNames.add(fileName);

		ctx.machine.sendToMW('log', { text: `⬇️ Downloading: ${output.filename} → ${fileName}` });
		ctx.machine.sendToMW('log', { text: `   URL: ${fileUrl}` });
		const startTime = Date.now();
		await ctx.machine.http.download(fileUrl, targetPath, { headers });
		const size = (await ctx.machine.fs.stat(targetPath)).size;
		const durationMs = Date.now() - startTime;
		ctx.machine.sendToMW('log', { text: `✅ Saved (${(size / 1024 / 1024).toFixed(2)} MB in ${(durationMs / 1000).toFixed(1)}s): ${targetPath}` });
		results.push(targetPath);
	}
	return results;
}
