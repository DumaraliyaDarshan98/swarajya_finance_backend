export type BillingLineCategory =
  | 'OCR_DOCUMENT'
  | 'OCR_SERVER'
  | 'SCRAPE_SITE'
  | 'SCRAPE_SERVER'
  | 'TRIANGULATION'
  | 'PHYSICAL_VERIFICATION'
  | 'MONTHLY_SMS'
  | 'MONTHLY_EMAIL'
  | 'MONTHLY_OTHER'
  | 'MONTHLY_SERVER'
  | 'TAX';

export interface BillingRatesView {
  id: string | null;
  ocrDocumentCharge: number;
  scrapeSiteCharge: number;
  serverCostPerDocument: number;
  serverCostPerScrape: number;
  triangulationCost: number;
  physicalVerificationCost: number;
  monthlySmsCost: number;
  monthlyEmailCost: number;
  monthlyOtherCost: number;
  currency: string;
  /** YYYY-MM-DD — first day this sheet applies */
  effectiveFrom: string | null;
  /** YYYY-MM-DD — last day this sheet applies (null = open / current) */
  effectiveTo: string | null;
  isActive: boolean;
  notes: string | null;
  updatedAt: string | null;
  createdAt: string | null;
}

export interface BillingLineItem {
  id: string;
  category: BillingLineCategory;
  categoryLabel: string;
  occurredAt: string;
  quantity: number;
  unitRate: number;
  amount: number;
  description: string;
  referenceType: 'ocr' | 'digital' | 'physical' | 'monthly' | null;
  referenceId: string | null;
  meta?: Record<string, unknown>;
}

export interface BillingUsageCounts {
  successfulOcrDocuments: number;
  successfulScrapes: number;
  triangulationCases: number;
  physicalVerifications: number;
  monthsCovered: number;
}

export interface ClientBillSummary {
  clientId: string;
  companyName: string;
  email: string | null;
  currency: string;
  currentMonthTotal: number;
  lifetimeTotal: number;
  usage: BillingUsageCounts;
}

export interface ClientPricingSnapshot {
  monthlyServerCost: number;
  monthlySmsCost: number;
  petrolCostPerKm: number;
  taxes: Array<{
    taxId: string;
    taxName: string;
    ratePercent: number;
    amount: number;
  }>;
}

export interface ClientBillDetail {
  clientId: string;
  companyName: string;
  email: string | null;
  currency: string;
  periodFrom: string;
  periodTo: string;
  /** Rates used for the start of this billing period (display / audit). */
  rates: BillingRatesView;
  /** Client-wise pricing used for physical + monthly + tax lines. */
  clientPricing: ClientPricingSnapshot | null;
  usage: BillingUsageCounts;
  totalsByCategory: Record<string, number>;
  totalAmount: number;
  lineItems: BillingLineItem[];
}

export interface ClientBillHistoryMonth {
  year: number;
  month: number;
  label: string;
  periodFrom: string;
  periodTo: string;
  totalAmount: number;
  usage: BillingUsageCounts;
  /** Unit prices that applied for this month (from rates effective on month start). */
  rates: BillingRatesView;
}
