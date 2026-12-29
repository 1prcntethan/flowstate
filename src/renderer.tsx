import { createRoot } from 'react-dom/client'
import App from './App'
import { AuthProvider } from './auth/AuthContext'
import FocusIndicator from './pages/FocusIndicator'
import ActiveSessionShowcase from './pages/ActiveSessionShowcase'
import FocusIndicatorShowcase from './pages/FocusIndicatorShowcase'
import { installShowcaseElectronApi } from './showcaseApi'
import './index.css'

const root = createRoot(document.getElementById('root')!)
const params = new URLSearchParams(window.location.search)
const view = params.get('view')
const showcase = params.get('showcase')

if (view === 'indicator') {
  document.documentElement.dataset.view = 'indicator'
  root.render(<FocusIndicator />)
} else if (import.meta.env.DEV && showcase === 'active-session') {
  document.documentElement.dataset.showcase = 'active-session'
  installShowcaseElectronApi()
  root.render(<ActiveSessionShowcase />)
} else if (import.meta.env.DEV && showcase === 'focus-indicator') {
  root.render(<FocusIndicatorShowcase />)
} else {
  root.render(
    <AuthProvider>
      <App />
    </AuthProvider>
  )
}
