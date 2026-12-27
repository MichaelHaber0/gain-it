// Starts the real app against stand-in food and AI services for the browser test (test/e2e.py).
import { startMocks } from './mocks.js';

await startMocks();
process.env.ANTHROPIC_API_KEY = 'test-key';
const { createApp } = await import('../src/server.js');
const app = createApp({ dbFile: process.env.DB_FILE });
app.server.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('ready'));
