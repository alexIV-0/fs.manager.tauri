// src/components/MyStyledSearch.tsx
// Поле поиска без рамки, с линией снизу (вид `underline` у Input kit/ui) и лупой слева.
import React from 'react';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Search } from 'lucide-react';

interface MyStyledSearchProps {
	value: string;
	placeholder?: string;
	onChange: (value: string) => void;
	fullWidth?: boolean;
	size?: 'small' | 'medium';
}

export const MyStyledSearch: React.FC<MyStyledSearchProps> = ({ value, placeholder = 'Поиск...', onChange, fullWidth = true, size = 'small' }) => {
	return (
		<div className={cn('relative items-center', fullWidth ? 'flex w-full' : 'inline-flex')}>
			<Search strokeWidth={0.5} size={20} className='pointer-events-none absolute left-1 text-ws-3' />
			<Input
				value={value}
				placeholder={placeholder}
				onChange={(e) => onChange(e.target.value)}
				className={cn('pl-8', size === 'medium' ? 'h-14' : 'h-10')}
			/>
		</div>
	);
};
