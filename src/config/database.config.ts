import { registerAs } from '@nestjs/config';
import { join } from 'path';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

export default registerAs('database', () => ({
  type: process.env.DB_TYPE ?? 'mysql',
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '3306', 10),
  username: process.env.DB_USERNAME ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'swarajya_finance',
  connectorPackage: 'mysql2' as const,
  namingStrategy: new SnakeNamingStrategy(),
  // Auto-reflect entity changes into DB when DB_SYNCHRONIZE=true.
  // Local/dev: set true in .env. Production: set false and apply scripts/sql/*.sql.
  synchronize: process.env.DB_SYNCHRONIZE === 'true',
  logging: process.env.DB_LOGGING === 'true',
  entities: [join(__dirname, '../modules/**/entities/*.entity.{ts,js}')],
  migrations: [join(__dirname, '../database/migrations/*.{ts,js}')],
  migrationsTableName: 'migrations',
  // Remote MySQL often drops idle sockets (ECONNRESET). Keep pool healthy.
  retryAttempts: parseInt(process.env.DB_RETRY_ATTEMPTS ?? '5', 10),
  retryDelay: parseInt(process.env.DB_RETRY_DELAY_MS ?? '3000', 10),
  extra: {
    connectionLimit: parseInt(process.env.DB_POOL_SIZE ?? '10', 10),
    waitForConnections: true,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    // Drop idle pooled connections before typical MySQL wait_timeout.
    idleTimeout: parseInt(process.env.DB_POOL_IDLE_MS ?? '60000', 10),
    maxIdle: parseInt(process.env.DB_POOL_MAX_IDLE ?? '5', 10),
  },
}));
