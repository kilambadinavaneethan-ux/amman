import ProtectedRoute from "../src/components/ProtectedRoute";
import CreateInvoice from "../src/pages/CreateInvoice";

export default function CreateInvoiceRoute() {
  return (
    <ProtectedRoute>
      <CreateInvoice />
    </ProtectedRoute>
  );
}
