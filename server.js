import { createBackendApp } from './app.js';
import { initDatabase } from './services/store.js';

async function startStandaloneBackend() {
  await initDatabase();
  const app = createBackendApp();
  const port = Number(process.env.BACKEND_PORT || process.env.PORT || 5000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`[Sahulat Backend] Listening on http://0.0.0.0:${port}`);
  });
}

startStandaloneBackend().catch((err) => {
  console.error('Failed to start Sahulat backend:', err);
  process.exit(1);
});
