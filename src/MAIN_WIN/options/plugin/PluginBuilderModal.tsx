// Точка входа билдера в главном окне. Сохраняем прежний путь импорта для MainTopPanel.
import PluginBuilder from '../PluginBuilderWin';

interface PluginBuilderModalProps {
	open: boolean;
	onClose: () => void;
}

export function PluginBuilderModal({ open, onClose }: PluginBuilderModalProps) {
	return <PluginBuilder open={open} onClose={onClose} />;
}
