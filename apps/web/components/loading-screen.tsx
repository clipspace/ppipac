export function LoadingScreen({ label = "Opening the desk…" }: { label?: string }) {
  return (
    <main id="main" tabIndex={-1} className="grid min-h-dvh place-items-center bg-paper px-6">
      <div className="w-full max-w-xs text-center" aria-busy="true" aria-live="polite">
        <p className="font-display text-3xl leading-none font-semibold tracking-[-0.04em] text-ink">
          ppipac
        </p>
        <div className="mx-auto mt-8 flex w-40 items-center gap-2" aria-hidden="true">
          <span className="h-px flex-1 bg-rule" />
          <span className="node-fill h-2 w-2 bg-ink" />
          <span className="h-px flex-1 bg-rule" />
        </div>
        <p className="mt-5 text-sm text-moss">{label}</p>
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
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-16">
      <div className="w-full max-w-md">
        <p className="text-2xl leading-tight font-semibold tracking-tight text-ink">
          {title}
        </p>
        <p className="mt-3 text-sm leading-6 text-moss">{body}</p>
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  );
}
