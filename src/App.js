import React from "react";
import Signin from "./components/Signin";
import { Route, Routes } from "react-router-dom";
import { AuthContextProvider, UserAuth } from "./context/AuthContext";
import ChangePassword from "./components/ChangePassword";
import NotFound from "./components/NotFound";
import Admin from "./components/Profiles/Admin";
import User from "./components/Profiles/User";

// People whose account an admin just created must choose their own password first.
const Routed = () => {
  const { role, profile } = UserAuth();
  if (role && profile && profile.mustChangePassword) return <ChangePassword />;
  return (
    <Routes>
      <Route path="/" element={<Signin />} />
      <Route path="/user" element={<User />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

// Every screen draws its own top bar (see components/Account.jsx).
function App() {
  return (
    <div className="min-h-screen">
      <AuthContextProvider>
        <Routed />
      </AuthContextProvider>
    </div>
  );
}

export default App;
