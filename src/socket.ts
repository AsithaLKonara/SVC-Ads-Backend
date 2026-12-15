import { Server as HTTPServer } from 'http';
import { Server } from 'socket.io';

let io: Server;

export const initSocket = (server: HTTPServer) => {
  io = new Server(server, {
    cors: {
      origin: '*', // Allow all origins for simplicity in this project
      methods: ['GET', 'POST', 'PATCH']
    }
  });

  io.engine.on('connection_error', (err) => {
    console.error('[Socket.IO] Engine connection error:', err.message);
  });

  io.on('connection', (socket) => {
    console.log('New WebSocket client connected:', socket.id);

    socket.on('error', (err) => {
      console.error('[Socket.IO] Socket error:', socket.id, err);
    });

    socket.on('disconnect', () => {
      console.log('WebSocket client disconnected:', socket.id);
    });
  });

  return io;
};

export const getIO = () => {
  if (!io) {
    console.warn('Socket.io is not initialized yet!');
    return null;
  }
  return io;
};
