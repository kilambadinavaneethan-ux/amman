import { roundCurrency } from "./currency";

/**
 * Resolves the effective balance owed BY an entity to the business
 * (positive = pending due owed to business, negative = advance credit with business).
 * For non-customers (workers, suppliers, delivery partners), stored balances are
 * business-payable-positive, so the sign is inverted to match customer-due polarity.
 */
export function resolveEntityDueBalance(
  entity: Record<string, any> | null | undefined,
  isNonCustomer = false,
): number {
  if (!entity) return 0;
  const raw =
    entity.totalPending !== undefined
      ? Number(entity.totalPending)
      : entity.balance !== undefined
        ? Number(entity.balance)
        : Number(entity.pendingAmount || 0);
  const safeRaw = Number.isFinite(raw) ? raw : 0;
  return roundCurrency(isNonCustomer ? -safeRaw : safeRaw);
}

/**
 * Resolves an order's prior customer balance before this order was applied.
 *
 * Uses the persisted `order.previousBalance` when available. For legacy orders
 * saved without `previousBalance`, only `completed` orders have had their
 * `balanceDue` added to `customerCurrentPending`, so non-completed orders must
 * NOT subtract `balanceDue` (doing so produces a false negative advance credit).
 */
export function resolveOrderPreviousBalance(
  order: Record<string, any> | null | undefined,
  customerCurrentPending: number,
): number {
  if (!order) return 0;

  if (
    order.previousBalance !== undefined &&
    order.previousBalance !== null &&
    order.previousBalance !== "" &&
    Number.isFinite(Number(order.previousBalance))
  ) {
    return roundCurrency(Number(order.previousBalance));
  }

  if (order.isRawMaterialOrder || order.status === "cancelled") {
    return 0;
  }

  const currentPending = Number.isFinite(Number(customerCurrentPending))
    ? roundCurrency(Number(customerCurrentPending))
    : 0;

  // Non-completed orders (in-transit, pending) have not been posted to customer.totalPending.
  if (order.status !== "completed") {
    return currentPending;
  }

  const thisOrderUnpaid = roundCurrency(Number(order.balanceDue || 0));
  const inferredPrev = roundCurrency(currentPending - thisOrderUnpaid);

  // If the customer has no advance balance currently (>= 0), do not fabricate a
  // negative advance credit when a legacy completed order's balance was paid later.
  if (currentPending >= 0 && inferredPrev < 0) {
    return 0;
  }

  return inferredPrev;
}
