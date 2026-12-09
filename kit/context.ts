// Общий типовой контракт ctx для программы и исходников плагинов.
// Значений и IPC здесь нет: реализация сервисов остаётся в src/PluginAPI/host.ts.
import type { HwCaps } from './media/hwEncode';

export interface Stat { size: number; mtimeMs: number; atimeMs: number; ctimeMs: number; birthtimeMs: number; isFile: boolean; isDir: boolean; isSymlink: boolean }
export interface FileInfo { path: string; name: string; size: number; isDir: boolean; isFile: boolean; modified?: number; created?: number; extension: string }
export interface CopyMoveOptions { overwrite?: boolean }
export interface SearchPattern { type: 'files' | 'folders'; ext: string[] }
export interface HttpResponse { status: number; ok: boolean; body: string }
export interface UploadFile { field: string; path: string; mime?: string; filename?: string }
export interface UploadField { field: string; value: string }
export interface FfprobeStream {
	codec_type: 'video' | 'audio' | 'subtitle' | string;
	codec_name?: string; profile?: string; level?: number; pix_fmt?: string;
	width?: number; height?: number; r_frame_rate?: string; avg_frame_rate?: string;
	time_base?: string; duration?: string; duration_ts?: number; sample_aspect_ratio?: string;
	display_aspect_ratio?: string; color_range?: string; color_space?: string;
	color_primaries?: string; color_transfer?: string; sample_rate?: string; channels?: number;
	channel_layout?: string; bit_rate?: string; [key: string]: any;
}
export interface FfmpegExecOptions { durationSec?: number; nodeId?: string; statusText?: string; runLane?: string }
export interface FfmpegExecResult { exit_code: number; stdout: string; stderr: string; killed: boolean }
export interface VideoFileInfo {
	durationInSeconds: number; durationInTimcode: string; fps: number;
	avg_frame_rate?: string; r_frame_rate?: string; time_base?: string;
	width: number; height: number; rotation: number; displayWidth: number; displayHeight: number;
	codec_name: string; profile?: string; level?: number; pix_fmt?: string;
	color_range?: string; color_space?: string; color_primaries?: string; color_transfer?: string;
	sar?: string; dar?: string; hasAudio: boolean; hasVideo: boolean;
	audioCodec?: string; audioSampleRate?: number; audioChannels?: number;
	audioChannelLayout?: string; audioBitrate?: number;
}
export interface ExecOptions { cwd?: string; env?: Record<string, string>; nodeId?: string }
export interface ExecResult { stdout: string; stderr: string; exit_code: number; killed: boolean }
export interface AEResult { success: boolean; data?: any; error?: string; temp_script_path?: string }
export interface RunScriptInAEArgs {
	aePath: string; scriptPath: string; inObj: Record<string, any>; tempDir?: string;
	keepTempFiles?: boolean; timeoutSec?: number; killPreviousInstance?: boolean; runLane?: string;
}
export interface SystemFont { name: string; path: string; loadable: boolean }
export interface AccountInfo {
	name: string;
	channels?: Array<{ id?: number | string; username?: string; title?: string; topics?: Array<{ name?: string; threadId?: number }> }>;
	[key: string]: any;
}
export interface VaultAccountMeta {
	slug: string; label: string; source: string; hint: string; secretVersion: number;
	expiresAt: number | null; updatedAt: number; expired: boolean; baseUrl: string;
	owner: string; hasSecret: boolean; stale: boolean; loaded: boolean;
	taskId: string | null; accountId: string; authScheme: string; apiOrigins: string[];
}
export type SendFn = (type: string, payload: any) => void;
export interface PluginMasks { format(opts: { string: string; file?: string; strict?: boolean }): string }
export interface PostRecord {
	ts: number; publishedAt: number; project?: string; platform: string; account: string;
	file: string; mode: string; ownerId?: number; videoId?: number | string; postId?: number;
	chatId?: string | number; channel?: string; messageId?: number; permalink: string;
	status: string; error?: string;
}
export type PostLogEntry = PostRecord & { projectPath: string };

