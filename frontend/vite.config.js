import react from '@vitejs/plugin-react'
import process from 'node:process'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  let apiSource = "'self'"

  if (env.VITE_API_URL) {
    const apiUrl = new URL(env.VITE_API_URL, 'https://app.invalid')
    if (!['http:', 'https:'].includes(apiUrl.protocol)) {
      throw new Error('VITE_API_URL must use HTTP or HTTPS.')
    }
    const isLoopback = ['localhost', '127.0.0.1', '[::1]']
      .includes(apiUrl.hostname)
    if (
      mode === 'production'
      && apiUrl.protocol !== 'https:'
      && !isLoopback
    ) {
      throw new Error('Production VITE_API_URL must use HTTPS.')
    }
    if (apiUrl.origin !== 'https://app.invalid') apiSource = apiUrl.origin
  }

  return {
    plugins: [
      react(),
      {
        name: 'gymnasyum-production-content-security-policy',
        apply: 'build',
        transformIndexHtml(html) {
          const policy = [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            `connect-src 'self' ${apiSource}`,
            "font-src 'self' data:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
          ].join('; ')
          return html.replace(
            '</head>',
            `    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n  </head>`,
          )
        },
      },
    ],
  }
})
