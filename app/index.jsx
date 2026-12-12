import ProtectedRoute from "../src/components/ProtectedRoute";
import Home from "../src/pages/Home";

export default function HomeRoute() {
  return (
    <ProtectedRoute>
      <Home />
    </ProtectedRoute>
  );
}

