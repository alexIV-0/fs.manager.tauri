// Выбранная в «Настройки → Ключи» команда для отладки с токеном главного сайта.
// Секретов здесь нет: только id команды, которую сайт уже назвал доступной.
const KEY = 'vault-team-id';

export function selectedVaultTeam(): string | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		const value = localStorage.getItem(KEY)?.trim();
		return value || null;
	} catch {
		return null;
	}
}

export function saveSelectedVaultTeam(teamId: string | null): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (teamId) localStorage.setItem(KEY, teamId);
		else localStorage.removeItem(KEY);
	} catch {}
}
