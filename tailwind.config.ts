import type { Config } from 'tailwindcss'

export default {
  content: [
    "./index.html",
    "./src/**/*.{vue,js,ts,jsx,tsx}",
  ],
  darkMode: 'class',  // 使用 class 策略支持手动主题切换
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-ui)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        xs: ['12px', '16px'],
        sm: ['13px', '18px'],
        base: ['13px', '18px'],
      },
      colors: {
        primary: {
          50: 'var(--accent-soft)',
          100: 'var(--accent-soft)',
          200: 'var(--accent-soft-2)',
          300: 'var(--accent-hover)',
          400: 'var(--accent)',
          500: 'var(--accent)',
          600: 'var(--accent-hover)',
          700: 'var(--accent-press)',
          800: 'var(--accent-text)',
          900: 'var(--accent-text)',
        },
        success: 'var(--ok)',
        warning: 'var(--warn)',
        danger: 'var(--err)',
        info: 'var(--info)',
      }
    },
  },
  plugins: [],
} satisfies Config
