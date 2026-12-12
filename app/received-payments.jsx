import ProtectedRoute from "../src/components/ProtectedRoute";
import ReceivedPayments from "../src/pages/ReceivedPayments";

export default function ReceivedPaymentsRoute() {
  return (
    <ProtectedRoute>
      <ReceivedPayments />
    </ProtectedRoute>
  );
}
