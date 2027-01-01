import Link from "next/link";
import { BrandMark } from "./brand";

export default function NotFoundPage() {
  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <BrandMark />
        <h1>Page not found</h1>
        <p>
          <Link href="/dashboard">Go to the dashboard</Link>
        </p>
      </section>
    </main>
  );
}
