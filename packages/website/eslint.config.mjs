import nextVitals from 'eslint-config-next/core-web-vitals'

const config = [
  {
    ignores: [
      '.next/**',
      '.open-next/**',
      '.wrangler/**',
      'out/**',
      'node_modules/**'
    ]
  },
  ...nextVitals,
  {
    rules: {
      '@next/next/no-img-element': 'off'
    }
  }
]

export default config
