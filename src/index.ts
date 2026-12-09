import http from 'http';
import app from './app';
import 'dotenv/config';
import { scheduleAuditLogPrune } from './utils/pruneAuditLogs';
import { initSocket } from './socket';
import prisma, { pool } from './utils/db';

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

// Initialize Socket.io
initSocket(server);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  // Schedule 90-day audit log auto-prune
  scheduleAuditLogPrune();
});

const shutdown = async (signal: string) => {
  console.log(`[Server] ${signal} received, shutting down gracefully...`);
  server.close(async () => {
    try {
      await prisma.$disconnect();
      await pool.end();
    } catch (err) {
      console.error('[Server] Error during DB shutdown:', err);
    }
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
