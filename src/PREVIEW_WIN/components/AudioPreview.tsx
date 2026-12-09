import { useEffect, useRef, useState } from 'react';
import { useWavesurfer } from '@wavesurfer/react';
import { toFileUrl, formatTime } from '@/Utils/mediaUtils';
import { commands } from '@/Utils/specta';

const WAVE_H = 180;
const CONTROLS_H = 68;
const WINDOW_W = 640;

function VolumeIcon({ volume }: { volume: number }) {
	if (volume === 0) return <span>🔇</span>;
	if (volume < 0.4) return <span>🔈</span>;
	if (volume < 0.8) return <span>🔉</span>;
	return <span>🔊</span>;
}

export function AudioPreview({ filePath }: { filePath: string }) {
	const containerRef = useRef<HTMLDivElement>(null);
	const volumeRef = useRef<HTMLDivElement>(null);
	const draggingVolRef = useRef(false);

	const [volume, setVolume] = useState(1);
	const [duration, setDuration] = useState(0);

	// WaveSurfer декодит файл целиком и рисует waveform. Клик/драг по волне = seek
	// (interact/dragToSeek), поэтому отдельный прогресс-бар больше не нужен.
	const { wavesurfer, isPlaying, currentTime } = useWavesurfer({
		container: containerRef,
		url: toFileUrl(filePath),
		height: WAVE_H,
		// Цвета волны — hex: WaveSurfer рисует на canvas, CSS-переменные темы он не понимает.
		waveColor: '#3a4a52',
		progressColor: '#4fc3f7',
		cursorColor: '#fff',
		cursorWidth: 1,
		barWidth: 2,
		barGap: 1,
		barRadius: 2,
		dragToSeek: true,
		normalize: true,
	});

	// Фиксированный размер окна (аудио не имеет аспекта — aspect_ratio не передаём).
	useEffect(() => {
		commands.previewResize({ width: WINDOW_W, height: WAVE_H + CONTROLS_H });
	}, []);

	// На готовности: длительность + автоплей.
	useEffect(() => {
		if (!wavesurfer) return;
		const onReady = () => {
			setDuration(wavesurfer.getDuration());
			wavesurfer.setVolume(volume);
			wavesurfer.play().catch(() => {});
		};
		wavesurfer.on('ready', onReady);
		return () => {
			wavesurfer.un('ready', onReady);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [wavesurfer]);

	// Применяем громкость к инстансу.
	useEffect(() => {
		wavesurfer?.setVolume(volume);
	}, [volume, wavesurfer]);

	// Drag громкости.
	useEffect(() => {
		const onMove = (e: MouseEvent) => {
			if (draggingVolRef.current && volumeRef.current) {
				const rect = volumeRef.current.getBoundingClientRect();
				setVolume(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
			}
		};
		const onUp = () => {
			draggingVolRef.current = false;
		};
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		return () => {
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
	}, []);

	const togglePlay = () => wavesurfer?.playPause();

	const handleVolumeDown = (e: React.MouseEvent<HTMLDivElement>) => {
		if (!volumeRef.current) return;
		draggingVolRef.current = true;
		const rect = volumeRef.current.getBoundingClientRect();
		setVolume(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
	};

	// Колёсико мыши регулирует громкость.
	const handleWheel = (e: React.WheelEvent) => {
		e.preventDefault();
		setVolume((v) => Math.max(0, Math.min(1, v - e.deltaY * 0.001)));
	};

	// Размеры волны и панели — в style: от них считается размер окна (previewResize).
	return (
		<div className='flex h-screen select-none flex-col bg-ws-well' onWheel={handleWheel}>
			{/* Waveform (клик/драг = seek) */}
			<div ref={containerRef} className='w-full shrink-0 cursor-pointer' style={{ height: WAVE_H }} />

			{/* Панель управления */}
			<div className='flex shrink-0 items-center gap-3 border-t border-border/50 bg-background px-4' style={{ height: CONTROLS_H }}>
				<button
					onClick={togglePlay}
					className='flex h-[32px] w-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-ws-control text-[0.8125rem] text-ws-2 outline-none'
				>
					{isPlaying ? '⏸' : '▶'}
				</button>
				<span className='font-mono text-xs text-ws-4'>
					{formatTime(currentTime)} / {formatTime(duration)}
				</span>

				<div className='flex-1' />

				{/* Громкость */}
				<div className='flex items-center gap-1.5'>
					<span className='text-sm leading-none'>
						<VolumeIcon volume={volume} />
					</span>
					<div ref={volumeRef} onMouseDown={handleVolumeDown} className='relative flex h-5 w-[80px] cursor-pointer items-center'>
						<div className='absolute h-[3px] w-full rounded-2 bg-ws-raised'>
							<div className='h-full rounded-2 bg-ws-3' style={{ width: `${volume * 100}%` }} />
						</div>
						<div
							className='pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ws-2'
							style={{ left: `${volume * 100}%` }}
						/>
					</div>
				</div>
			</div>
		</div>
	);
}
