import type { Config } from 'tailwindcss';

const lineHeight = '1.6';

export default {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    fontSize: {
      body: ['14px', lineHeight],
      auxiliary: ['12px', lineHeight],
      'heading-sm': ['16px', lineHeight],
      'heading-md': ['18px', lineHeight],
      'heading-lg': ['20px', lineHeight],
    },
    borderRadius: {
      control: '8px',
      surface: '12px',
    },
    extend: {
      screens: {
        mobile: { max: '900px' },
      },
      colors: {
        primary: '#1E5B6B',
        'primary-dark': '#14424E',
        'primary-light': '#E7F1F4',
        quote: '#F8FAFB',
        'quote-line': '#C9D5DA',
        highlight: '#FAC775',
        'highlight-bd': '#BA7517',
        'highlight-debug': '#C026D3',
        'risk-high': '#A32D2D',
        'risk-high-bg': '#FCEBEB',
        'risk-medium': '#854F0B',
        'risk-medium-bg': '#FAEEDA',
        'risk-info': '#56646C',
        'risk-info-bg': '#EEF3F5',
        success: '#0F6E56',
        'success-bg': '#E1F5EE',
        page: '#F5F7F8',
        surface: '#FFFFFF',
        border: '#E1E7EA',
        ink3: '#84939B',
        ink: '#1E2A30',
        'ink-soft': '#4C5C64',
        'brand-tint': '#F2F8F9',
        'brand-line': '#E2EEF1',
      },
      fontFamily: {
        sans: ['system-ui', '"PingFang SC"', '"Microsoft YaHei"', '"Noto Sans CJK SC"', 'sans-serif'],
        serif: ['SimSun', '"Songti SC"', '"Noto Serif CJK SC"', 'serif'],
      },
    },
  },
  plugins: [],
} satisfies Config;
