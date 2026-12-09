import { Input } from '@kit/ui/input';

/*
    кастомный textInput для чисел. в начале будет текст или крутилка, её можно отключить
*/

interface CustomTextFieldInterface {
	defaultValue: number;
	inputRef: any;
	onChange: any;
	labelText?: string;
}

function CustomTextField(props: CustomTextFieldInterface) {
	const { defaultValue, inputRef, onChange, labelText } = props;

	return (
		<div className='flex'>
			{labelText && <span className='min-w-[30px]'>{labelText}</span>}
			<Input
				disabled
				defaultValue={defaultValue}
				ref={inputRef}
				onChange={onChange}
				// Без линии снизу (было disableUnderline у MUI).
				className='h-auto w-[50px] border-0 p-0 text-center'
			/>
		</div>
	);
}

export default CustomTextField;
