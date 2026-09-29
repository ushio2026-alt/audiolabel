/// <reference types="vite/client" />
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/index.css';
import { installFocusVisibility } from './components/ui/focus-visibility';

const disposeFocusVisibility = installFocusVisibility(document);
if (import.meta.hot) import.meta.hot.dispose(disposeFocusVisibility);

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
