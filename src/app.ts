import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import authRoutes from './routes/auth.routes';
import userRoutes from './routes/user.routes';
import categoryRoutes from './routes/category.routes';
import adRoutes from './routes/ad.routes';
import locationRoutes from './routes/location.routes';
import analyticsRoutes from './routes/analytics.routes';
import auditLogRoutes from './routes/auditLog.routes';
import messageRoutes from './routes/message.routes';
import uploadRoutes from './routes/upload.routes';
import mediaRoutes from './routes/media.routes';
import { checkDatabaseHealth } from './utils/db';

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(morgan('dev'));
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Health check verifies live PostgreSQL query execution
app.get('/health', async (req: express.Request, res: express.Response) => {
  const dbHealthy = await checkDatabaseHealth();
  if (!dbHealthy) {
    return res.status(503).json({ status: 'DEGRADED', db: 'disconnected' });
  }
  res.status(200).json({ status: 'OK', db: 'connected' });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/ads', adRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/media', mediaRoutes);

// Global 404 handler - Returns JSON instead of HTML
app.use((req: express.Request, res: express.Response) => {
  res.status(404).json({ error: 'Not Found' });
});

// Global Error handler - Returns JSON instead of HTML
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[Global Error]:', err);
  res.status(err.status || 500).json({ 
    error: err.message || 'Internal Server Error' 
  });
});

export default app;
