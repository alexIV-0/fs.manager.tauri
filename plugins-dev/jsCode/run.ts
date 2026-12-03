// jsCode 0.2 — поведение 0.1 без изменений. runUserCode перенесён в kit и
// реэкспортирован на старом месте, поэтому ▶ Run и обработка используют один движок.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { runUserCode } from '../../kit/utils/runUserCode';

const STATIC = new Set(['code', 'inputs']);

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const scope: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(params)) if (!STATIC.has(key)) scope[key] = value;
	for (const [key, value] of Object.entries(inputs)) if (!STATIC.has(key)) scope[key] = value;

	const res = await runUserCode(typeof params.code === 'string' ? params.code : '', scope);
	for (const line of res.logs) ctx.log('info', line);
	if (!res.ok) {
		ctx.log('error', `jsCode: ${res.error ?? 'unknown error'}`);
		throw new Error(res.error ?? 'jsCode execution failed');
	}
	// Как v1: скаляр хозяин оборачивает в список, массив остаётся массивом, object/number/
	// boolean не превращаются в JSON или строки. Тип RunOutputs здесь шире — нода машинная.
	return { result: res.result as string[] };
});
