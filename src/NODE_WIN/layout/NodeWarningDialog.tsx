// NodeWarningDialog — единственная модалка предупреждений редактора нод.
//
// Рендерится один раз в FlowNodeView, текст берёт из `useNodeWarning_store`.
// Сейчас единственный источник — отказ вставить ноду-одиночку, но стор намеренно
// общий: следующий отказ такого рода не должен заводить вторую модалку.

import { memo } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { TriangleAlert } from 'lucide-react';
import { Stack } from '@mui/material';
import { useNodeWarning_store } from '@/Store/Node/useNodeWarning_store';
import { greyColor } from '@/Store/Color/grayColor';

function NodeWarningDialog() {
	const message = useNodeWarning_store((s) => s.message);
	const closeWarning = useNodeWarning_store((s) => s.closeWarning);

	return (
		<Dialog open={message !== null} onClose={closeWarning} maxWidth='xs' fullWidth className='nodrag'>
			<DialogTitle>
				<Stack direction='row' alignItems='center' gap={1}>
					<TriangleAlert size={18} strokeWidth={1.5} />
					Нода не добавлена
				</Stack>
			</DialogTitle>
			<DialogContent>
				<Typography sx={{ color: greyColor(75), fontSize: 14, lineHeight: 1.6 }}>{message}</Typography>
			</DialogContent>
			<DialogActions>
				<Button variant='contained' onClick={closeWarning} sx={{ textTransform: 'none' }}>
					Понятно
				</Button>
			</DialogActions>
		</Dialog>
	);
}

export default memo(NodeWarningDialog);
