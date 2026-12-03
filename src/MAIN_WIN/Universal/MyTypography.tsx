import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { useState } from 'react';

interface Props {
    innerText: string;
    onChange?: (newText: string) => void; // функция, вызываемая при сохранении
    /** Классы рамки (вместо прежнего `sx`). Размер шрифта, заданный здесь, наследуют и текст, и поле правки. */
    className?: string;
    style?: React.CSSProperties;
    /** Если true — режим редактирования не включается даже по double-click. */
    readOnly?: boolean;
}

function MyTypography({ innerText, onChange, className, style, readOnly = false }: Props) {
    const [isEditing, setIsEditing] = useState(false);
    const [value, setValue] = useState(innerText);

    const handleDoubleClick = () => {
        if (readOnly) return;
        setIsEditing(true);
    };

    const handleSave = () => {
        onChange?.(value);
        setIsEditing(false);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            handleSave();
        } else if (e.key === 'Escape') {
            setIsEditing(false);
            setValue(innerText);
        } else {
            e.stopPropagation(); // 👈 блокируем пробел/стрелки для списка
        }
    };

    return (
        <div className={cn('inline-block min-w-[160px] pr-1.5 text-base', className)} style={style}>
            {isEditing ? (
                <Input
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onBlur={handleSave}
                    onKeyDown={handleKeyDown}
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    className='h-auto overflow-hidden py-0.5 pl-1.5 text-[length:inherit] md:text-[length:inherit]'
                />
            ) : (
                <p
                    onDoubleClick={handleDoubleClick}
                    className='h-full w-full overflow-hidden text-ellipsis whitespace-nowrap pl-1.5'
                    // borderBottom: `0.5px solid ${gray}`,
                    // '&:hover': { backgroundColor: gray[20] },
                >
                    {value}
                </p>
            )}
        </div>
    );
}

export default MyTypography;
