import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isLiffPath } from './liff/liffBase';

// The LIFF pages are a separate entry, loaded only under `${PUBLIC_URL}/liff/` (design 7.4, R-22).
const LiffApp = React.lazy(() => import('./liff/LiffApp'));
const isLiff = isLiffPath();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    {isLiff ? <Suspense fallback={null}><LiffApp /></Suspense> : <App />}
  </React.StrictMode>
);
