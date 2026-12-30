import test from "node:test";
import assert from "node:assert/strict";

// Allows running the exact same characterization suite against either
// ./before.ts (default) or ./after.ts via:
//   $env:TARGET_MODULE="./after.ts"; node --test checkout.test.ts
const targetModulePath = process.env.TARGET_MODULE ?? "./before.ts";
const { Customer, OrderProcessor } = await import(targetModulePath);

const DEFAULT_DATE = "2026-06-15T12:00:00.000Z"; // June (month = 5), year = 2026
const NOVEMBER_DATE = "2026-11-15T12:00:00.000Z"; // November (month = 10), year = 2026

function withFixedDate<T>(isoDate: string, fn: () => T): T {
  const OriginalDate = globalThis.Date;
  const fixedTime = new OriginalDate(isoDate).getTime();

  class FixedDate extends OriginalDate {
    constructor(...args: any[]) {
      if (args.length === 0) {
        super(fixedTime);
      } else {
        super(...(args as [any]));
      }
    }
    static now(): number {
      return fixedTime;
    }
  }

  globalThis.Date = FixedDate as unknown as DateConstructor;
  try {
    return fn();
  } finally {
    globalThis.Date = OriginalDate;
  }
}

function captureConsoleLog(fn: () => void): string[] {
  const messages: string[] = [];
  const originalLog = console.log;
  console.log = (...args: any[]) => {
    messages.push(args.join(" "));
  };
  try {
    fn();
  } finally {
    console.log = originalLog;
  }
  return messages;
}

function makeCustomer(overrides: Partial<{
  name: string;
  type: string;
  email: string;
  street: string;
  city: string;
  country: string;
  zip: string;
  joinedYear: number;
  orders: any[];
  points: number;
}> = {}) {
  const customer = new Customer(
    overrides.name ?? "Ali",
    overrides.type ?? "regular",
    overrides.email ?? "ali@example.com",
    overrides.street ?? "10 Nile St",
    overrides.city ?? "Cairo",
    overrides.country ?? "EG",
    overrides.zip ?? "11511",
    overrides.joinedYear ?? 2024
  );
  if (overrides.orders) customer.orders = overrides.orders;
  if (overrides.points !== undefined) customer.points = overrides.points;
  return customer;
}

function makeItem(overrides: Partial<{
  sku: string;
  name: string;
  price: number;
  qty: number;
  category: string;
}> = {}) {
  return {
    sku: overrides.sku ?? "SKU-1",
    name: overrides.name ?? "Item",
    price: overrides.price ?? 100,
    qty: overrides.qty ?? 1,
    category: overrides.category ?? "other",
  };
}

// ---------------------------------------------------------------------------
// 1. Guards
// ---------------------------------------------------------------------------
test("guards: null customer returns -2 and logs 'No customer'", () => {
  const processor = new OrderProcessor();
  const result = processor.process(null, [makeItem()], "", false, false, false);
  assert.equal(result, -2);
  assert.deepEqual(processor.log, ["No customer"]);
});

test("guards: undefined customer returns -2 via loose == null check", () => {
  const processor = new OrderProcessor();
  const result = processor.process(undefined as any, [makeItem()], "", false, false, false);
  assert.equal(result, -2);
  assert.deepEqual(processor.log, ["No customer"]);
});

test("guards: empty items returns -1 and logs 'No items'", () => {
  const processor = new OrderProcessor();
  const customer = makeCustomer();
  const result = processor.process(customer, [], "", false, false, false);
  assert.equal(result, -1);
  assert.deepEqual(processor.log, ["No items"]);
});

// ---------------------------------------------------------------------------
// 2. Customer Discounts & Loyalty Boundaries (all with isTest=true, EG/Cairo std=30, VAT=14%)
// ---------------------------------------------------------------------------
test("discount: regular boundary at 500 has no discount, 501 gets 2%", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ type: "regular" });
    // (500 + 30) * 1.14 = 604.2
    assert.equal(p.process(c, [makeItem({ price: 500 })], "", false, false, true), 604.2);
    // (501 - 10.02 + 30) * 1.14 = 520.98 * 1.14 = 593.9172 -> 593.92
    assert.equal(p.process(c, [makeItem({ price: 501 })], "", false, false, true), 593.92);
  });
});

