import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ClientInvoice } from './client-invoice.entity';

@Entity('invoice_line_items')
export class InvoiceLineItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId: string;

  @ManyToOne(() => ClientInvoice, (inv) => inv.lineItems, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'invoice_id' })
  invoice: ClientInvoice;

  @Column({ name: 'mis_id', type: 'uuid', nullable: true })
  misId: string | null;

  @Column({ name: 'physical_verification_id', type: 'uuid', nullable: true })
  physicalVerificationId: string | null;

  @Column({ type: 'varchar', length: 64, default: 'MIS' })
  category: string;

  @Column({ type: 'varchar', length: 500 })
  description: string;

  @Column({ type: 'decimal', precision: 12, scale: 2, default: 1 })
  quantity: string;

  @Column({ name: 'unit_rate', type: 'decimal', precision: 14, scale: 2, default: 0 })
  unitRate: string;

  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 })
  amount: string;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'meta_json', type: 'json', nullable: true })
  metaJson: Record<string, unknown> | null;
}
