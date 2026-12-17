import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';

export interface AgentLocationSocketPayload {
  fieldAgentUserId: string;
  visitId?: string | null;
  latitude: number;
  longitude: number;
  isDriving?: boolean;
  capturedAt?: string;
  status?: string;
  sequence?: number | null;
}

export interface AgentStopSocketPayload {
  fieldAgentUserId: string;
  visitId: string;
  status: string;
  latitude?: number | null;
  longitude?: number | null;
  capturedAt?: string;
  reason?: 'trip_ended' | 'submitted' | 'tracking' | 'assigned';
}

@WebSocketGateway({
  cors: { origin: '*' },
  namespace: '/field-agent-tracking',
})
export class FieldAgentTrackingGateway implements OnGatewayConnection {
  private readonly logger = new Logger(FieldAgentTrackingGateway.name);

  @WebSocketServer()
  server: Server;

  handleConnection(client: Socket): void {
    const agentUserId = client.handshake?.query?.fieldAgentUserId;
    if (typeof agentUserId === 'string' && agentUserId.trim()) {
      void client.join(this.agentRoom(agentUserId.trim()));
    }
  }

  @SubscribeMessage('admin:join-agent')
  handleAdminJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { fieldAgentUserId?: string },
  ): { ok: boolean; room?: string } {
    const fieldAgentUserId = body?.fieldAgentUserId?.trim();
    if (!fieldAgentUserId) return { ok: false };
    const room = this.agentRoom(fieldAgentUserId);
    void client.join(room);
    return { ok: true, room };
  }

  @SubscribeMessage('admin:leave-agent')
  handleAdminLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { fieldAgentUserId?: string },
  ): { ok: boolean } {
    const fieldAgentUserId = body?.fieldAgentUserId?.trim();
    if (!fieldAgentUserId) return { ok: false };
    void client.leave(this.agentRoom(fieldAgentUserId));
    return { ok: true };
  }

  emitLocationUpdate(payload: AgentLocationSocketPayload): void {
    const room = this.agentRoom(payload.fieldAgentUserId);
    this.server.to(room).emit('agent:location:update', payload);
    this.server.emit('agent:location:update', payload);
  }

  emitStopUpdate(payload: AgentStopSocketPayload): void {
    const room = this.agentRoom(payload.fieldAgentUserId);
    this.server.to(room).emit('agent:route:stop_updated', payload);
    this.server.emit('agent:route:stop_updated', payload);
  }

  emitWorkMapRefresh(fieldAgentUserId: string, reason?: string): void {
    const room = this.agentRoom(fieldAgentUserId);
    const payload = { fieldAgentUserId, reason: reason ?? 'refresh', at: new Date().toISOString() };
    this.server.to(room).emit('agent:work-map:refresh', payload);
    this.server.emit('agent:work-map:refresh', payload);
  }

  private agentRoom(fieldAgentUserId: string): string {
    return `agent:${fieldAgentUserId}`;
  }
}
