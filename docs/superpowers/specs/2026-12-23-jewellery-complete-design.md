# Jewellery edition: everything left

Asked (Abhinav, 2026-12-23): study the available projects for code and build all the missing jewellery features,
English only. AI is for management only. The ISP edition must not change.

## Sources
| Project | Licence | Use |
|---|---|---|
| InvenTree | MIT | stock-count design (snapshot, count, differences, who counted) |
| Open Source POS | MIT, footer condition | ideas only (we do not want the footer) |
| gurukrupa_erpnext | MIT | job/karigar flow ideas |
| webotapp-academy/jewellery-software | README says MIT, no licence file | field lists for schemes, old gold, hallmarking, returns, suppliers |
| caratflow | AGPL-3.0 | ideas only |
| ERPNext, India Compliance | GPL-3.0 | ideas only |

No source code is copied: the stack differs (PHP, Python, Prisma) and the product is sold. New dependency:
`jsbarcode` (MIT) for tag barcodes.

## Rules the software enforces (confirm with a CA before live use)
- Goods 3% GST (HSN 7113): CGST+SGST in the shop's state, IGST otherwise (state from the GSTIN's first two digits,
  else the customer's state code). Repair/job work 5%.
- Invoice numbers restart each financial year (April), at most 16 characters: `INV/26-27/00001`, credit notes `CN/...`.
- Cash: under ₹2,00,000 per person per day across bills, later payments, scheme instalments and job advances
  (Income-tax Act 2025, s.186).
- PAN (or Form 97 declaration) for a sale above ₹2,00,000 (Rules 2026, r.159). Buyer address required from ₹50,000 taxable.
- Savings scheme: at most 11 monthly instalments, inside 365 days.

## Design
Everything stays in `server/editions/jewellery/`, `client/src/editions/jewellery/`, `mobile/src/jewellery/`. Core
changes only where the core must know: a `jewellery` file kind for photos, an AI feature switch, the digest day and
the missed-recurring-task sweep (both switched on by the edition).

## Not doing
Hindi/Marathi, multi-branch, e-invoicing/GSTR filing (Tally does filing), payment gateway, loyalty points.

## Tightened after code review

- The ₹2,00,000 cash limit also applies to one bill, one job (with its advance) and one scheme, not only per day.
- A scheme takes one instalment a month (missed ones can be caught up), nothing after a year, and its bonus is never
  paid out as money on a return.
- An advance above the job's bill, or on a cancelled job, is recorded as paid back.
- Counter staff: old gold only from a recorded purchase at the card's 24K rate; only their own bills and estimates in a
  customer's history.

