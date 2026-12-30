// ============================================================================
//  REFACTORED CHECKOUT MODULE
//  Behavior (outputs, side effects, and flagged bugs) is intentionally
//  identical to before.ts. See FLAGGED BUG comments for items pending
//  product-owner decisions.
// ============================================================================

export type Item = {
  sku: string;
  name: string;
  price: number;
  qty: number;
  category: string; // "electronics" | "books" | "other"
};

export type OrderRecord = {
  items: Item[];
  total: number;
  date: Date;
};

// ----------------------------------------------------------------------------
// Business Rules & Constants (single source of truth)
// ----------------------------------------------------------------------------
const ORDER_ERROR = {
  NO_ITEMS: -1,
  NO_CUSTOMER: -2,
} as const;

const REGULAR_DISCOUNT_THRESHOLD = 500;
const REGULAR_DISCOUNT_RATE = 0.02;

const LOYALTY_MIN_YEARS = 5;
const LOYALTY_BONUS_RATE = 0.02;

const MEMBER_DISCOUNT_RATES: Record<string, number> = {
  gold: 0.05,
  platinum: 0.1,
  employee: 0.3,
};

const LOYALTY_ELIGIBLE_TYPES = new Set(["gold", "platinum"]);

const COUPON_CODE = {
  WELCOME10: "WELCOME10",
  BLACKFRIDAY: "BLACKFRIDAY",
} as const;
const WELCOME10_RATE = 0.1;
const BLACKFRIDAY_FLAT_DISCOUNT = 50;
const NOVEMBER_MONTH_INDEX = 10; // JS Date#getMonth() is 0-indexed

const SHIPPING_RATES = {
  EG: { express: 80, standard: 40 },
  GULF: { express: 250, standard: 150 },
  INTERNATIONAL: { express: 400, standard: 300 },
} as const;
const EG_DISCOUNTED_CITIES = new Set(["Cairo", "Giza"]);
const EG_CITY_SHIPPING_DISCOUNT = 10;
const GULF_COUNTRIES = new Set(["SA", "AE"]);

const WEIGHT_PER_UNIT_KG: Record<string, number> = {
  electronics: 2,
  books: 0.5,
};
const DEFAULT_UNIT_WEIGHT_KG = 1;
const FREE_WEIGHT_LIMIT_KG = 10;
const EXTRA_WEIGHT_FEE_PER_KG = 5;

const FREE_SHIPPING_THRESHOLD = 1000;
const GIFT_WRAP_FEE = 25;

// Stored as integer percent to avoid IEEE-754 display artifacts like 0.14 * 100 = 14.000000000000002
const VAT_PERCENT_BY_COUNTRY: Record<string, number> = {
  EG: 14,
  SA: 15,
  AE: 5,
};

const POINTS_PER_UNIT_CURRENCY = 10;
const CURRENCY_LABEL = "EGP"; // FLAGGED BUG: hardcoded for all countries (including SA, AE, etc.)

// ----------------------------------------------------------------------------
// Pure Calculation & Formatting Helpers (no side effects)
// ----------------------------------------------------------------------------
function calculateSubtotal(items: Item[]): number {
  let subtotal = 0;
  for (const item of items) {
    subtotal += item.price * item.qty;
  }
  return subtotal;
}

function calculateCustomerDiscount(
  customer: Customer,
  subtotal: number,
  now: Date
): number {
  if (customer.type === "regular") {
    return subtotal > REGULAR_DISCOUNT_THRESHOLD
      ? subtotal * REGULAR_DISCOUNT_RATE
      : 0;
  }

  if (!Object.hasOwn(MEMBER_DISCOUNT_RATES, customer.type)) {
    return 0;
  }

  let discount = subtotal * MEMBER_DISCOUNT_RATES[customer.type];
  const yearsAsMember = now.getFullYear() - customer.joinedYear;
  if (
    LOYALTY_ELIGIBLE_TYPES.has(customer.type) &&
    yearsAsMember > LOYALTY_MIN_YEARS
  ) {
    discount += subtotal * LOYALTY_BONUS_RATE;
  }

  return discount;
}

