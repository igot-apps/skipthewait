module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: { ...require('./tsconfig.json').compilerOptions, rootDir: '.', noUnusedLocals: false }, diagnostics: { warnOnly: true } }] },
  setupFiles: ['<rootDir>/tests/setup-env.js'],
  testTimeout: 30000,
};
