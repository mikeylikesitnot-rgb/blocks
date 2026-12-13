import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Node 25+ has its own global localStorage/sessionStorage (undefined unless
// --localstorage-file is given), and it hides jsdom's in tests. Turn Node's off
// in the test workers. Only pass the flag where this Node knows it, so an older
// Node never fails on an unknown option.
const webStorageOff = '--no-experimental-webstorage';
const testExecArgv = process.allowedNodeEnvironmentFlags.has(webStorageOff) ? [webStorageOff] : [];

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{js,jsx}'],
    pool: 'forks',
    poolOptions: { forks: { execArgv: testExecArgv } },
  },
});
