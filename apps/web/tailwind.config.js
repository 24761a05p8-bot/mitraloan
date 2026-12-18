/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          royal: '#1B4B9C',
          navy: '#0F294A',
          emerald: '#10B981',
          mint: '#ECFDF5',
          alabaster: '#F8FAFC',
          mist: '#E2E8F0',
          slate: '#64748B',
          amber: '#F59E0B',
          crimson: '#EF4444',
        },
      },
      boxShadow: {
        hero: '0 4px 12px rgba(15, 41, 74, 0.06)',
      },
    },
  },
  plugins: [],
};
