import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="grid min-h-dvh place-items-center px-6 py-12">
      <div className="w-full max-w-md">
        <p className="text-3xl leading-none font-semibold tracking-[-0.04em] text-ink">
          ppipac
        </p>
        <hr className="my-6 border-rule" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          This page is not on the desk
        </h1>
        <p className="mt-2 text-sm leading-6 text-moss">
          The address may be mistyped, or the conversation may have moved. Your
          messages are still on the server.
        </p>
        <Link
          href="/app"
          className="mt-5 inline-flex min-h-11 items-center rounded-control border border-edge px-3.5 text-sm font-medium text-ink hover:bg-paper-sunk"
        >
          Back to conversations
        </Link>
      </div>
    </main>
  );
}
