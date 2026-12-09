/**
 * Помощники автора плагина v2 (openspec/changes/add-portable-plugins). Только для
 * исходников плагинов и программы; на сайт не копируется (там — contract.ts).
 *
 * Как пишется плагин v2:
 *
 *   // node.ts — описание ноды. Сборщик выполняет его при сборке и пишет node.json.
 *   export default defineNode({ hosts: ['machine', 'site'], title: …, inputs: […], outputs: […], fields: […] });
 *   export function upgrade(params, fromLine) { … }   // необязательно → node.js
 *
 *   // run.ts — исполнение. Тип ctx берётся из hosts описания.
 *   import type node from './node';
 *   export default defineRun<typeof node>(async ({ inputs, params }, ctx) => { … });
 */
import type { PluginContext } from '../context';
import type { NodeDescription, PluginHost, PollFn, RunFn, SiteContext, UpgradeFn } from './contract';

/** Контекст машины: всё, что есть на сайте, плюс возможности программы (v1 ctx). */
export type MachineContext = SiteContext & {
	machine: PluginContext;
	/** `_description` текущего элемента v1: проект, пути, clearName, programmPath и т.п. */
	description: Record<string, any>;
	/** Финальная ли нода в очереди (`execObj.isTerminal` v1). */
	isTerminal: boolean;
};

/**
 * Описание ноды, как его пишет автор. `id` и `line` можно не писать: сборщик ставит их
 * из `plugin.json` (а если написаны — сверяет и падает при расхождении). Так линия
 * поднимается в одном месте.
 */
export type NodeSource<H extends readonly PluginHost[] = readonly PluginHost[]> = Omit<NodeDescription, 'hosts' | 'id' | 'line'> & {
	id?: string;
	line?: string;
	hosts: H;
};

/**
 * Описание ноды. Тип `hosts` решает, какой `ctx` получит `run`: нода, помеченная `site`,
 * типизируется `SiteContext`, и обращение к возможностям машины не скомпилируется.
 *
 * Выполняется при сборке (node.ts → node.json), поэтому внутри — только данные и чистые
 * выражения. Сборщик помечает вызов чистым: в node.js (upgrade) описание не попадает.
 */
export function defineNode<const H extends readonly PluginHost[]>(node: NodeSource<H>): NodeSource<H> {
	return node;
}

/** `ctx` для набора хозяев: есть `site` — только то, что даёт сайт. */
export type ContextFor<H extends readonly PluginHost[]> = 'site' extends H[number] ? SiteContext : MachineContext;

/**
 * Объявить `run` с правильным `ctx`.
 *
 * Обычный вид — по типу описания, без повторения `hosts`:
 *
 *   import type node from './node';
 *   export default defineRun<typeof node>(async ({ inputs, params }, ctx) => …);
 *
 * Импорт описания — только типовой: в run.js оно не попадает. Без параметра типа `ctx`
 * — самый узкий, `SiteContext`: забытый параметр не открывает возможностей машины.
 *
 * Старый вид с явными `hosts` первым аргументом остаётся: `defineRun(['machine'], run)`.
 */
export function defineRun<const H extends readonly PluginHost[]>(hosts: H, run: RunFn<ContextFor<H> & SiteContext>): RunFn<ContextFor<H> & SiteContext>;
export function defineRun<N extends { hosts: readonly PluginHost[] } = { hosts: readonly ['site'] }>(
	run: RunFn<ContextFor<N['hosts']> & SiteContext>,
): RunFn<ContextFor<N['hosts']> & SiteContext>;
export function defineRun(a: unknown, b?: unknown): unknown {
	return typeof a === 'function' ? a : b;
}

/**
 * Объявить `poll` — второй экспорт run.js (openspec/changes/add-plugin-service-calls): опрос
 * долгой работы внешнего сервиса по номеру из ответа «в работе» (`RunPending`). `ctx` — как у
 * `run` того же описания:
 *
 *   export const poll = definePoll<typeof node>(async ({ job, inputs, params }, ctx) => …);
 */
export function definePoll<N extends { hosts: readonly PluginHost[] } = { hosts: readonly ['site'] }>(
	poll: PollFn<ContextFor<N['hosts']> & SiteContext>,
): PollFn<ContextFor<N['hosts']> & SiteContext> {
	return poll;
}

/** Объявить `upgrade` (экспорт `upgrade` из node.ts → node.js): только для проверки типов. */
export function defineUpgrade(upgrade: UpgradeFn): UpgradeFn {
	return upgrade;
}
