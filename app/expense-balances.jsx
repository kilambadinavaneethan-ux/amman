import ProtectedRoute from "../src/components/ProtectedRoute";
import ExpenseBalances from "../src/pages/ExpenseBalances";

export default function ExpenseBalancesRoute() {
  return (
    <ProtectedRoute>
      <ExpenseBalances />
    </ProtectedRoute>
  );
}
