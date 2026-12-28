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
export const Changed = (props: Props) => <Icon {...props}><path d="M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8.5h4M6 11h4" /></Icon>;
export const Failed = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="6" /><path d="m6 6 4 4M10 6l-4 4" /></Icon>;
export const Dots = (props: Props) => <Icon {...props}><path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2" /></Icon>;
export const Menu = (props: Props) => <Icon {...props}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></Icon>;
export const MoreHorizontal = (props: Props) => <Icon {...props}><circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" /><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none" /></Icon>;
export const Plus = (props: Props) => <Icon {...props}><path d="M8 3.5v9M3.5 8h9" /></Icon>;
export const Search = (props: Props) => <Icon {...props}><circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3.3 3.3" /></Icon>;
export const SidePanel = (props: Props) => <Icon {...props}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M9.8 3v10" /></Icon>;
export const Widen = (props: Props) => <Icon {...props}><path d="M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4" /></Icon>;
export const Narrow = (props: Props) => <Icon {...props}><path d="M12.5 7H9V3.5M9 7l4-4M3.5 9H7v3.5M7 9l-4 4" /></Icon>;
export const Sidebar = (props: Props) => <Icon {...props}><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M6.2 3v10" /></Icon>;
export const Star = (props: Props) => <Icon {...props}><path d="m8 2.4 1.7 3.6 3.9.5-2.9 2.7.8 3.9L8 11.2l-3.5 1.9.8-3.9-2.9-2.7 3.9-.5z" /></Icon>;
export const Home = (props: Props) => <Icon {...props}><path d="M2.8 7.6 8 3l5.2 4.6M4.3 6.6v6.2h7.4V6.6" /></Icon>;
export const List = (props: Props) => <Icon {...props}><path d="M6 4.5h7M6 8h7M6 11.5h7M3 4.5h.1M3 8h.1M3 11.5h.1" /></Icon>;
export const Folder = (props: Props) => <Icon {...props}><path d="M2.5 12.5v-9h3.7l1.5 1.8h5.8v7.2z" /></Icon>;
export const Talk = (props: Props) => <Icon {...props}><path d="M3 3.5h10v7H7.5l-3 2.6v-2.6H3z" /></Icon>;
export const Gear = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="1.9" /><path d="M8 2.2v1.7M8 12.1v1.7M2.2 8h1.7M12.1 8h1.7M3.9 3.9l1.2 1.2M10.9 10.9l1.2 1.2M12.1 3.9l-1.2 1.2M5.1 10.9l-1.2 1.2" /><circle cx="8" cy="8" r="4.1" /></Icon>;
export const PullRequest = (props: Props) => <Icon {...props}><circle cx="4.5" cy="4" r="1.7" /><circle cx="4.5" cy="12" r="1.7" /><circle cx="11.5" cy="12" r="1.7" /><path d="M4.5 5.7v4.6M11.5 10.3V6.5a2 2 0 0 0-2-2H7.7M9.2 2.8 7.5 4.5l1.7 1.7" /></Icon>;
export const Switch = (props: Props) => <Icon {...props}><rect x="1.8" y="4.5" width="12.4" height="7" rx="3.5" /><circle cx="10.7" cy="8" r="1.5" fill="currentColor" /></Icon>;
export const Ticket = (props: Props) => <Icon {...props}><path d="M2.5 4.5h11v2.2a1.4 1.4 0 0 0 0 2.6v2.2h-11V9.3a1.4 1.4 0 0 0 0-2.6zM9.5 6.5v3" /></Icon>;
export const Page = (props: Props) => <Icon {...props}><path d="M4 2.5h5L12 5.5v8H4zM6.3 8h3.4M6.3 10.5h3.4" /></Icon>;
export const Deployed = (props: Props) => <Icon {...props}><rect x="2.5" y="9.5" width="11" height="4" rx="1" /><path d="M8 7.2V2.5M5.8 4.5 8 2.3l2.2 2.2M5 11.5h.1" /></Icon>;
export const Build = (props: Props) => <Icon {...props}><path d="M5 3.2 12 8l-7 4.8z" /></Icon>;
export const Chart = (props: Props) => <Icon {...props}><path d="M2.8 13.2h10.4M4.5 10.8V8.5M8 10.8V4.2M11.5 10.8V6.5" /></Icon>;
export const Thing = (props: Props) => <Icon {...props}><path d="M8 2.2 13.2 5v6L8 13.8 2.8 11V5zM2.8 5 8 7.9 13.2 5M8 7.9v5.9" /></Icon>;
export const Larger = (props: Props) => <Icon {...props}><path d="M9.5 2.8h3.7v3.7M6.5 13.2H2.8V9.5M13 3 9.2 6.8M3 13l3.8-3.8" /></Icon>;
export const Outside = (props: Props) => <Icon {...props}><path d="M6.5 3.5h-3v9h9v-3M9 3.2h3.8V7M12.6 3.4 7.5 8.5" /></Icon>;
export const ArrowUp = (props: Props) => <Icon {...props}><path d="M8 13V3.5M4 7.2l4-4 4 4" /></Icon>;
export const ArrowDown = (props: Props) => <Icon {...props}><path d="M8 3v9.5M4 8.8l4 4 4-4" /></Icon>;
export const Square = (props: Props) => <Icon {...props}><rect x="4" y="4" width="8" height="8" rx="1" /></Icon>;
export const Terminal = (props: Props) => <Icon {...props}><rect x="1.8" y="3" width="12.4" height="10" rx="1.5" /><path d="m4.5 6 2 2-2 2M8.2 10.2h3" /></Icon>;
export const Again = (props: Props) => <Icon {...props}><path d="M12.8 8a4.8 4.8 0 1 1-1.5-3.5M12.9 2.6v2.7h-2.7" /></Icon>;
export const Pause = (props: Props) => <Icon {...props}><path d="M6 4v8M10 4v8" /></Icon>;
export const Snoozed = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="5.8" /><path d="M8 4.8V8l2.2 1.6" /></Icon>;
export const Settled = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="5.8" /><path d="m5.5 8.2 1.8 1.8 3.3-3.7" /></Icon>;
export const ToTask = (props: Props) => <Icon {...props}><path d="M7.5 13.5H4v-11h5l3 3v2M11.3 9.3v4.4M9.1 11.5h4.4" /></Icon>;
export const Archive = (props: Props) => <Icon {...props}><path d="M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9.2h3" /></Icon>;
