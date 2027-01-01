import Link from "next/link";
import { EntryScreen } from "./entry-screen";

export default function NotFoundPage() {
  return (
    <EntryScreen title="Page not found">
      <p>The address is wrong, or the workspace was deleted.</p>
      <p>
        <Link href="/dashboard">Go to the dashboard</Link>
      </p>
    </EntryScreen>
  );
}
