import globalTeardown from "./global-teardown";

// Register cleanup only AFTER admission. A rejected run must never close
// the running suite's tasks or clear its alerts.
export default async function globalSetup() {
  const { takeStagingSlot } = await import("../scripts/lib/staging-slot.mjs");
  const release = await takeStagingSlot();
  return () => {
    try {
      globalTeardown();
    } finally {
      release();
    }
  };
}
