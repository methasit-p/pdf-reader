import '@fontsource/anuphan/thai-400.css'
import '@fontsource/anuphan/latin-400.css'
import '@fontsource/anuphan/thai-600.css'
import '@fontsource/anuphan/latin-600.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
