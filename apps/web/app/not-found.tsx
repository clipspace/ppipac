import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="m3-page grid min-h-dvh place-items-center bg-surface px-6 py-12">
      <div className="w-full max-w-md">
        <p className="text-headline-medium text-on-surface">
          ppipac
        </p>
        <hr className="my-6 border-outline-variant" />
        <h1 className="text-headline-small text-on-surface">
          This page is not on the desk
        </h1>
        <p className="mt-2 text-body-medium text-on-surface-variant">
          The address may be mistyped, or the conversation may have moved. Your
          messages are still on the server.
        </p>
        <Link
          href="/app"
          className="m3-state mt-5 inline-flex min-h-10 items-center rounded-full border border-outline px-6 text-label-large text-primary"
        >
          Back to conversations
        </Link>
      </div>
    </main>
  );
}
