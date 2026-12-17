import { createObserveModule } from '@nestjs/observe';

// One call, shared by AppModule (ObserveModule) and main.ts (ObserveInstrument).
export const { ObserveModule, ObserveInstrument } = createObserveModule();

/**
 * Telemetry is on only when the app is linked (OBSERVE_APP_KEY set) and not under tests.
 * Read from process.env at import time: `nest start --env-file .env` loads it before this runs.
 */
export const observeEnabled =
  Boolean(process.env.OBSERVE_APP_KEY) && process.env.NODE_ENV !== 'test';
