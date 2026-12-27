import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/lxgw-wenkai-tc/400.css'
import '@fontsource/lxgw-wenkai-tc/700.css'
import '@fontsource/cormorant-garamond/500.css'
import '@fontsource/cormorant-garamond/700.css'
import '@fontsource/cormorant-garamond/500-italic.css'
import '@fontsource/yuji-mai/400.css'
import '@fontsource/chiron-hei-hk/500.css'
import '@fontsource/chiron-hei-hk/700.css'
import '@fontsource/alegreya/500.css'
import '@fontsource/alegreya/700.css'
import '@fontsource/alegreya/500-italic.css'
import '@fontsource/alegreya/700-italic.css'
import '@fontsource/cinzel/600.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/600.css'
import '@fontsource/noto-sans-tc/400.css'
import '@fontsource/noto-sans-tc/500.css'
import '@fontsource/im-fell-english/400.css'
import '@fontsource/im-fell-english-sc/400.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
