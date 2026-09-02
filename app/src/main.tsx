import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HashRouter } from 'react-router-dom'
import { AuthBoundary } from './api/AuthBoundary'
import App from './App'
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
      <HashRouter>
        <AuthBoundary>
          <App />
        </AuthBoundary>
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
)
