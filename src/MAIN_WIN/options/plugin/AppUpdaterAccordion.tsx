import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@kit/ui/accordion';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { AlertCircle, CheckCircle, Download, Loader2, RefreshCw } from 'lucide-react';
import { loadSystemPlugin } from '@/PluginAPI/loader';
// updater — не нода, ctx ему передать некому: подставляем host-сервисы сами.
import { hostServices } from '@/PluginAPI/host';
import { getVersion } from '@tauri-apps/api/app';
import { check as checkUpdate } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

interface GithubAsset {
	name: string;
	browser_download_url: string;
	size: number;
}

interface GithubRelease {
	id: number;
	tag_name: string;
	name: string;
	body: string;
	published_at: string;
	prerelease: boolean;
	assets: GithubAsset[];
}

interface UpdaterMod {
	fetchReleases: (owner: string, repo: string, http: typeof hostServices.http) => Promise<GithubRelease[]>;
	downloadAndOpen: (
		url: string,
		filename: string,
		http: typeof hostServices.http,
		paths: typeof hostServices.paths,
		system: typeof hostServices.system,
	) => Promise<string>;
	getPlatformAsset: (assets: GithubAsset[]) => GithubAsset | null;
	compareVersions: (a: string, b: string) => number;
	normalizeVersion: (tag: string) => string;
}

const OWNER = 'alexIV-0';
const REPO = 'fs.manager.releases';
const PLUGIN_VERSION = '1.0.0';

// Значение единственного пункта аккордеона (Radix Accordion различает пункты по value).
const ITEM = 'app-updates';
// Маленькая метка у релиза: pre / current / new.
const RELEASE_BADGE = 'h-4 border-transparent px-1.5 py-0 text-[0.6rem] font-normal';

/** Круговой ход установки с процентом в середине. */
function RingProgress({ value }: { value: number }) {
	const r = 8;
	const length = 2 * Math.PI * r;
	return (
		<span className='relative inline-flex h-5 w-5'>
			<svg viewBox='0 0 20 20' className='h-5 w-5 -rotate-90'>
				<circle cx='10' cy='10' r={r} fill='none' strokeWidth='2' className='stroke-secondary' />
				<circle
					cx='10'
					cy='10'
					r={r}
					fill='none'
					strokeWidth='2'
					strokeLinecap='round'
					className='stroke-primary transition-[stroke-dashoffset]'
					strokeDasharray={length}
					strokeDashoffset={length * (1 - value / 100)}
				/>
			</svg>
			<span className='absolute inset-0 flex items-center justify-center text-[0.55rem] text-ws-3'>{value}</span>
		</span>
	);
}

