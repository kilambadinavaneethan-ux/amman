import ProtectedRoute from "../src/components/ProtectedRoute";
import Orders from "../src/pages/Orders";

export default function OrdersRoute() {
  return (
    <ProtectedRoute>
      <Orders />
    </ProtectedRoute>
  );
}