test("discount: gold loyalty boundary (5 yrs = 5%, 6 yrs = 7%)", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    // 2026 - 2021 = 5 (strict >, so NO loyalty bonus)
    const gold5 = makeCustomer({ type: "gold", joinedYear: 2021 });
    // (400 - 20 + 30) * 1.14 = 467.4
    assert.equal(p.process(gold5, [makeItem({ price: 400 })], "", false, false, true), 467.4);

    // 2026 - 2020 = 6 (gets +2% loyalty bonus -> 7%)
    const gold6 = makeCustomer({ type: "gold", joinedYear: 2020 });
    // (400 - 28 + 30) * 1.14 = 458.28
    assert.equal(p.process(gold6, [makeItem({ price: 400 })], "", false, false, true), 458.28);
  });
});

test("discount: platinum loyalty boundary (5 yrs = 10%, 6 yrs = 12%)", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const plat5 = makeCustomer({ type: "platinum", joinedYear: 2021 });
    // (400 - 40 + 30) * 1.14 = 444.6
    assert.equal(p.process(plat5, [makeItem({ price: 400 })], "", false, false, true), 444.6);

    const plat6 = makeCustomer({ type: "platinum", joinedYear: 2020 });
    // (400 - 48 + 30) * 1.14 = 435.48
    assert.equal(p.process(plat6, [makeItem({ price: 400 })], "", false, false, true), 435.48);
  });
});

test("discount: employee gets 30% with no loyalty bonus", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const emp = makeCustomer({ type: "employee", joinedYear: 2010 });
    // (400 - 120 + 30) * 1.14 = 353.4
    assert.equal(p.process(emp, [makeItem({ price: 400 })], "", false, false, true), 353.4);
  });
});

test("discount: unknown customer type gets 0% discount", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const unknown = makeCustomer({ type: "vip", joinedYear: 2010 });
    // (400 + 30) * 1.14 = 490.2
    assert.equal(p.process(unknown, [makeItem({ price: 400 })], "", false, false, true), 490.2);
  });
});

// ---------------------------------------------------------------------------
// 3. Coupons
// ---------------------------------------------------------------------------
test("coupon: null, undefined, and empty string do not log invalid coupon", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer();
    p.process(c, [makeItem()], "", false, false, true);
    p.process(c, [makeItem()], null as any, false, false, true);
    p.process(c, [makeItem()], undefined as any, false, false, true);
    assert.deepEqual(p.log, []);
  });
});

test("coupon: WELCOME10 stacks on original subtotal for first order, logs invalid on repeat order", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const firstOrderCustomer = makeCustomer({ type: "gold", joinedYear: 2020, orders: [] });
    // gold6 (7%) + WELCOME10 (10%) = 17% of original 400 = 68
    // (400 - 68 + 30) * 1.14 = 412.68
    assert.equal(
      p.process(firstOrderCustomer, [makeItem({ price: 400 })], "WELCOME10", false, false, true),
      412.68
    );
    assert.deepEqual(p.log, []);

    const repeatCustomer = makeCustomer({ type: "gold", joinedYear: 2020, orders: [{ total: 100 }] });
    // No coupon applied -> 458.28, and logs invalid coupon even though code exists
    assert.equal(
      p.process(repeatCustomer, [makeItem({ price: 400 })], "WELCOME10", false, false, true),
      458.28
    );
    assert.deepEqual(p.log, ["Invalid coupon WELCOME10"]);
  });
});

test("coupon: BLACKFRIDAY applies 50 off in November only", () => {
  const c = makeCustomer({ type: "regular" });

  withFixedDate(NOVEMBER_DATE, () => {
    const p = new OrderProcessor();
    // (200 - 50 + 30) * 1.14 = 205.2
    assert.equal(p.process(c, [makeItem({ price: 200 })], "BLACKFRIDAY", false, false, true), 205.2);
    assert.deepEqual(p.log, []);
  });

  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    // (200 + 30) * 1.14 = 262.2
    assert.equal(p.process(c, [makeItem({ price: 200 })], "BLACKFRIDAY", false, false, true), 262.2);
    assert.deepEqual(p.log, ["Invalid coupon BLACKFRIDAY"]);
  });
});

test("coupon: unknown and whitespace-only coupons log invalid and continue", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer();
    // (100 + 30) * 1.14 = 148.2
    assert.equal(p.process(c, [makeItem({ price: 100 })], "NOPE", false, false, true), 148.2);
    assert.equal(p.process(c, [makeItem({ price: 100 })], "   ", false, false, true), 148.2);
    assert.deepEqual(p.log, ["Invalid coupon NOPE", "Invalid coupon    "]);
  });
});

