import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import DemoAccessGate from './components/DemoAccessGate'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DemoAccessGate>
      <App />
    </DemoAccessGate>
  </StrictMode>,
)
