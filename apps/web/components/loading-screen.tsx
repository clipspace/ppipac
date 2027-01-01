import styles from "./loading-screen.module.css";

/**
 * Native BootScreen parity: the ppipac spectacles drawn as a single-colour
 * stroke that breathes gently in the centre. No copy, no progress bar — the
 * localized label is exposed to assistive tech only.
 */
export function PpipacMark({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="40 320 944 384"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle cx="304.9" cy="512" r="150.4" stroke="currentColor" strokeWidth="50.1" />
      <circle cx="719.1" cy="512" r="150.4" stroke="currentColor" strokeWidth="50.1" />
      <path
        d="M420.4 415 Q512 385.6 603.6 415"
        stroke="currentColor"
        strokeWidth="45.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M189.4 415 H80.4"
        stroke="currentColor"
        strokeWidth="50.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M834.6 415 H943.6"
        stroke="currentColor"
        strokeWidth="50.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Quiet brand-only loading screen: centered ppipac spectacles, one restrained
 * breathing cue and a visually hidden status for assistive tech. No copy walls.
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
        className="flex items-center justify-center"
      >
        <span className={`${styles.mark} inline-block shrink-0 select-none text-signal`}>
          <PpipacMark className="block h-auto w-full" />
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
