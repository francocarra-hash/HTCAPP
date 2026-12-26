import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
// Desde el arranque: el navegador avisa muy temprano si la app se puede instalar.
import './app/install';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
