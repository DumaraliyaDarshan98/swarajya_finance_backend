import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { InvoiceLineItem } from './invoice-line-item.entity';
import { InvoicePayment } from './invoice-payment.entity';

export type InvoicePaymentStatus =
  | 'PENDING'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'OVERDUE'
  | 'CANCELLED';

@Entity('client_invoices')
@Index('IDX_client_invoice_period', ['clientId', 'billingYear', 'billingMonth'])
export class ClientInvoice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'client_id', type: 'uuid' })
  @Index()
  clientId: string;

  @Column({ name: 'client_name', type: 'varchar', length: 255, nullable: true })
  clientName: string | null;

  @Column({ name: 'client_email', type: 'varchar', length: 255, nullable: true })
  clientEmail: string | null;

  @Column({ name: 'invoice_number', type: 'varchar', length: 64, unique: true })
  invoiceNumber: string;

  @Column({ name: 'billing_year', type: 'int' })
  billingYear: number;

  @Column({ name: 'billing_month', type: 'int' })
  billingMonth: number;

  @Column({ name: 'period_from', type: 'date' })
  periodFrom: string;

  @Column({ name: 'period_to', type: 'date' })
  periodTo: string;

  @Column({ name: 'issued_at', type: 'datetime' })
  issuedAt: Date;

  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate: string | null;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: InvoicePaymentStatus;

  @Column({ type: 'varchar', length: 10, default: 'INR' })
  currency: string;

  @Column({
    name: 'subtotal',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  subtotal: string;

  @Column({
    name: 'tax_total',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  taxTotal: string;

  @Column({
    name: 'total_amount',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  totalAmount: string;

  @Column({
    name: 'amount_paid',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  amountPaid: string;

  @Column({
    name: 'balance_due',
    type: 'decimal',
    precision: 14,
    scale: 2,
    default: 0,
  })
  balanceDue: string;

  @Column({ name: 'pdf_path', type: 'varchar', length: 500, nullable: true })
  pdfPath: string | null;

  @Column({ name: 'pdf_url', type: 'varchar', length: 500, nullable: true })
  pdfUrl: string | null;

  @Column({ name: 'email_sent_at', type: 'datetime', nullable: true })
  emailSentAt: Date | null;

  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @OneToMany(() => InvoiceLineItem, (l) => l.invoice, { cascade: true })
  lineItems: InvoiceLineItem[];

  @OneToMany(() => InvoicePayment, (p) => p.invoice, { cascade: true })
  payments: InvoicePayment[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
