/**
 * Pruebas de integración: corren contra un PostgreSQL de verdad, descartable.
 * Necesitan APP_ENV=test y DATABASE_URL apuntando a una base vacía (o ya usada por estas pruebas).
 * No forman parte de `npm test`: se corren con `npm run test:integration`.
 * @type {import('jest').Config}
 */
module.exports = {
  preset: 'ts-jest',
  // Con DOM en los tipos: estas pruebas reutilizan la lógica de cobros de la web para comprobar cada situación de pago.
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tests/integration/tsconfig.json' }] },
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/integration'],
  testMatch: ['<rootDir>/tests/integration/**/*.itest.ts'],
  testTimeout: 180000,
  verbose: true,
};
