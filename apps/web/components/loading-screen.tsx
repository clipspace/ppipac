export function LoadingScreen({ label = "Opening the desk…" }: { label?: string }) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="flex min-h-dvh flex-col justify-between bg-paper px-6 py-6 text-ink"
    >
      <div
        className="flex min-h-[calc(100dvh-3rem)] flex-col justify-between"
        aria-busy="true"
        aria-live="polite"
      >
        <div>
          <p className="font-display text-[34px] leading-9 font-bold tracking-[-0.06em] text-ink">
            ppipac
          </p>
          <p className="mt-3.5 max-w-[290px] font-serif text-md leading-6 text-ink">
            A control room for conversations that live on your machine.
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-sm text-moss">
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-signal" />
          </span>
          <p>{label}</p>
        </div>
      </div>
    </main>
  );
}

export function FullPaneState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-5 py-12">
      <div className="w-full max-w-md rounded-[20px] border border-rule bg-paper-raised p-6">
        <p className="font-display text-xl leading-tight font-bold tracking-tight text-ink">
          {title}
        </p>
        <p className="mt-3 text-sm leading-6 text-moss">{body}</p>
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  );
}
