"use client";

import { useState } from "react";
import { apiUrl } from "./api";
import { disableNotifications } from "./notifications";

export function LogoutButton() {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const logout = async () => {
    setIsSubmitting(true);

    try {
      // The next person at this browser must not see notifications of this account.
      await disableNotifications().catch(() => undefined);
      await fetch(`${apiUrl}/auth/logout`, {
        method: "POST",
        credentials: "include"
      });
    } finally {
      window.location.assign("/login");
    }
  };

  return (
    <button className="quiet-button" disabled={isSubmitting} onClick={logout} type="button">
      {isSubmitting ? "Logging out..." : "Log out"}
    </button>
  );
}
