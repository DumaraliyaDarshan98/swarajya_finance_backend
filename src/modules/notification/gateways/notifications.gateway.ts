import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';

export interface NotificationSocketPayload {
  id: string;
  title: string;
  body: string;
  icon: string;
  ctaUrl: string | null;
  read: boolean;
  createdAt: string;
}

/**
 * Per-user real-time channel. Clients connect with `auth: { token }` (the login JWT) and are
 * joined to their own `user:<id>` room only, so events never reach another user.
 * Notifications are always persisted first; the socket only pushes the saved row.
 */
@WebSocketGateway({
  cors: { origin: '*' },
  namespace: '/notifications',
})
export class NotificationsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(private readonly jwt: JwtService) {}

  async handleConnection(client: Socket): Promise<void> {
    const raw =
      (client.handshake?.auth as { token?: string } | undefined)?.token ??
      (typeof client.handshake?.query?.token === 'string' ? client.handshake.query.token : '');
    const token = String(raw || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      client.disconnect(true);
      return;
    }
    try {
      const payload = await this.jwt.verifyAsync<{ sub?: string }>(token);
      if (!payload?.sub) throw new Error('missing sub');
      await client.join(this.userRoom(payload.sub));
    } catch {
      client.emit('notification:error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  emitNew(userId: string, notification: NotificationSocketPayload, unreadCount: number): void {
    if (!this.server) return;
    this.server.to(this.userRoom(userId)).emit('notification:new', notification);
    this.server.to(this.userRoom(userId)).emit('notification:unread-count', { count: unreadCount });
  }

  emitUnreadCount(userId: string, unreadCount: number): void {
    if (!this.server) return;
    this.server.to(this.userRoom(userId)).emit('notification:unread-count', { count: unreadCount });
  }

  /** Lightweight "something changed, refresh" signal (not persisted). */
  emitEvent(userIds: string[], event: string, payload: Record<string, unknown>): void {
    if (!this.server) return;
    for (const id of new Set(userIds.filter(Boolean))) {
      this.server.to(this.userRoom(id)).emit(event, payload);
    }
  }

  private userRoom(userId: string): string {
    return `user:${userId}`;
  }
}
