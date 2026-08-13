import { createBrokerProApp } from './src/server/app.js';

async function startServer() {
  const app = await createBrokerProApp({ frontend: true });
  const PORT = Number(process.env.PORT || 3000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BrokerPro SA Full-Stack Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
