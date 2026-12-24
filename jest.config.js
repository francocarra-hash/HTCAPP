/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // tests/: pruebas de lógica del frontend (fuera de src para no entrar en la compilación del servidor).
  roots: ['<rootDir>/src', '<rootDir>/tests'],
  testMatch: ['**/__tests__/**/*.test.ts', '<rootDir>/tests/**/*.test.ts'],
  // Las de integración (PostgreSQL real) tienen su propia configuración: jest.integration.config.js
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/tests/integration/'],
  collectCoverageFrom: ['src/**/*.ts', '!src/demo/**', '!src/app.ts'],
  verbose: true,
};
