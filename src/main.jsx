import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// Global styles, in the order they have always loaded (some screens now load later, so their
// stylesheets must not depend on those screens being opened)
import 'bootstrap/dist/css/bootstrap.min.css'
import './components/Auth/LoginPage.css'
import './App.css'
import './components/Reports/FinancialReport.css'
import App from './App.jsx'
import './responsive.css'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
