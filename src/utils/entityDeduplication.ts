/**
 * Tracks claimed entities across workers, suppliers, delivery partners, and customers
 * using unique document IDs and normalized 10-digit phone numbers (never by name,
 * so distinct customers who share the same name remain visible).
 */
export function createEntityClaimRegistry() {
  const claimedKeys = new Set<string>();

  const getEntityKeys = (item: any): string[] => {
    const keys: string[] = [];
    if (item?.id) keys.push(`id:${item.id}`);

    const rawPhone = String(
      item?.phone ||
        item?.contactNumber ||
        item?.mobile ||
        item?.phoneNumber ||
        item?.mobileNumber ||
        item?.supplierPhone ||
        item?.driverPhone ||
        ""
    );
    const cleanPhone = rawPhone.replace(/[^\d]/g, "");
    if (cleanPhone.length >= 10) {
      keys.push(`phone:${cleanPhone.slice(-10)}`);
    }

    return keys;
  };

  const isClaimed = (item: any): boolean => {
    const keys = getEntityKeys(item);
    return keys.some((k) => claimedKeys.has(k));
  };

  const claimItem = (item: any): void => {
    const keys = getEntityKeys(item);
    keys.forEach((k) => claimedKeys.add(k));
  };

  return { isClaimed, claimItem };
}
