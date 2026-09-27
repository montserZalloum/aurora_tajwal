/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './print.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'IBM Plex Sans Arabic', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      keyframes: {
        zoomIn: { '0%': { opacity: '0', transform: 'scale(.97)' }, '100%': { opacity: '1', transform: 'scale(1)' } },
        fadeIn: { '0%': { opacity: '0' }, '100%': { opacity: '1' } },
      },
      animation: {
        zoomIn: 'zoomIn .12s ease-out',
        fadeIn: 'fadeIn .15s ease-out',
      },
    },
  },
  plugins: [],
}
