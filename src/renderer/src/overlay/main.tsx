import { createRoot } from 'react-dom/client'
import { Overlay } from './Overlay'
import { ErrorBoundary } from '../shared/ErrorBoundary'
// Bundled so the OpenDyslexic choice works without a system install. Overlay text is bold only.
import '@fontsource/opendyslexic/latin-700.css'
import './overlay.css'

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary surface="overlay">
    <Overlay />
  </ErrorBoundary>,
)
