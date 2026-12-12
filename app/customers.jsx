import ProtectedRoute from "../src/components/ProtectedRoute";
import Customers from "../src/pages/Customers";

export default function CustomersRoute() {
  return (
    <ProtectedRoute>
      <Customers />
    </ProtectedRoute>
  );
}

