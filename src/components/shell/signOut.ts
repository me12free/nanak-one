export async function signOut(reason: "switch" | "signedout" | "expired") {
  try {
    await fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", credentials: "same-origin" });
  } finally {
    window.location.replace(`/login?${reason}=1`);
  }
}
