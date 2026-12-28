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
export const Rocket = (props: Props) => <Icon {...props}><path d="M8 1.8c2.2 1.6 3.2 3.8 3.2 6.4L10 10.8H6L4.8 8.2C4.8 5.6 5.8 3.4 8 1.8zM4.8 8.2l-2 2.3v2.3L6 10.8M11.2 8.2l2 2.3v2.3L10 10.8M8 12.6v1.6" /><circle cx="8" cy="6.4" r=".9" /></Icon>;
export const Globe = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="5.8" /><path d="M2.2 8h11.6M8 2.2c2 1.7 2.8 3.6 2.8 5.8S10 12.1 8 13.8C6 12.1 5.2 10.2 5.2 8S6 3.9 8 2.2z" /></Icon>;
export const Bolt = (props: Props) => <Icon {...props}><path d="M9 1.8 3.5 9.2h4L7 14.2l5.5-7.4h-4z" /></Icon>;
export const Shield = (props: Props) => <Icon {...props}><path d="M8 1.9 13 3.7v4c0 3-2 5.2-5 6.4-3-1.2-5-3.4-5-6.4v-4z" /></Icon>;
export const Mountain = (props: Props) => <Icon {...props}><path d="M1.8 13 6.2 4.3l2.9 5.3 1.6-2.7L14.2 13z" /></Icon>;
export const Card = (props: Props) => <Icon {...props}><rect x="1.8" y="3.5" width="12.4" height="9" rx="1.5" /><path d="M1.8 6.7h12.4M4.3 10h2.5" /></Icon>;
export const Flask = (props: Props) => <Icon {...props}><path d="M6 2.2h4M6.7 2.2v4l-3.8 6a1.1 1.1 0 0 0 .9 1.7h8.4a1.1 1.1 0 0 0 .9-1.7l-3.8-6v-4M4.7 9.8h6.6" /></Icon>;
export const Leaf = (props: Props) => <Icon {...props}><path d="M13.5 2.5c.3 6-2 9.7-6 9.7a4 4 0 0 1-4-4c0-4 3.7-5.9 10-5.7zM2.5 13.8C4 10.7 6 8.5 9 6.9" /></Icon>;
export const Book = (props: Props) => <Icon {...props}><path d="M8 4.2C6.5 3 4.5 2.7 2.3 2.9v9.3c2.2-.2 4.2.1 5.7 1.3 1.5-1.2 3.5-1.5 5.7-1.3V2.9C11.5 2.7 9.5 3 8 4.2zM8 4.2v9.3" /></Icon>;
export const Wrench = (props: Props) => <Icon {...props}><path d="M13.6 4.7a3.6 3.6 0 0 1-4.8 4.4l-4.4 4.4a1.35 1.35 0 0 1-1.9-1.9l4.4-4.4a3.6 3.6 0 0 1 4.4-4.8L9.2 4.5l.3 2 2 .3z" /></Icon>;
export const Compass = (props: Props) => <Icon {...props}><circle cx="8" cy="8" r="5.9" /><path d="m10.6 5.4-1.5 3.7-3.7 1.5 1.5-3.7z" /></Icon>;
export const Heart = (props: Props) => <Icon {...props}><path d="M8 13.3C4.5 11 2.2 8.7 2.2 6.1A3 3 0 0 1 8 5a3 3 0 0 1 5.8 1.1c0 2.6-2.3 4.9-5.8 7.2z" /></Icon>;
export const Camera = (props: Props) => <Icon {...props}><path d="M2 4.9h2.8l1.2-1.9h4l1.2 1.9H14v7.9H2z" /><circle cx="8" cy="8.7" r="2.2" /></Icon>;
export const Music = (props: Props) => <Icon {...props}><path d="M6 11.8V3.3l7-1.3v8.5" /><circle cx="4.3" cy="11.8" r="1.7" /><circle cx="11.3" cy="10.5" r="1.7" /></Icon>;
