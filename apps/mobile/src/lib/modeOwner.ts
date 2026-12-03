/** Which account the device's saved Hire / Earn side belongs to (providers/ModeProvider keeps the side itself). */
export const MODE_OWNER_KEY = 'taskdrop.mode.owner';

/** True when a different person than the one who chose the saved side is now signed in. Nothing saved yet: no. */
export const modeBelongsToOtherPerson = (savedOwner: string | null, userId: string): boolean =>
  savedOwner !== null && savedOwner !== '' && savedOwner !== userId;
