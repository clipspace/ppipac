const apiUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080"
).replace(/\/+$/, "");

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-8 px-6 py-16">
      <div className="space-y-3">
        <h1 className="text-5xl font-semibold tracking-tight">ppipac</h1>
        <p className="text-lg text-neutral-400">
          A calm, self-hosted control room for your conversations.
        </p>
      </div>

      <p className="text-sm leading-6 text-neutral-500">
        Phase 0 scaffold. The API is running independently; this page is
        intentionally minimal while the interface is designed.
      </p>

      <a
        className="w-fit rounded-full border border-neutral-700 px-4 py-2 text-sm font-medium text-neutral-200 transition-colors hover:border-neutral-500 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-300"
        href={`${apiUrl}/api/v1/health`}
      >
        Check backend health
      </a>
    </main>
  );
}
