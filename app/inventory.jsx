import ProtectedRoute from "../src/components/ProtectedRoute";
import Inventory from "../src/pages/Inventory";

export default function InventoryRoute() {
  return (
    <ProtectedRoute>
      <Inventory />
    </ProtectedRoute>
  );
}
