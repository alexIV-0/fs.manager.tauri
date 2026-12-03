import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary } from './Utils/ErrorBoundary';
import PreviewApp from './PREVIEW_WIN/PreviewApp';
import { initTauriAPI } from './Utils/tauri-api';
import { disableNativeAutofill } from './Utils/disableNativeAutofill';
import { enableTextFieldShortcuts } from './Utils/enableTextFieldShortcuts';
import '@/index.css';
import '@/ui-theme.css';
import { initUiScale } from '@/Utils/uiScale';

async function bootstrap() {
	initUiScale(); // размер шрифта, скругления, отступы — из настроек «Вид»
	disableNativeAutofill();
	enableTextFieldShortcuts();
	await initTauriAPI();

	ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
		<React.StrictMode>
			<ErrorBoundary window='preview'>
				<PreviewApp />
			</ErrorBoundary>
		</React.StrictMode>,
	);
}

bootstrap().catch(console.error);
