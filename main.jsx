import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// No right-click menu on the app. Text fields keep theirs so paste still works.
// This is a convenience only: it does not protect anything, since browser tools can still open the page.
document.addEventListener('contextmenu', event => {
  if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
});

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(error => {
      console.error('Service worker registration failed:', error);
    });
  });
}
