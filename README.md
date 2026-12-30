# Legacy Checkout Module — Refactoring & Flagged Bugs

This repository holds a behavior-preserving refactor of the legacy checkout module (`before.ts` -> `after.ts`).

The original code is running in production, so the ground rule for this task was strict: **clean up the structure without changing any output, side effect, or edge-case behavior.** Whenever something looked like a bug or a questionable business rule, it was intentionally left intact and flagged below instead of being fixed silently.

## Files

- `before.ts` — The original legacy module, kept untouched as a baseline.
- `after.ts` — The refactored version with the same public API (`Customer`, `OrderProcessor`, `process`, `printInvoice`, `sendEmail`).
- `checkout.test.ts` — Characterization tests (Node's built-in `node:test` runner) that lock down the current behavior across both files.

## Running the Tests

Requires Node 24+ (runs TypeScript files directly with no build step).

Run against the original code:

```powershell
node --test checkout.test.ts
```

Run against the refactored code:

```powershell
$env:TARGET_MODULE="./after.ts"; node --test checkout.test.ts
```

### Verification Summary

- Characterization suite: **22 / 22 passing** on both `before.ts` and `after.ts`.
- Differential check (comparing `before.ts` vs `after.ts` across customer types, countries, cities, coupons, months, loyalty boundaries, floating-point prices, negative prices, and prototype keys like `"toString"` / `"constructor"`): **54,880 cases checked, 0 mismatches**.

Checks covered return values, `console.log` email output, `processor.log`, `customer.points`, `customer.orders` length/total/date, and `printInvoice` output.

## What Changed in `after.ts`

- Replaced nested `if/else` blocks in `process` with guard clauses (`-1` for no items, `-2` for no customer).
- Moved magic numbers and strings into named `as const` constants.
- Unified duplicated logic into a single source of truth:
  - VAT rates (`VAT_PERCENT_BY_COUNTRY`, stored as integer percentages to avoid `0.14 * 100 === 14.000000000000002` in invoice output).
  - Address formatting (`formatAddress`).
  - Subtotal calculation (`calculateSubtotal`).
- Extracted pure helper functions for discounts, coupons, weight, shipping, VAT, and rounding so `process` reads top-to-bottom as a clear pipeline.
- Captured `new Date()` once per `process` call instead of reading the system clock multiple times.
- Isolated side effects (order recording, points update, email, logging) inside a private `recordOrder` method.
- Guarded dynamic object lookups with `Object.hasOwn(...)` to avoid `Object.prototype` collisions.
- Switched loose `==` / `!=` comparisons to strict `===` / `!==` (with explicit `null` and `undefined` checks).
- Added explicit `Item` and `OrderRecord` types instead of `any[]`.

---

## Flagged Bugs & Open Questions

None of these were changed during the refactor. Each one is marked with a `// FLAGGED BUG:` comment in `after.ts` and needs a decision from Product/Finance before we open a follow-up fix PR.

### High Priority

1. **Employee orders wipe out existing loyalty points**
   - **Current behavior:** Points are added first (`customer.points += Math.floor(total / 10)`), and then `if (customer.type === "employee") customer.points = 0;`. If an employee previously earned points (for example, `120` points before becoming an employee), placing an order resets their balance to `0`.
   - **Why it looks wrong:** The original comment says *"employees don't earn points"*, which usually means *"skip accrual"*, not *"delete their existing balance"*.
   - **Suggested fix:** Check `if (customer.type !== "employee")` before adding points.

2. **No floor at `0` after discounts**
   - **Current behavior:** `totalAfterDiscount = subtotal - (customerDiscount + coupon.amount)` can go negative. For example, a `30` subtotal with `BLACKFRIDAY` (`-50`) in November becomes `-20` before shipping and tax.
   - **Why it looks wrong:** A coupon shouldn't credit a negative item subtotal or reduce shipping/tax below what's owed.
   - **Suggested fix:** Clamp with `Math.max(0, totalAfterDiscount)` once confirmed.

3. **Currency is hardcoded to `EGP` for every country**
   - **Current behavior:** Both the confirmation email and `printInvoice` always print `EGP`, even when `customer.country` is `SA`, `AE`, or anywhere else.
   - **Why it looks wrong:** Customers outside Egypt either see the wrong currency symbol or are being billed in EGP without any explicit conversion note.
   - **Suggested fix:** Confirm whether all orders are truly billed in EGP or map currency per country (`EG` -> `EGP`, `SA` -> `SAR`, `AE` -> `AED`, etc.).

### Medium Priority

4. **Order history stores a live reference to the caller's `items` array**
   - **Current behavior:** `customer.orders.push({ items, total, date })` saves the exact array reference passed into `process`. If the caller later mutates that array (e.g., clears a cart), past order records change silently.
   - **Suggested fix:** Clone the array and item objects when saving (`items.map((item) => ({ ...item }))`).

5. **VAT is applied to shipping and gift wrap**
   - **Current behavior:** Tax is calculated on `(subtotal - discount + giftWrap + shipping)`, not just on the discounted items.
   - **Why to check:** This may be legally required in some jurisdictions and wrong in others. Finance should confirm per country (`EG`, `SA`, `AE`).

6. **Coupons stack with customer, loyalty, and employee discounts on the original subtotal**
   - **Current behavior:** An employee (`30%`) using `WELCOME10` (`10%`) on a first order gets `40%` off the original subtotal. A platinum member with 5+ years loyalty (`12%`) gets `22%`.
   - **Why to check:** Confirm whether stacking is intentional and whether percentage coupons should apply to the original subtotal or the already-discounted amount.

7. **No input validation for negative or zero prices/quantities**
   - **Current behavior:** Negative `price` or `qty` values are accepted silently and flow straight into totals, shipping weight, and tax.
   - **Suggested fix:** Define clear validation rules (reject vs. return an error code) once callers can handle them.

8. **Binary floating-point rounding (`Math.round(value * 100) / 100`)**
   - **Current behavior:** Classic JS floating-point edge cases can misround half-cent values (e.g., `1.005 * 100` evaluates to `100.49999999999999`, rounding down to `1`).
   - **Suggested fix:** Calculate internally in minor units (piasters/halalas as integers) or use a decimal library.

### Low Priority

9. **Misleading coupon log messages**
   - **Current behavior:** Using a real coupon under the wrong condition — `WELCOME10` on a repeat order, or `BLACKFRIDAY` outside November — logs `"Invalid coupon <code>"` and continues checkout. Whitespace-only strings like `"   "` also trigger `"Invalid coupon    "`.
   - **Suggested fix:** Trim input (treat whitespace as empty) and log distinct reasons for unknown vs. ineligible coupons.

10. **Incomplete and inconsistent `printInvoice`**
    - **Current behavior:**
      - Does not guard against a `null`/`undefined` customer (unlike `process`).
      - Omits discount, coupon, shipping, gift wrap, and the actual VAT amount.
      - Prints line items and `Subtotal` without rounding.
      - Trusts the passed-in `total` without checking that it matches the items.
    - **Suggested fix:** Build the invoice from the same breakdown object produced during checkout.

## Deferred Design Follow-Ups

To keep the public API 100% backward-compatible with existing production callers, these structural improvements were intentionally left for a separate migration:

- **Long parameter list on `process(...)`** — Can later accept an `OrderRequest` object once callers are updated.
- **Address data clump on `Customer`** (`street`, `city`, `country`, `zip`) — Can later be grouped into an `Address` value object.
- **`sendEmail` coupled to `console.log`** — Should take an injected mailer interface when wired to a real email provider.
