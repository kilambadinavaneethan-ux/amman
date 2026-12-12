import ProtectedRoute from "../src/components/ProtectedRoute";
import CustomerProfile from "../src/pages/CustomerProfile";

export default function CustomerProfileRoute() {
  return (
    <ProtectedRoute>
      <CustomerProfile />
    </ProtectedRoute>
  );
}
