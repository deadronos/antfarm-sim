/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#0b0d11',
          900: '#11141a',
          850: '#161a22',
          800: '#1c212b',
          700: '#272e3c',
        },
        brass: {
          400: '#d9b97c',
          500: '#c5a265',
        },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'sans-serif'],
        headline: ['"Bricolage Grotesque"', 'sans-serif'],
        title: ['"Nunito Sans"', 'sans-serif'],
        body: ['"Nunito Sans"', 'sans-serif'],
        label: ['"Nunito Sans"', 'sans-serif'],
        mono: ['"Fira Code"', 'monospace'],
      },
    },
  },
  plugins: [],
};
