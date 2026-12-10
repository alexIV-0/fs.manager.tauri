// Номер версии в шапке ноды (справа, после запуска) — кнопка: по клику справка о плагине. Ноду можно переименовать
// (двойной клик по имени), и тогда по шапке уже не понять, что это за нода. Справка берёт
// данные из определения плагина, а не из ноды: имя и версию, исходное описание.
// У v2 описание — `node.json` (ru), у v1 — исходный `comment` из ui.json, а не тот, что
// человек мог переписать в ноде.
//
// Поповер — как у «?» полей (`CustomTooltip`): по клику, закрывается кликом снаружи и Esc;
// текст — тот же `TooltipBody` (markdown и HTML старых плагинов).

import { useMemo, useRef, useState } from 'react';
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '@kit/ui/popover';
import { getNodeDefinitions, useNodeDefinitionsRevision } from '@/NODE_WIN/definitions';
import { TooltipBody } from '../properties/CustomTooltip';

type DefinitionLike = {
	pluginId?: string;
	pluginVersion?: string;
	pluginName?: string;
	pluginDescription?: string;
	data?: { label?: string; comment?: string };
};

/**
 * Справка без определений программы — превью конструктора плагинов: нода там ещё не собрана,
 * данные берутся из правимого описания (`data.pluginInfo`).
 */
export type PluginInfoOverride = { title: string; description?: string; note?: string };

export function NodePluginInfo({ pluginId, pluginVersion, label, textColor, override }: { pluginId: string; pluginVersion: string; label: string; textColor: string; override?: PluginInfoOverride }) {
	const [open, setOpen] = useState(false);
	const anchorRef = useRef<HTMLButtonElement>(null);
	const revision = useNodeDefinitionsRevision();

	const info = useMemo(() => {
		if (override) return { title: override.title, description: override.description ?? '', missing: false, note: override.note };
		const defs = getNodeDefinitions() as DefinitionLike[];
		const def = defs.find((d) => d.pluginId === pluginId && d.pluginVersion === pluginVersion);
		const title = def?.data?.label || def?.pluginName || pluginId;
		return {
			title,
			description: def?.pluginDescription || def?.data?.comment || '',
			missing: !def,
			note: undefined as string | undefined,
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [pluginId, pluginVersion, revision, override]);

	const renamed = label && label !== info.title;

	return (
		<Popover open={open} onOpenChange={(next) => !next && setOpen(false)}>
			<PopoverAnchor asChild>
				<button
					ref={anchorRef}
					type='button'
					onClick={() => setOpen(true)}
					title='О плагине'
					className='nodrag mx-1.5 cursor-pointer select-none rounded-sm border-0 bg-transparent p-0 text-[1.3rem] font-normal leading-none opacity-45 outline-none hover:underline hover:opacity-70 focus-visible:outline focus-visible:outline-1 focus-visible:outline-current'
					style={{ color: textColor }}
				>
					{pluginVersion}
				</button>
			</PopoverAnchor>
			<PopoverContent
				side='bottom'
				align='end'
				className='w-auto min-w-[240px] max-w-[480px] whitespace-normal px-3 py-2 text-[0.8125rem] leading-[1.6] text-ws-3'
				onOpenAutoFocus={(e) => e.preventDefault()}
				onPointerDownOutside={(e) => {
					if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
				}}
			>
				{/* Имя и версия — одной строкой; id плагина не дублируем (обычно совпадает с именем). */}
				<div className='mb-1 flex items-baseline gap-2'>
					<span className='text-[0.9375rem] font-semibold text-ws-1'>{info.title}</span>
					<span className='shrink-0 font-mono text-[0.75rem] text-ws-4'>версия {pluginVersion}</span>
				</div>
				{renamed && <div className='mb-1 text-[0.75rem] text-ws-4'>На холсте: «{label}»</div>}
				{info.missing && <div className='mb-1 text-[0.75rem] text-ws-4'>Сборки этой версии сейчас нет в программе.</div>}
				{info.note && <div className='mb-1 text-[0.75rem] text-ws-4'>{info.note}</div>}
				{info.description ? (
					<div className='mt-1 border-t border-border pt-1.5'>
						<TooltipBody tooltip={info.description} />
					</div>
				) : (
					!info.missing && <div className='mt-1 text-[0.75rem] text-ws-5'>Описания нет.</div>
				)}
				<PopoverArrow />
			</PopoverContent>
		</Popover>
	);
}