function calculateCouponDiscount(
  customer: Customer,
  subtotal: number,
  couponCode: string,
  now: Date
): { amount: number; invalidCoupon: string | null } {
  if (couponCode === null || couponCode === undefined || couponCode === "") {
    return { amount: 0, invalidCoupon: null };
  }

  // FLAGGED BUG: WELCOME10 and BLACKFRIDAY stack with customer/employee/loyalty discounts on original subtotal.
  if (couponCode === COUPON_CODE.WELCOME10 && customer.orders.length === 0) {
    return { amount: subtotal * WELCOME10_RATE, invalidCoupon: null };
  }

  if (
    couponCode === COUPON_CODE.BLACKFRIDAY &&
    now.getMonth() === NOVEMBER_MONTH_INDEX
  ) {
    return { amount: BLACKFRIDAY_FLAT_DISCOUNT, invalidCoupon: null };
  }

  // FLAGGED BUG: Ineligible valid coupons (e.g. repeat WELCOME10, non-November BLACKFRIDAY)
  // are reported as "Invalid coupon ...". Whitespace-only strings also reach here.
  return { amount: 0, invalidCoupon: couponCode };
}

function calculateTotalWeightKg(items: Item[]): number {
  let weight = 0;
  for (const item of items) {
    const unitWeight = Object.hasOwn(WEIGHT_PER_UNIT_KG, item.category)
      ? WEIGHT_PER_UNIT_KG[item.category]
      : DEFAULT_UNIT_WEIGHT_KG;
    weight += unitWeight * item.qty;
  }
  return weight;
}

function getBaseShippingCost(customer: Customer, express: boolean): number {
  const mode = express ? "express" : "standard";

  if (customer.country === "EG") {
    const base = SHIPPING_RATES.EG[mode];
    return EG_DISCOUNTED_CITIES.has(customer.city)
      ? base - EG_CITY_SHIPPING_DISCOUNT
      : base;
  }

  if (GULF_COUNTRIES.has(customer.country)) {
    return SHIPPING_RATES.GULF[mode];
  }

  return SHIPPING_RATES.INTERNATIONAL[mode];
}

function calculateShippingCost(
  customer: Customer,
  items: Item[],
  totalAfterDiscount: number,
  express: boolean
): number {
  if (
    totalAfterDiscount > FREE_SHIPPING_THRESHOLD &&
    customer.type !== "regular"
  ) {
    return 0;
  }

  let shipping = getBaseShippingCost(customer, express);
  const weight = calculateTotalWeightKg(items);
  if (weight > FREE_WEIGHT_LIMIT_KG) {
    shipping += (weight - FREE_WEIGHT_LIMIT_KG) * EXTRA_WEIGHT_FEE_PER_KG;
  }

  return shipping;
}

function getVatPercent(country: string): number {
  return Object.hasOwn(VAT_PERCENT_BY_COUNTRY, country)
    ? VAT_PERCENT_BY_COUNTRY[country]
    : 0;
}

function roundToTwoDecimals(value: number): number {
  // FLAGGED BUG: Math.round(value * 100) / 100 suffers from binary floating-point edge cases (e.g. 1.005).
  return Math.round(value * 100) / 100;
}

function formatAddress(customer: Customer): string {
  return `${customer.street}, ${customer.city}, ${customer.zip}, ${customer.country}`;
}

// ----------------------------------------------------------------------------
// Public API (kept backward-compatible with before.ts)
// ----------------------------------------------------------------------------
export class Customer {
  public name: string;
  public type: string; // "regular" | "gold" | "platinum" | "employee"
  public email: string;
  public street: string;
  public city: string;
  public country: string;
  public zip: string;
  public joinedYear: number;
  public orders: OrderRecord[] = [];
  public points: number = 0;