export interface PluginFsService {
	exists(path: string): Promise<boolean>;
	existsFile(path: string): Promise<boolean>;
	existsFolder(path: string): Promise<boolean>;
	local(path: string): Promise<string>;
	localAll(paths: string[]): Promise<string[]>;
	read(path: string): Promise<string>;
	write(path: string, content: string): Promise<any>;
	append(path: string, content: string): Promise<any>;
	copy(src: string, dst: string, opts?: CopyMoveOptions): Promise<void>;
	move(src: string, dst: string, opts?: CopyMoveOptions): Promise<void>;
	copyFromCloud(src: string, dst: string, overwriteOldest?: boolean): Promise<{ action: 'copied' | 'skippedExists' | 'skippedUpToDate'; bytes: number | null; hydrated: boolean }>;
	remove(path: string): Promise<boolean>;
	mkdir(path: string): Promise<void>;
	stat(path: string): Promise<Stat>;
	info(path: string): Promise<FileInfo>;
	isSourceNewer(src: string, dst: string): Promise<boolean>;
	someFromFolder(folder: string, search?: SearchPattern[]): Promise<{ files: string[]; folders: string[] }>;
	recursiveFind(folder: string, search?: SearchPattern[]): Promise<{ files: string[]; folders: string[] }>;
	filesByExt(folder: string, exts: string[], recursive?: boolean): Promise<string[]>;
	folders(folder: string, recursive?: boolean): Promise<string[]>;
	hash(path: string, algo?: 'sha256' | 'sha1' | 'md5'): Promise<string>;
	_hashRaw(path: string, algo?: 'sha256' | 'sha1' | 'md5'): Promise<string>;
	toFetchUrl(path: string): string;
	writeBytes(path: string, bytes: ArrayBuffer | Uint8Array): Promise<number>;
}
export interface PluginHttpService {
	fetch(url: string, opts?: { method?: string; headers?: [string, string][]; body?: string }): Promise<HttpResponse>;
	upload(url: string, opts?: { files?: UploadFile[]; fields?: UploadField[]; headers?: [string, string][] }): Promise<HttpResponse>;
	download(url: string, dest: string, opts?: { headers?: [string, string][]; nodeId?: string; statusText?: string; externalOnly?: boolean }): Promise<number>;
}
export interface PluginFfmpegService {
	probe(filePath: string): Promise<FfprobeStream[]>;
	rotation(video?: FfprobeStream): number;
	pickVideo(streams: FfprobeStream[]): FfprobeStream | undefined;
	pickAudio(streams: FfprobeStream[]): FfprobeStream | undefined;
	getInfo(filePath: string): Promise<VideoFileInfo>;
	exec(args: string[], opts?: FfmpegExecOptions): Promise<FfmpegExecResult>;
	run(command: { command: string[]; duration?: number; text?: string; nodeId?: string }): Promise<FfmpegExecResult>;
	thumbnail(filePath: string, timestampSec?: number): Promise<string>;
	getFfmpegPath(): Promise<string>;
	getFfprobePath(): Promise<string>;
	detectScenes(filePath: string): Promise<number[]>;
	detectBlackFrames(filePath: string, amount?: number): Promise<number[]>;
	/** Снимок аппаратных возможностей этой программы; null — проба не прошла. */
	caps(): HwCaps | null;
}
export type PluginExec = (cmd: string, args?: string[], opts?: ExecOptions) => Promise<ExecResult>;
export interface PluginAeService { runScript(args: RunScriptInAEArgs): Promise<AEResult>; launchWithScript(aePath: string, scriptPath: string): Promise<void> }
export interface PluginPathsService {
	optionsFolder(): Promise<string>; join(segments: string[]): Promise<string>; tmpdir(): Promise<string>;
	pluginsDev(): Promise<string>; pluginInstallPath(pluginId: string, version?: string): Promise<string | null>; platformTarget(): Promise<string>;
}
export interface PluginSystemService { cpuCount(): Promise<number>; openPath(targetPath: string): Promise<unknown> }
export interface PluginFontsService {
	list(): Promise<SystemFont[]>; find(fontName: string, projectPath?: string): Promise<SystemFont | null>;
	dir(): Promise<string>; projectDir(projectPath: string): string; ensure(fontName: string, projectPath?: string): Promise<SystemFont | null>;
}
export interface PluginAccountsService { list(mainFolderName: string, platform: string): Promise<AccountInfo[]>; getToken(mainFolderName: string, platform: string, name: string): Promise<string> }
export interface PluginVaultService {
	list(slug: string, taskId?: string | null): Promise<VaultAccountMeta[]>; account(slug: string, label: string, taskId?: string | null): Promise<VaultAccountMeta>;
	getSecret(slug: string, label: string, taskId?: string | null): Promise<Record<string, string>>; getSecretValue(slug: string, label: string, taskId?: string | null): Promise<string>;
	reportUsage(taskId: string, entries: Array<{ service: string; unit: string; units: number }>): Promise<{ recorded: number; duplicate: number; unknown: string[]; unpriced: string[]; noRate: string[] }>;
}
export interface PluginTelegramService { baseUrl(): Promise<string> }

export interface PluginHostServices {
	fs: PluginFsService;
	http: PluginHttpService;
	ffmpeg: PluginFfmpegService;
	exec: PluginExec;
	ae: PluginAeService;
	paths: PluginPathsService;
	system: PluginSystemService;
	fonts: PluginFontsService;
	accounts: PluginAccountsService;
	vault: PluginVaultService;
	telegram: PluginTelegramService;
	/** Дописать запись журнала автопостинга через IPC программы. */
	postLog(entry: PostLogEntry): Promise<void>;
}

export interface PluginContext extends PluginHostServices {
	itemId: string; stepId?: string; signal: AbortSignal; pluginId: string; pluginVersion: string; pluginPath?: string;
	log(level: 'info' | 'warn' | 'error' | 'debug', text: string, meta?: any): void;
	send: SendFn; sendToMW: SendFn;
	/** @deprecated Для новых сборок используйте ctx.ffmpeg.caps(). */
	hwCaps: HwCaps | null;
	masks: PluginMasks;
	invoke(command: string, args?: Record<string, unknown>): Promise<any>;
}
