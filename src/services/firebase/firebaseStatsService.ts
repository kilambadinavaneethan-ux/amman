import { db } from "../../config/firebase";
import { collection, getCountFromServer } from "firebase/firestore";
import { BACKUP_COLLECTIONS, CollectionCategory } from "../backupService";

export interface CollectionStatItem {
  key: string;
  name: string;
  label: string;
  category: CollectionCategory;
  count: number;
  icon: string;
}

export interface DatabaseStats {
  // Legacy individual count fields for backwards compatibility
  customers: number;
  orders: number;
  items: number;
  payments: number;
  expenses: number;
  workers: number;
  deliveryPartners: number;
  rawMaterialSuppliers: number;
  rawMaterialLogs: number;
  deliveryTrips: number;
  deliveryPayments: number;
  contractWorkers: number;
  profitTransactions: number;
  visitingCards: number;

  // Modernized comprehensive telemetry fields
  allCollectionCounts: Record<string, number>;
  collectionsList: CollectionStatItem[];
  totalDocuments: number;
  collectionsCount: number;
  activeCollectionsCount: number;
  emptyCollectionsCount: number;
  largestCollections: CollectionStatItem[];
  categoryBreakdown: Record<string, number>;
}

export async function fetchDatabaseStats(): Promise<DatabaseStats> {
  const counts: Record<string, number> = {};
  const collectionsList: CollectionStatItem[] = [];

  const categoryBreakdown: Record<string, number> = {
    "Core Business": 0,
    "Expenses & Ledger": 0,
    "Workforce & Payroll": 0,
    "Delivery & Logistics": 0,
    "Operations & Stock": 0,
    "Automations & Reminders": 0,
    "Media & System": 0,
  };

  let totalDocs = 0;

  await Promise.all(
    BACKUP_COLLECTIONS.map(async (col) => {
      let count = 0;
      try {
        const colRef = collection(db, col.collectionName);
        const snapshot = await getCountFromServer(colRef);
        count = snapshot.data().count;
      } catch (_e) {
        count = 0;
      }

      counts[col.key] = count;
      totalDocs += count;

      if (col.category in categoryBreakdown) {
        categoryBreakdown[col.category] += count;
      }

      collectionsList.push({
        key: col.key,
        name: col.collectionName,
        label: col.label,
        category: col.category,
        count,
        icon: col.icon,
      });
    })
  );

  // Sort collections alphabetically by label for display
  collectionsList.sort((a, b) => a.label.localeCompare(b.label));

  // Determine active and empty tables
  const activeCollectionsCount = collectionsList.filter((c) => c.count > 0).length;
  const emptyCollectionsCount = collectionsList.filter((c) => c.count === 0).length;

  // Determine top 5 largest collections
  const largestCollections = [...collectionsList]
    .sort((a, b) => b.count - a.count)
    .filter((c) => c.count > 0)
    .slice(0, 5);

  return {
    // Backwards-compatible legacy fields
    customers: counts.customers || 0,
    orders: counts.orders || 0,
    items: counts.items || 0,
    payments: counts.payments || 0,
    expenses: counts.expenses || 0,
    workers: counts.workers || 0,
    deliveryPartners: counts.deliveryPartners || 0,
    rawMaterialSuppliers: counts.rawMaterialSuppliers || 0,
    rawMaterialLogs: counts.rawMaterialLogs || 0,
    deliveryTrips: counts.deliveryTrips || 0,
    deliveryPayments: counts.deliveryPayments || 0,
    contractWorkers: counts.contractWorkers || 0,
    profitTransactions: counts.profitTransactions || 0,
    visitingCards: counts.visitingCards || 0,

    // Comprehensive telemetry fields
    allCollectionCounts: counts,
    collectionsList,
    totalDocuments: totalDocs,
    collectionsCount: BACKUP_COLLECTIONS.length,
    activeCollectionsCount,
    emptyCollectionsCount,
    largestCollections,
    categoryBreakdown,
  };
}