export const AppUpdaterAccordion: React.FC = () => {
	const [expanded, setExpanded] = useState(false);
	const [currentVersion, setCurrentVersion] = useState('');
	const [releases, setReleases] = useState<GithubRelease[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [installing, setInstalling] = useState<string | null>(null);
	const [installed, setInstalled] = useState<string | null>(null);
	const [progress, setProgress] = useState<number | null>(null);

	const modRef = useRef<UpdaterMod | null>(null);

	useEffect(() => {
		getVersion().then(setCurrentVersion).catch(() => {});
	}, []);

	// Тихая автопроверка последней версии при монтировании — чтобы в шапке аккордеона
	// сразу показать "v{current} / v{latest}" без раскрытия. Ошибки игнорируем
	// (например, нет сети) — в этом случае latest просто не покажется.
	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				if (!modRef.current) {
					modRef.current = await loadSystemPlugin('updater', PLUGIN_VERSION);
				}
				const data = await modRef.current!.fetchReleases(OWNER, REPO, hostServices.http);
				if (!cancelled) setReleases((prev) => (prev.length === 0 ? data : prev));
			} catch {
				/* silent */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, []);

	// Самый свежий не-prerelease релиз из загруженного списка.
	const latestStable = releases.find((r) => !r.prerelease) ?? releases[0];
	const latestTag = latestStable ? latestStable.tag_name.replace(/^v/, '') : '';
	const hasUpdate =
		!!latestTag &&
		!!currentVersion &&
		!!modRef.current &&
		modRef.current.compareVersions(latestTag, currentVersion) > 0;

	const loadReleases = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			if (!modRef.current) {
				modRef.current = await loadSystemPlugin('updater', PLUGIN_VERSION);
			}
			const mod = modRef.current!;
			const data = await mod.fetchReleases(OWNER, REPO, hostServices.http);
			setReleases(data);
		} catch (e: any) {
			setError(e?.message ?? 'Failed to fetch releases');
		} finally {
			setLoading(false);
		}
	}, []);

	const handleExpand = (isExpanded: boolean) => {
		setExpanded(isExpanded);
		if (isExpanded && releases.length === 0 && !loading) {
			loadReleases();
		}
	};

	// Качаем подписанный бандл нативным апдейтером и накатываем его поверх
	// текущей установки + релончим. Работает только если в репо лежит latest.json
	// с подписями (см. tauri.conf.json/plugins/updater).
	// Возвращает true если native установка прошла; false если latest.json нет
	// или версия из latest.json не совпадает с запрошенным релизом — тогда
	// падаем в fallback на скачивание DMG/EXE.
	const tryNativeInstall = async (release: GithubRelease): Promise<boolean> => {
		try {
			const update = await checkUpdate();
			if (!update) return false; // latest.json не настроен или нет апдейта
			// Проверяем что native-апдейт указывает на ту же версию что выбрал юзер.
			// Если в latest.json другая версия — не путаем юзера, fallback.
			const nativeVer = update.version.replace(/^v/, '');
			const wantVer = release.tag_name.replace(/^v/, '');
			if (nativeVer !== wantVer) return false;

			let total = 0;
			let downloaded = 0;
			await update.downloadAndInstall((event) => {
				if (event.event === 'Started') {
					total = event.data.contentLength ?? 0;
					setProgress(0);
				} else if (event.event === 'Progress') {
					downloaded += event.data.chunkLength;
					if (total > 0) setProgress(Math.min(100, Math.round((downloaded / total) * 100)));
				} else if (event.event === 'Finished') {
					setProgress(100);
				}
			});
			await relaunch(); // приложение перезапустится — дальше код не выполнится
			return true;
		} catch (e) {
			console.warn('[AppUpdater] native install failed, falling back:', e);
			return false;
		}
	};

	const handleInstall = async (release: GithubRelease) => {
		if (!modRef.current) return;
		const asset = modRef.current.getPlatformAsset(release.assets);
		if (!asset) {
			setError(`No installer found for your platform in ${release.tag_name}`);
			return;
		}
		setInstalling(release.tag_name);
		setInstalled(null);
		setProgress(null);
		try {
			// Сначала пробуем тихую native-установку (если есть latest.json + подпись).
			const nativeOk = await tryNativeInstall(release);
			if (nativeOk) {
				setInstalled(release.tag_name);
				return;
			}
			// Fallback: скачиваем DMG/EXE/AppImage и открываем системно.
			setProgress(null);
			await modRef.current.downloadAndOpen(asset.browser_download_url, asset.name, hostServices.http, hostServices.paths, hostServices.system);
			setInstalled(release.tag_name);
		} catch (e: any) {
			setError(`Install failed: ${e?.message ?? e}`);
		} finally {
			setInstalling(null);
			setProgress(null);
		}
	};

	const isNewer = (tag: string) => {
		if (!modRef.current || !currentVersion) return false;
		return modRef.current.compareVersions(modRef.current.normalizeVersion(tag), currentVersion) > 0;
	};

	const isCurrent = (tag: string) => {
		if (!modRef.current || !currentVersion) return false;
		return modRef.current.compareVersions(modRef.current.normalizeVersion(tag), currentVersion) === 0;
	};

	return (
		<Accordion
			type='single'
			collapsible
			value={expanded ? ITEM : ''}
			onValueChange={(value) => handleExpand(value === ITEM)}
			className='mb-2 shrink-0'
		>
			<AccordionItem value={ITEM} className='rounded border border-border bg-ws-panel'>
				<AccordionTrigger className='min-h-10 px-4 py-0 hover:no-underline [&>svg]:text-ws-4'>
					{/* Обёртка: поворот при раскрытии касается только стрелки аккордеона, а не иконки слева. */}
					<span className='flex flex-1 items-center gap-3'>
						<RefreshCw size={14} className='text-primary' />
						<span className='text-[0.8rem] font-medium text-ws-2'>App Updates</span>
						{currentVersion && (
							<Badge variant='outline' className='h-[1.125rem] border-none bg-ws-raised px-1.5 py-0 text-[0.65rem] font-normal text-ws-4'>
								{hasUpdate ? (
									<span className='inline-flex items-center gap-1'>
										<span>{`v${currentVersion}`}</span>
										<span className='text-ws-5'>/</span>
										<span className='font-semibold text-success'>{`v${latestTag}`}</span>
									</span>
								) : (
									`v${currentVersion}`
								)}
							</Badge>
						)}
					</span>
				</AccordionTrigger>

				<AccordionContent className='border-t border-border p-0'>
					{/* Toolbar */}
					<div className='flex items-center justify-between border-b border-border px-4 py-1.5'>
						<span className='text-[0.72rem] text-ws-5'>{loading ? 'Loading releases...' : `${releases.length} releases`}</span>
						<Tooltip>
							<TooltipTrigger asChild>
								<button
									type='button'
									onClick={loadReleases}
									disabled={loading}
									className='flex text-ws-4 hover:text-primary disabled:pointer-events-none disabled:text-ws-5'
								>
									<RefreshCw size={13} />
								</button>
							</TooltipTrigger>
							<TooltipContent className='text-xs'>Refresh</TooltipContent>
						</Tooltip>
					</div>

					{/* Error */}
					{error && (
						<div className='flex items-center gap-2 px-4 py-2 text-destructive'>
							<AlertCircle size={13} />
							<span className='text-[0.72rem]'>{error}</span>
						</div>
					)}

					{/* Release list */}
					<div className='max-h-[260px] overflow-y-auto'>
						{loading && releases.length === 0 ? (
							<div className='flex justify-center py-4'>
								<Loader2 size={20} className='animate-spin text-primary' />
							</div>
						) : releases.length === 0 && !loading ? (
							<div className='px-4 py-3'>
								<span className='text-[0.72rem] text-ws-5'>No releases found. Push to GitHub to publish a release.</span>
							</div>
						) : (
							releases.map((release) => {
								const current = isCurrent(release.tag_name);
								const newer = isNewer(release.tag_name);
								const isInstallingThis = installing === release.tag_name;
								const wasInstalled = installed === release.tag_name;
								const hasAsset = modRef.current ? Boolean(modRef.current.getPlatformAsset(release.assets)) : true;
								const idle = !isInstallingThis && !wasInstalled && hasAsset;

								return (
									<div
										key={release.id}
										className={cn(
											'flex items-center gap-3 border-b border-border px-4 py-1.5 last:border-b-0',
											current ? 'bg-primary/[0.06]' : 'bg-transparent',
										)}
									>
										{/* Version */}
										<div className='min-w-[70px]'>
											<span className={cn('text-[0.78rem]', current ? 'font-semibold text-primary' : 'font-normal text-ws-2')}>
												{release.tag_name}
											</span>
										</div>

										{/* Date */}
										<span className='flex-1 text-[0.68rem] text-ws-5'>{new Date(release.published_at).toLocaleDateString()}</span>

										{/* Badges */}
										{release.prerelease && (
											<Badge variant='outline' className={cn(RELEASE_BADGE, 'bg-ws-raised text-ws-4')}>
												pre
											</Badge>
										)}
										{current && (
											<Badge variant='outline' className={cn(RELEASE_BADGE, 'bg-primary/15 text-primary')}>
												current
											</Badge>
										)}
										{newer && !current && (
											<Badge variant='outline' className={cn(RELEASE_BADGE, 'bg-success/15 text-success')}>
												new
											</Badge>
										)}

										{/* Install button */}
										{!current && (
											<Tooltip>
												<TooltipTrigger asChild>
													<span
														onClick={() => !isInstallingThis && !wasInstalled && hasAsset && handleInstall(release)}
														className={cn(
															'flex',
															idle ? 'cursor-pointer hover:text-primary' : 'cursor-default',
															wasInstalled ? 'text-success' : !hasAsset ? 'text-ws-5 opacity-60' : 'text-ws-4',
														)}
													>
														{isInstallingThis ? (
															progress !== null ? (
																<RingProgress value={progress} />
															) : (
																<Loader2 size={14} className='animate-spin text-primary' />
															)
														) : wasInstalled ? (
															<CheckCircle size={14} />
														) : (
															<Download size={14} />
														)}
													</span>
												</TooltipTrigger>
												<TooltipContent className='text-xs'>
													{!hasAsset ? 'No installer for your platform' : wasInstalled ? 'Installer opened' : 'Download & install'}
												</TooltipContent>
											</Tooltip>
										)}
									</div>
								);
							})
						)}
					</div>

					{/* After install hint — показывается только в fallback-режиме (без latest.json).
					    При native установке приложение релончится автоматически и эта подсказка не успеет
					    отрисоваться. */}
					{installed && (
						<div className='border-t border-border px-4 py-2'>
							<span className='text-[0.7rem] text-ws-4'>Installer opened. Complete installation and restart the app.</span>
						</div>
					)}
				</AccordionContent>
			</AccordionItem>
		</Accordion>
	);
};
