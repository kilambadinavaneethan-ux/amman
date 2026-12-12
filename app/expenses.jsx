import ProtectedRoute from "../src/components/ProtectedRoute";
import Expenses from "../src/pages/Expenses";

export default function ExpensesRoute() {
  return (
    <ProtectedRoute>
      <Expenses />
    </ProtectedRoute>
  );
}
