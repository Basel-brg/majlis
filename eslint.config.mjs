import ts from 'typescript-eslint'
export default [
  { ignores: ['out/**', 'dist/**', 'staging-shots/**'] },
  ...ts.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-debugger': 'error',
      'no-constant-condition': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
    },
  },
]
