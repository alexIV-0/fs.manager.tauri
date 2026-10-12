// flowDirConflictCheck — каталог облачного проекта не смог переехать.
//
// Путь проекта сменился (переименовали на сайте, папка перешла к команде), а на
// новом месте уже что-то лежит. Rust не сливает два каталога (`relocate.rs`) и
// пробует каждый тик; здесь человек узнаёт, что место надо освободить. Тостов нет
// намеренно: они сыпались бы каждый тик. Предупреждение снимается само, когда
// перенос прошёл.
//
// Сверяем и со старым, и с новым путём: колонки показывают проект уже по новому
// имени, а файлы пока лежат по старому — окно нод могли открыть с любого.

import { commands } from '@/Utils/specta';
import type { FlowIssue } from './flowValidation';

const norm = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase();

export async function checkDirConflict(projectPath: string): Promise<FlowIssue[]> {
	if (!projectPath) return [];
	const r = await commands.storageDirConflicts();
	if (r.status !== 'ok') return [];
	const me = norm(projectPath);
	return r.data
		.filter((c) => norm(c.oldPath) === me || norm(c.newPath) === me)
		.map((c) => ({
			key: `project-dir-conflict:${c.projectId}`,
			code: 'project-dir-conflict' as const,
			level: 'warning' as const,
			message:
				`Папка проекта не переехала: на новом месте уже есть «${c.newPath}». ` +
				`Файлы пока лежат в «${c.oldPath}» и не заливаются. Уберите или переименуйте мешающую папку — перенос пройдёт сам.`,
		}));
}
