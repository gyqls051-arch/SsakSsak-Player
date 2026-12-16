/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 글자
        ink: '#19181e',
        mute: '#615f66',
        // 밝은 면: 시작 화면 · 목록 · 설정
        paper: '#ffffff',
        fog: { DEFAULT: '#f4f3ef', 2: '#e9e8e3' },
        rule: '#dedcd6',
        field: '#939095',
        // 재생 화면 둘레
        stage: { DEFAULT: '#151517', 2: '#242427', 3: '#3a3a3f' },
        onstage: { DEFAULT: '#f4f3f1', mute: '#b4b2b8' },
        // 고유색. 진행 막대 · 고른 항목 · 켜진 스위치에만 쓴다.
        accent: { DEFAULT: '#7b68c4', soft: '#eeebf7', dark: '#a797e0', ink: '#5a48a0' },
        // 재생 막대 위 표시
        mark: '#f0cf7c',
        memo: '#8fd3c4',
        danger: { DEFAULT: '#ad2524', soft: '#fbebe9' },
        done: { DEFAULT: '#115732', soft: '#e6f2ea' },
        warn: { DEFAULT: '#6b4a00', soft: '#fbf3dc' },
      },
      fontFamily: {
        sans: ['"Pretendard Variable"', '"Malgun Gothic"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
