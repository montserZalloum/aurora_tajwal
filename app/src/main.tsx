import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { AuthBoundary } from './api/AuthBoundary'
import App from './App'
import { registerPwa } from './pwa/register'
import './index.css'

// No devtools here on purpose (brief P0-T11): this is the client the field
// clicks through, not a development build.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthBoundary>
          <App />
        </AuthBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)

// Service worker + storage-persistence request, fire-and-forget AFTER the first render:
// capture must never wait on (or be broken by) a registration (spec §5 T-10/T-11, §7).
void registerPwa()
