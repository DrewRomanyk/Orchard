/** Command does here what Control does elsewhere. */
export const mac = /^(Mac|iP)/.test(navigator.platform);

/** Whether the key that belongs to a shortcut is held, and not the other one: on a Mac, Control belongs to the text and to the right click. */
export const isHeld = ({ metaKey, ctrlKey }: { metaKey: boolean; ctrlKey: boolean }): boolean => (mac ? metaKey && !ctrlKey : ctrlKey && !metaKey);

export const ENTER = mac ? "⏎" : "Enter";
export const WITH_ENTER = mac ? "⌘⏎" : "Ctrl Enter";
export const WITH_CLICK = mac ? "⌘ click" : "Ctrl click";
