import {
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import * as fs from 'fs';
import * as path from 'path';
import * as handlebars from 'handlebars';

export type MailTemplateData = Record<string, unknown>;

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter: nodemailer.Transporter;
  private readonly templatesDir = path.join(
    process.cwd(),
    'src/modules/mail/templates',
  );
  private partialsRegistered = false;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: process.env.MAIL_HOST,
      port: Number(process.env.MAIL_PORT),
      secure: false,
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS,
      },
    });
  }

  onModuleInit() {
    this.registerPartials();
  }

  private registerPartials() {
    if (this.partialsRegistered) return;

    const partialsDir = path.join(this.templatesDir, 'partials');
    if (!fs.existsSync(partialsDir)) {
      this.partialsRegistered = true;
      return;
    }

    for (const file of fs.readdirSync(partialsDir)) {
      if (!file.endsWith('.hbs')) continue;
      const name = path.basename(file, '.hbs');
      const source = fs.readFileSync(path.join(partialsDir, file), 'utf8');
      handlebars.registerPartial(name, source);
    }

    this.partialsRegistered = true;
  }

  /**
   * SPA origin for links in email (login, reset password, careers).
   * Set FRONTEND_URL to the Angular app host only — not the API base (no trailing /api).
   */
  private normalizeFrontendUrl(): string {
    let frontendUrl = (
      process.env.FRONTEND_URL || 'http://localhost:4200'
    )
      .trim()
      .replace(/\/$/, '');
    // Avoid sign-in / reset links pointing at the API host when FRONTEND_URL was mis-set
    // (e.g. https://host/api or https://host/api/api).
    frontendUrl = frontendUrl.replace(/(\/api)+$/i, '');
    return frontendUrl;
  }

  private getBrandContext(extra: MailTemplateData = {}): MailTemplateData {
    const frontendUrl = this.normalizeFrontendUrl();

    return {
      brandName: process.env.MAIL_BRAND_NAME || 'Swarajya RAC',
      brandPrimary: process.env.MAIL_BRAND_PRIMARY || '#F16300',
      frontendUrl,
      loginUrl: `${frontendUrl}/auth/login`,
      supportEmail:
        process.env.MAIL_SUPPORT_EMAIL ||
        process.env.MAIL_FROM ||
        'info@swarajyarac.com',
      supportPhone: process.env.MAIL_SUPPORT_PHONE || '+91 76663 22270',
      year: new Date().getFullYear(),
      ...extra,
    };
  }

  private readTemplate(relativePath: string): string {
    const filePath = path.join(this.templatesDir, relativePath);
    if (!fs.existsSync(filePath)) {
      throw new InternalServerErrorException(
        `Email template not found: ${relativePath}`,
      );
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  /**
   * Compiles content template + branded layout (frontend-aligned).
   */
  private compileTemplate(templateName: string, data: MailTemplateData): string {
    this.registerPartials();
    const context = this.getBrandContext(data);
    const bodyHtml = handlebars.compile(
      this.readTemplate(`${templateName}.hbs`),
    )(context);
    return handlebars.compile(this.readTemplate('layouts/base.hbs'))({
      ...context,
      body: bodyHtml,
    });
  }

  async sendMail(
    to: string,
    subject: string,
    template: string,
    data: MailTemplateData = {},
    attachments?: Array<{
      filename: string;
      content: Buffer | string;
      contentType?: string;
    }>,
  ) {
    try {
      const html = this.compileTemplate(template, {
        ...data,
        preheader:
          (typeof data.preheader === 'string' && data.preheader) || subject,
      });

      await this.transporter.sendMail({
        from: process.env.MAIL_FROM,
        to,
        subject,
        html,
        attachments: attachments?.length ? attachments : undefined,
      });

      this.logger.log(`Email sent template=${template} to=${to}`);
    } catch (error) {
      this.logger.error(
        `Mail sending failed template=${template} to=${to}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new InternalServerErrorException('Mail sending failed');
    }
  }

  async sendInvoiceEmail(
    to: string,
    clientName: string,
    invoiceNumber: string,
    billingLabel: string,
    totalAmount: string,
    pdfBuffer: Buffer,
  ) {
    return this.sendMail(
      to,
      `Invoice ${invoiceNumber} — ${billingLabel}`,
      'generic-notification',
      {
        name: clientName,
        title: `Invoice ${invoiceNumber}`,
        message: `Please find attached your invoice for ${billingLabel}. Total payable: ${totalAmount}.`,
        preheader: `Invoice ${invoiceNumber} attached`,
      },
      [
        {
          filename: `${invoiceNumber}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    );
  }

  /* ===================== USE CASES ===================== */

  async sendForgotPasswordEmail(email: string, token: string) {
    const frontendUrl = this.normalizeFrontendUrl();
    const resetLink = `${frontendUrl}/auth/reset-password?token=${encodeURIComponent(token)}`;

    return this.sendMail(email, 'Reset your Swarajya RAC password', 'forgot-password', {
      resetLink,
      preheader: 'Reset your password — link valid for 15 minutes',
    });
  }

  async sendClientCredentials(email: string, name: string, password: string) {
    return this.sendMail(
      email,
      'Your Swarajya RAC login credentials',
      'client-credentials',
      {
        name,
        email,
        password,
        preheader: 'Your client admin account is ready',
      },
    );
  }

  async sendInternalUserCredentials(
    email: string,
    name: string,
    password: string,
    roleLabel = 'Internal User',
  ) {
    return this.sendMail(
      email,
      'Your Swarajya RAC internal user login credentials',
      'internal-user-credentials',
      {
        name,
        email,
        password,
        roleLabel,
        preheader: 'Your internal user account is ready',
      },
    );
  }

  async sendFieldAgentCredentials(
    email: string,
    name: string,
    fieldAgentId: string,
    password: string,
    approved = false,
  ) {
    return this.sendMail(
      email,
      approved
        ? 'Your Swarajya RAC field agent account is approved'
        : 'Your Swarajya RAC field agent login credentials',
      'field-agent-credentials',
      {
        name,
        email,
        fieldAgentId,
        password,
        approved,
        preheader: approved
          ? 'Your field agent account was approved'
          : 'Your field agent login credentials',
      },
    );
  }

  /**
   * Notify field agent when listing/admin changes status (Active / Inactive / Pending).
   * Approval-with-new-credentials still uses sendFieldAgentCredentials.
   */
  async sendAccountStatusChanged(params: {
    email: string;
    name: string;
    status: 'Active' | 'Inactive';
    accountType: 'internal_user' | 'client';
    accountLabel?: string;
    accountValue?: string;
    reason?: string | null;
  }) {
    const isActive = params.status === 'Active';
    const isClient = params.accountType === 'client';
    const entity = isClient ? 'client organization' : 'account';
    const content = isActive
      ? {
          subject: isClient
            ? 'Your Swarajya RAC client organization is Active'
            : 'Your Swarajya RAC account is Active',
          title: isClient
            ? 'Client organization activated'
            : 'Account activated',
          message: isClient
            ? 'Your client organization has been set to Active. Linked users can sign in to the portal again.'
            : 'Your account has been set to Active. You can sign in to the portal again.',
          statusLabel: 'Active',
          showLoginCta: true,
          footerNote:
            'If you cannot sign in, contact support using the details below.',
          preheader: isClient
            ? 'Your client organization is now Active'
            : 'Your account is now Active',
        }
      : {
          subject: isClient
            ? 'Your Swarajya RAC client organization is Inactive'
            : 'Your Swarajya RAC account is Inactive',
          title: isClient
            ? 'Client organization deactivated'
            : 'Account deactivated',
          message: isClient
            ? `Your client ${entity} has been set to Inactive. Portal access for linked users is paused until the organization is activated again.`
            : 'Your account has been set to Inactive. Portal access is paused until the account is activated again.',
          statusLabel: 'Inactive',
          showLoginCta: false,
          footerNote:
            'For questions about this change, contact support using the details below.',
          preheader: isClient
            ? 'Your client organization is Inactive'
            : 'Your account is Inactive',
        };

    return this.sendMail(params.email, content.subject, 'account-status-changed', {
      name: params.name,
      title: content.title,
      message: content.message,
      statusLabel: content.statusLabel,
      showLoginCta: content.showLoginCta,
      footerNote: content.footerNote,
      preheader: content.preheader,
      accountLabel: params.accountLabel || '',
      accountValue: params.accountValue || '',
      reason: params.reason?.trim() || '',
    });
  }

  async sendFieldAgentStatusChanged(params: {
    email: string;
    name: string;
    fieldAgentId?: string | null;
    status: 'Active' | 'Inactive' | 'Pending';
    previousStatus?: string | null;
  }) {
    const status = params.status;
    const contentByStatus: Record<
      'Active' | 'Inactive' | 'Pending',
      {
        subject: string;
        title: string;
        message: string;
        statusLabel: string;
        showLoginCta: boolean;
        footerNote: string;
        preheader: string;
      }
    > = {
      Active: {
        subject: 'Your Swarajya RAC field agent account is Active',
        title: 'Field agent account activated',
        message:
          'Your field agent account status has been set to Active. You can sign in to the portal and continue assigned work.',
        statusLabel: 'Active',
        showLoginCta: true,
        footerNote:
          'If you cannot sign in, contact support using the details below.',
        preheader: 'Your field agent account is now Active',
      },
      Inactive: {
        subject:
          params.previousStatus === 'Pending'
            ? 'Your Swarajya RAC field agent application update'
            : 'Your Swarajya RAC field agent account is Inactive',
        title:
          params.previousStatus === 'Pending'
            ? 'Field agent application not approved'
            : 'Field agent account deactivated',
        message:
          params.previousStatus === 'Pending'
            ? 'Thank you for applying. After review, your field agent application was not approved at this time. Your account status is Inactive.'
            : 'Your field agent account has been set to Inactive. Portal access is paused until the account is activated again.',
        statusLabel: 'Inactive',
        showLoginCta: false,
        footerNote:
          'For questions about this change, contact support using the details below.',
        preheader:
          params.previousStatus === 'Pending'
            ? 'Your field agent application was not approved'
            : 'Your field agent account is Inactive',
      },
      Pending: {
        subject: 'Your Swarajya RAC field agent account is Pending',
        title: 'Field agent account under review',
        message:
          'Your field agent account status has been set to Pending. Our team will review your profile and notify you when a decision is made.',
        statusLabel: 'Pending',
        showLoginCta: false,
        footerNote:
          'You will receive another email when your status changes.',
        preheader: 'Your field agent account is Pending review',
      },
    };

    const content = contentByStatus[status];
    return this.sendMail(params.email, content.subject, 'field-agent-status-changed', {
      name: params.name,
      fieldAgentId: params.fieldAgentId || '',
      title: content.title,
      message: content.message,
      statusLabel: content.statusLabel,
      showLoginCta: content.showLoginCta,
      footerNote: content.footerNote,
      preheader: content.preheader,
    });
  }

  async sendFieldAgentWithdrawalApproved(params: {
    email: string;
    name: string;
    amount: number;
    requestId: string;
    bankName: string;
    accountNumber: string;
    ifsc: string;
    adminRemarks?: string | null;
  }) {
    return this.sendMail(
      params.email,
      'Wallet withdrawal approved — Swarajya RAC',
      'field-agent-withdrawal-approved',
      {
        name: params.name,
        amount: params.amount,
        requestId: params.requestId,
        bankName: params.bankName,
        accountNumber: params.accountNumber,
        ifsc: params.ifsc,
        adminRemarks: params.adminRemarks || '',
        preheader: `Withdrawal of ₹${params.amount} approved`,
      },
    );
  }

  async sendFieldAgentWithdrawalRejected(params: {
    email: string;
    name: string;
    amount: number;
    requestId: string;
    adminRemarks?: string | null;
  }) {
    return this.sendMail(
      params.email,
      'Wallet withdrawal rejected — Swarajya RAC',
      'field-agent-withdrawal-rejected',
      {
        name: params.name,
        amount: params.amount,
        requestId: params.requestId,
        adminRemarks: params.adminRemarks || '',
        preheader: `Withdrawal of ₹${params.amount} was rejected`,
      },
    );
  }

  /**
   * Generic branded notification (used by NotificationService).
   */
  async sendGenericNotification(params: {
    to: string;
    subject: string;
    title?: string;
    name?: string;
    message: string;
    details?: string;
    ctaUrl?: string;
    ctaLabel?: string;
  }) {
    return this.sendMail(
      params.to,
      params.subject,
      'generic-notification',
      {
        title: params.title || params.subject,
        name: params.name || '',
        message: params.message,
        details: params.details || '',
        ctaUrl: params.ctaUrl?.startsWith('/')
          ? `${this.normalizeFrontendUrl()}${params.ctaUrl}`
          : params.ctaUrl || '',
        ctaLabel: params.ctaLabel || 'Open portal',
        preheader: params.message.slice(0, 120),
      },
    );
  }

  /** Confirmation email after a public career application is submitted. */
  async sendJobApplicationReceived(params: {
    email: string;
    name: string;
    applicationId: string;
    positionTitle: string;
    mobileNumber: string;
    skill: string;
    resumeName: string;
  }) {
    const frontendUrl = this.normalizeFrontendUrl();
    const positionTitle = (params.positionTitle || '').trim() || 'open';
    const subject = `Thank you for applying to '${positionTitle}' position — Swarajya RAC`;
    return this.sendMail(params.email, subject, 'job-application-received', {
      name: params.name,
      email: params.email,
      applicationId: params.applicationId,
      positionTitle,
      mobileNumber: params.mobileNumber,
      skill: params.skill,
      resumeName: params.resumeName,
      careersUrl: `${frontendUrl}/careers`,
      websiteUrl: frontendUrl,
      hidePortalSignIn: true,
      preheader: `Thank you for applying to '${positionTitle}' position in Swarajya RAC`,
    });
  }
}
