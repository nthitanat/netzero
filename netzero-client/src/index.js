import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// The LIFF pages are a separate entry, loaded only under /liff/ (design 7.4).
const LiffApp = React.lazy(() => import('./liff/LiffApp'));
const isLiff = window.location.pathname.startsWith('/liff/');

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    {isLiff ? <Suspense fallback={null}><LiffApp /></Suspense> : <App />}
  </React.StrictMode>
);
