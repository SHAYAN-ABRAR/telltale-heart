import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="grid min-h-[80dvh] place-items-center p-8">
      <div className="max-w-md">
        <h1 className="mb-6 text-3xl font-semibold tracking-tight">There is no page at this address</h1>
        <Link href="/" className={buttonClass()}>
          Go to the start page
        </Link>
      </div>
    </main>
  );
}