// ---------------------------------------------------------------------------
// 4. Shipping, Weight Surcharge, Free Shipping, Gift Wrap & Tax
// ---------------------------------------------------------------------------
test("shipping: country, city, and express matrix", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const item = [makeItem({ price: 100 })];

    // EG Cairo: std 30, express 70 (VAT 14%)
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Cairo" }), item, "", false, false, true), 148.2);
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Cairo" }), item, "", true, false, true), 193.8);
    // EG Giza: std 30, express 70
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Giza" }), item, "", false, false, true), 148.2);
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Giza" }), item, "", true, false, true), 193.8);
    // EG Alex: std 40, express 80
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Alexandria" }), item, "", false, false, true), 159.6);
    assert.equal(p.process(makeCustomer({ country: "EG", city: "Alexandria" }), item, "", true, false, true), 205.2);
    // SA: std 150, express 250 (VAT 15%)
    assert.equal(p.process(makeCustomer({ country: "SA", city: "Riyadh" }), item, "", false, false, true), 287.5);
    assert.equal(p.process(makeCustomer({ country: "SA", city: "Riyadh" }), item, "", true, false, true), 402.5);
    // AE: std 150, express 250 (VAT 5%)
    assert.equal(p.process(makeCustomer({ country: "AE", city: "Dubai" }), item, "", false, false, true), 262.5);
    assert.equal(p.process(makeCustomer({ country: "AE", city: "Dubai" }), item, "", true, false, true), 367.5);
    // Other (US): std 300, express 400 (VAT 0%)
    assert.equal(p.process(makeCustomer({ country: "US", city: "NYC" }), item, "", false, false, true), 400);
    assert.equal(p.process(makeCustomer({ country: "US", city: "NYC" }), item, "", true, false, true), 500);
  });
});

test("shipping: weight surcharge boundary (10kg = 0 extra, >10kg = 5 per kg)", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ country: "US", city: "NYC" }); // 0% VAT, std shipping 300

    // Exact 10kg: 4 electronics (8) + 2 books (1) + 1 other (1) = 10 -> no surcharge
    const exact10 = [
      makeItem({ category: "electronics", price: 10, qty: 4 }),
      makeItem({ category: "books", price: 10, qty: 2 }),
      makeItem({ category: "other", price: 10, qty: 1 }),
    ];
    // subtotal = 70, shipping = 300
    assert.equal(p.process(c, exact10, "", false, false, true), 370);

    // 12.5kg: 5 electronics (10) + 3 books (1.5) + 1 other (1) = 12.5 -> (12.5 - 10) * 5 = 12.5
    const over10 = [
      makeItem({ category: "electronics", price: 10, qty: 5 }),
      makeItem({ category: "books", price: 10, qty: 3 }),
      makeItem({ category: "other", price: 10, qty: 1 }),
    ];
    // subtotal = 90, shipping = 312.5
    assert.equal(p.process(c, over10, "", false, false, true), 402.5);
  });
});

test("shipping: free shipping checks total after discount and BEFORE giftWrap/shipping/tax", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const gold = makeCustomer({ type: "gold", joinedYear: 2024, country: "US", city: "NYC" }); // 5% off, std=300, VAT=0%

    // 1000 / 0.95 -> test exact 1000 vs 1001 using unknown type (0% off) for clarity
    const nonRegular = makeCustomer({ type: "vip", country: "US", city: "NYC" });
    // total == 1000 -> STILL pays shipping (300)
    assert.equal(p.process(nonRegular, [makeItem({ price: 1000 })], "", false, false, true), 1300);
    // total == 1001 -> FREE shipping (0) even when express + heavy
    assert.equal(
      p.process(nonRegular, [makeItem({ price: 1001, qty: 1, category: "electronics" })], "", true, false, true),
      1001
    );
    // total == 990 + giftWrap 25 (= 1015) -> STILL pays shipping because check happens before giftWrap!
    assert.equal(
      p.process(nonRegular, [makeItem({ price: 990 })], "", false, true, true),
      1315
    );
    // Regular customer over 1000 still pays shipping
    const regular = makeCustomer({ type: "regular", country: "US", city: "NYC" });
    // 1500 - 30 (2%) + 300 = 1770
    assert.equal(p.process(regular, [makeItem({ price: 1500 })], "", false, false, true), 1770);
    // Gold customer after 5% discount: subtotal 1052.63 -> 1000 (not free), subtotal 1054 -> 1001.3 (free)
    assert.equal(p.process(gold, [makeItem({ price: 1054 })], "", true, false, true), 1001.3);
  });
});

test("giftWrap and tax: giftWrap (25) and shipping are both taxed", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ country: "EG", city: "Cairo" }); // std 30, VAT 14%
    // (100 + 25 + 30) * 1.14 = 155 * 1.14 = 176.7
    assert.equal(p.process(c, [makeItem({ price: 100 })], "", false, true, true), 176.7);
  });
});

