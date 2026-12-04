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
        primary: '#534AB7',
        'primary-dark': '#3C3489',
        'primary-light': '#EEEDFE',
        quote: '#FAF9F6',
        'quote-line': '#D6D3CA',
        highlight: '#FAC775',
        'highlight-bd': '#BA7517',
        'highlight-debug': '#C026D3',
        'risk-high': '#A32D2D',
        'risk-high-bg': '#FCEBEB',
        'risk-medium': '#854F0B',
        'risk-medium-bg': '#FAEEDA',
        'risk-info': '#5F5E5A',
        'risk-info-bg': '#F1EFE8',
        success: '#0F6E56',
        'success-bg': '#E1F5EE',
        page: '#F6F5F1',
        surface: '#FFFFFF',
        border: '#E5E3DC',
        ink3: '#8A8983',
      },
      fontFamily: {
        sans: ['system-ui', '"PingFang SC"', '"Microsoft YaHei"', '"Noto Sans CJK SC"', 'sans-serif'],
        serif: ['SimSun', '"Songti SC"', '"Noto Serif CJK SC"', 'serif'],
      },
    },
  },
  plugins: [],
} satisfies Config;
