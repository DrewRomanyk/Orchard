import type { ReactNode, SVGProps } from "react";

// Drawn for Orchard on a field of 16 by 16. They say nothing to a screen reader, so the button around one needs a name.
function Icon({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

type Props = SVGProps<SVGSVGElement>;

export const ArrowLeft = (props: Props) => <Icon {...props}><path d="M10 3.5 5.5 8l4.5 4.5" /></Icon>;
export const ArrowRight = (props: Props) => <Icon {...props}><path d="M6 3.5 10.5 8 6 12.5" /></Icon>;
export const Check = (props: Props) => <Icon {...props}><path d="m3.5 8.5 3 3 6-7" /></Icon>;
export const ChevronDown = (props: Props) => <Icon {...props}><path d="m4 6 4 4 4-4" /></Icon>;
export const ChevronRight = (props: Props) => <Icon {...props}><path d="m6 4 4 4-4 4" /></Icon>;
export const Close = (props: Props) => <Icon {...props}><path d="m4 4 8 8M12 4l-8 8" /></Icon>;
export const Menu = (props: Props) => <Icon {...props}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></Icon>;
export const Plus = (props: Props) => <Icon {...props}><path d="M8 3.5v9M3.5 8h9" /></Icon>;
export const Search = (props: Props) => <Icon {...props}><circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3.3 3.3" /></Icon>;
export const SidePanel = (props: Props) => <Icon {...props}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M9.8 3v10" /></Icon>;