// ---------------------------------------------------------------------------
// 5. Side Effects & Flagged Bugs
// ---------------------------------------------------------------------------
test("side effects: isTest=true does not mutate customer, send email, or log order processed", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ points: 50 });
    const logs = captureConsoleLog(() => {
      p.process(c, [makeItem({ price: 100 })], "BAD", false, false, true);
    });
    assert.equal(c.orders.length, 0);
    assert.equal(c.points, 50);
    assert.deepEqual(logs, []);
    assert.deepEqual(p.log, ["Invalid coupon BAD"]);
  });
});

test("side effects: isTest=false mutates orders (same items ref), points, emails (EGP hardcoded), and log", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ name: "Sara", email: "sara@example.com", country: "SA", city: "Riyadh", street: "King Rd", zip: "12345", points: 10 });
    const items = [makeItem({ price: 100 })];

    const consoleLogs = captureConsoleLog(() => {
      const total = p.process(c, items, "", false, false, false);
      // (100 + 150) * 1.15 = 287.5
      assert.equal(total, 287.5);
    });

    assert.equal(c.orders.length, 1);
    assert.equal(c.orders[0].items, items); // FLAGGED: stores direct mutable reference
    assert.equal(c.orders[0].total, 287.5);
    assert.equal(c.orders[0].date.toISOString(), DEFAULT_DATE);
    assert.equal(c.points, 38); // 10 + floor(287.5 / 10) = 38
    assert.deepEqual(consoleLogs, [
      // FLAGGED: currency is hardcoded to "EGP" even for SA
      "EMAIL to=sara@example.com subject=Order confirmed body=Hi Sara, your total is 287.5 EGP. Shipping to King Rd, Riyadh, 12345, SA",
    ]);
    assert.deepEqual(p.log, ["Order processed for sara@example.com total=287.5"]);
  });
});

test("flagged bug: employee order wipes out existing points to 0", () => {
  withFixedDate(DEFAULT_DATE, () => {
    const p = new OrderProcessor();
    const emp = makeCustomer({ type: "employee", points: 120 });
    captureConsoleLog(() => {
      p.process(emp, [makeItem({ price: 200 })], "", false, false, false);
    });
    assert.equal(emp.points, 0);
  });
});

test("flagged bug: BLACKFRIDAY exceeding subtotal produces negative subtotal/tax impact", () => {
  withFixedDate(NOVEMBER_DATE, () => {
    const p = new OrderProcessor();
    const c = makeCustomer({ country: "US", city: "NYC" }); // std 300, VAT 0%
    // Subtotal 30 - 50 = -20; + 300 shipping = 280
    assert.equal(p.process(c, [makeItem({ price: 30 })], "BLACKFRIDAY", false, false, true), 280);

    // If non-regular? No, free shipping requires total > 1000.
    // Still proves negative pre-shipping amount (-20) is never clamped to 0!
  });
});

// ---------------------------------------------------------------------------
// 6. printInvoice & sendEmail
// ---------------------------------------------------------------------------
test("printInvoice: exact output across EG, SA, AE, and other countries (hardcoded EGP)", () => {
  const p = new OrderProcessor();
  const items = [
    makeItem({ name: "Book", price: 50, qty: 2, category: "books" }),
    makeItem({ name: "Pen", price: 10, qty: 3, category: "other" }),
  ];

  const cases = [
    { country: "EG", expectedVat: 14 },
    { country: "SA", expectedVat: 15 },
    { country: "AE", expectedVat: 5 },
    { country: "US", expectedVat: 0 },
  ];

  for (const { country, expectedVat } of cases) {
    const c = makeCustomer({
      name: "Mona",
      street: "5 Main St",
      city: "City",
      zip: "00000",
      country,
    });
    const invoice = p.printInvoice(c, items, 999.99);
    assert.equal(
      invoice,
      "INVOICE\n" +
        "Mona\n" +
        `5 Main St, City, 00000, ${country}\n` +
        "----------------\n" +
        "Book x2 = 100\n" +
        "Pen x3 = 30\n" +
        "Subtotal: 130\n" +
        `VAT: ${expectedVat}%\n` +
        "TOTAL: 999.99 EGP\n"
    );
  }
});

test("sendEmail: prints exact EMAIL console.log format", () => {
  const p = new OrderProcessor();
  const logs = captureConsoleLog(() => {
    p.sendEmail("a@b.com", "Hi", "Body");
  });
  assert.deepEqual(logs, ["EMAIL to=a@b.com subject=Hi body=Body"]);
});
