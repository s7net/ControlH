import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AccountProvider } from './accounts'
import { ToastProvider } from './components/toast'
import { applyTheme, getTheme } from './theme'
import './styles.css'

// the stored theme lands on <html> before React paints
applyTheme(getTheme())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* false: a navigation must be finished when morph() takes its picture */}
    <BrowserRouter useTransitions={false}>
      <ToastProvider>
        <AccountProvider>
          <App />
        </AccountProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
)
