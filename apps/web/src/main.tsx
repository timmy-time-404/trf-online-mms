import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { reportClientError } from './lib/reportClientError'

// Errors outside React rendering (event handlers, timers, promises) never reach the error boundary.
window.addEventListener('error', (event) => reportClientError('error', event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => reportClientError('unhandledrejection', event.reason))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
