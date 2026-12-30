import { Link } from 'react-router-dom';
import { Orbit } from 'lucide-react';
import { AuthArt } from './AuthArt';

/** Both the cut and the artwork lean 8° (0.14 = tan 8°). */
const CUT =
  '[clip-path:polygon(0_0,100%_0,100%_calc(100%_-_min(14vw,7rem)),0_100%)] lg:[clip-path:polygon(0_0,100%_0,100%_100%,14dvh_100%)]';

/**
 * Split auth screen: the form on the left and a tilted board on the right,
 * separated by a diagonal cut. On small screens the board is a strip on top.
 */
export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-app lg:grid lg:grid-cols-[minmax(26rem,5fr)_7fr]">
      <div
        className={`h-40 shrink-0 overflow-hidden bg-[linear-gradient(135deg,#7c8bff,#3b3fb8)] sm:h-64 lg:sticky lg:top-0 lg:order-2 lg:h-dvh ${CUT}`}
      >
        {/* Cut 10 px earlier on small screens, so a line of colour separates the board from the page. */}
        <AuthArt className={`block h-[calc(100%-10px)] w-full lg:h-full ${CUT}`} />
      </div>

      <div className="flex w-full flex-1 flex-col justify-center px-6 pb-8 pt-2 lg:py-10">
        <div className="mx-auto w-full max-w-sm">
          <Link to="/" className="mb-5 inline-flex items-center gap-2 lg:mb-8">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg">
              <Orbit className="h-4 w-4" />
            </span>
            <span className="text-lg font-semibold tracking-tight text-fg">Orbit</span>
          </Link>

          <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}

          <div className="mt-6">{children}</div>
          {footer && <div className="mt-6 text-xs text-muted">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
