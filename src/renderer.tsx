import { createRoot } from 'react-dom/client'
import App from './App'
import { AuthProvider } from './auth/AuthContext'
import FocusIndicator from './pages/FocusIndicator'
import FocusWaveShowcase from './pages/FocusWaveShowcase'
import './index.css'

const root = createRoot(document.getElementById('root')!)
const params = new URLSearchParams(window.location.search)
const view = params.get('view')
const showcase = params.get('showcase')

if (view === 'indicator') {
  document.documentElement.dataset.view = 'indicator'
  root.render(<FocusIndicator />)
} else if (import.meta.env.DEV && showcase === 'focus-wave') {
  root.render(<FocusWaveShowcase />)
} else if (import.meta.env.DEV && showcase === 'focus-wave-indicator') {
  root.render(<FocusWaveShowcase variant="indicator" />)
} else {
  root.render(
    <AuthProvider>
      <App />
    </AuthProvider>
  )
}