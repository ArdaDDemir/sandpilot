"use client";

import { useState } from "react";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export function LogoutButton() {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const logout = async () => {
    setIsSubmitting(true);

    try {
      await fetch(`${apiUrl}/auth/logout`, {
        method: "POST",
        credentials: "include"
      });
    } finally {
      window.location.assign("/login");
    }
  };

  return (
    <button disabled={isSubmitting} onClick={logout} type="button">
      {isSubmitting ? "Logging out" : "Log out"}
    </button>
  );
}