  constructor(
    name: string,
    type: string,
    email: string,
    street: string,
    city: string,
    country: string,
    zip: string,
    joinedYear: number
  ) {
    this.name = name;
    this.type = type;
    this.email = email;
    this.street = street;
    this.city = city;
    this.country = country;
    this.zip = zip;
    this.joinedYear = joinedYear;
  }
}

export class OrderProcessor {
  public log: string[] = [];

  process(
    customer: Customer | null,
    items: Item[],
    couponCode: string,
    express: boolean,
    giftWrap: boolean,
    isTest: boolean
  ): number {
    if (customer === null || customer === undefined) {
      this.log.push("No customer");
      return ORDER_ERROR.NO_CUSTOMER;
    }

    if (items.length === 0) {
      this.log.push("No items");
      return ORDER_ERROR.NO_ITEMS;
    }

    // Captured once so loyalty check, coupon check, and order timestamp share a single instant
    const now = new Date();
    const subtotal = calculateSubtotal(items);
    const customerDiscount = calculateCustomerDiscount(customer, subtotal, now);
    const coupon = calculateCouponDiscount(customer, subtotal, couponCode, now);

    if (coupon.invalidCoupon !== null) {
      this.log.push(`Invalid coupon ${coupon.invalidCoupon}`);
    }

    // FLAGGED BUG: No floor at 0; discounts (e.g. BLACKFRIDAY -50) can push totalAfterDiscount negative.
    const totalAfterDiscount = subtotal - (customerDiscount + coupon.amount);

    // Must run BEFORE adding giftWrap, shipping, and VAT to preserve exact legacy behavior
    const shipping = calculateShippingCost(
      customer,
      items,
      totalAfterDiscount,
      express
    );

    const giftWrapFee = giftWrap ? GIFT_WRAP_FEE : 0;
    const totalBeforeTax = totalAfterDiscount + giftWrapFee + shipping;

    // FLAGGED BUG: VAT is applied to shipping and gift wrap in addition to items.
    const vatRate = getVatPercent(customer.country) / 100;
    const total = roundToTwoDecimals(totalBeforeTax + totalBeforeTax * vatRate);

    if (!isTest) {
      this.recordOrder(customer, items, total, now);
    }

    return total;
  }

  private recordOrder(
    customer: Customer,
    items: Item[],
    total: number,
    date: Date
  ): void {
    // FLAGGED BUG: Stores direct reference to caller's items array (external mutation alters order history).
    customer.orders.push({ items, total, date });
    customer.points += Math.floor(total / POINTS_PER_UNIT_CURRENCY);
    // FLAGGED BUG: Wipes out any previously earned points for employees instead of only skipping accrual.
    if (customer.type === "employee") {
      customer.points = 0;
    }

    this.sendEmail(
      customer.email,
      "Order confirmed",
      `Hi ${customer.name}, your total is ${total} ${CURRENCY_LABEL}. Shipping to ${formatAddress(customer)}`
    );
    this.log.push(`Order processed for ${customer.email} total=${total}`);
  }

  printInvoice(customer: Customer, items: Item[], total: number): string {
    // FLAGGED BUG: Missing null check on customer, omits discount/shipping/giftWrap/VAT amount,
    // prints unrounded subtotal & line items, and hardcodes EGP for all countries.
    const lines: string[] = [
      "INVOICE",
      customer.name,
      formatAddress(customer),
      "----------------",
    ];

    for (const item of items) {
      lines.push(`${item.name} x${item.qty} = ${item.price * item.qty}`);
    }

    lines.push(`Subtotal: ${calculateSubtotal(items)}`);
    lines.push(`VAT: ${getVatPercent(customer.country)}%`);
    lines.push(`TOTAL: ${total} ${CURRENCY_LABEL}`);

    return `${lines.join("\n")}\n`;
  }

  sendEmail(to: string, subject: string, body: string): void {
    console.log(`EMAIL to=${to} subject=${subject} body=${body}`);
  }
}
