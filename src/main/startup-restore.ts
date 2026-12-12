type StartupRestore = { lazyRestore: boolean; headless: boolean; backgroundProfile: boolean; keepAlive?: boolean; deferBackground: boolean }

// Desktop launches load only what is on screen. Headless hosts have no one to select a pane.
export let shouldDeferStartupPane = ({ lazyRestore, headless, backgroundProfile, keepAlive, deferBackground }: StartupRestore) => lazyRestore && (!headless || !keepAlive && (!backgroundProfile || deferBackground))
