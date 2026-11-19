import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { gtaCreator } from './micro-apps/gta/build';
import { studioApi } from './server/api';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const [key, value] of Object.entries(env))
    if (!key.startsWith('VITE_') && process.env[key] === undefined) process.env[key] = value;
  return { plugins: [react(), studioApi(), gtaCreator()] };
});
