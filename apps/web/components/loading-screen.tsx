import styles from "./loading-screen.module.css";

/**
 * Quiet brand-only loading screen: centered ppipac mark, one restrained
 * activity cue and a visually hidden status for assistive tech. No copy walls.
 */
export function LoadingScreen({
  label = "Loading ppipac…",
}: {
  label?: string;
}) {
  return (
    <main
      id="main"
      tabIndex={-1}
      aria-busy="true"
      className="flex min-h-dvh items-center justify-center bg-paper px-6 py-6 text-ink focus:outline-none"
    >
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center gap-6"
      >
        <img
          src="/brand/logo/ppipac-app-icon.svg"
          alt=""
          width={96}
          height={96}
          draggable={false}
          aria-hidden="true"
          className={`${styles.mark} h-24 w-24 shrink-0 rounded-[21px] select-none sm:h-28 sm:w-28 sm:rounded-[24px]`}
        />
        <span
          aria-hidden="true"
          className="relative block h-0.5 w-16 overflow-hidden rounded-pill bg-rule"
        >
          <span
            className={`${styles.progress} absolute inset-y-0 left-1/3 w-1/3 rounded-pill bg-signal`}
          />
        </span>
        <span className="sr-only">{label}</span>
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
