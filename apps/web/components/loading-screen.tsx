export function LoadingScreen({ label = "Opening the desk…" }: { label?: string }) {
  return (
    <main id="main" tabIndex={-1} className="m3-page grid min-h-dvh place-items-center bg-surface px-6">
      <div className="w-full max-w-xs text-center" aria-busy="true" aria-live="polite">
        <p className="text-headline-medium text-on-surface">
          ppipac
        </p>
        <div className="mx-auto mt-8 flex w-40 items-center gap-2" aria-hidden="true">
          <span className="h-px flex-1 bg-outline-variant" />
          <span className="m3-loading-dot h-2 w-2 rounded-full bg-primary" />
          <span className="h-px flex-1 bg-outline-variant" />
        </div>
        <p className="mt-5 text-body-medium text-on-surface-variant">{label}</p>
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
        <p className="text-headline-small text-on-surface">
          {title}
        </p>
        <p className="mt-3 text-body-medium text-on-surface-variant">{body}</p>
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    </div>
  );
}
