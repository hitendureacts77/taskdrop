/**
 * Home-screen widgets are Android only (nativeWidgets.android.ts). On the web and iOS every call here does nothing,
 * so neither bundle ever loads react-native-android-widget.
 */
export function registerWidgets(): void {}

/** Reads fresh widget data and redraws the widgets (throttled unless `force`). */
export async function syncWidgets(_opts: { force?: boolean } = {}): Promise<void> {}

/** Signed out: the widgets forget the last person and say "Open TaskDrop to sign in". */
export async function clearWidgets(): Promise<void> {}
