import { Clock } from '../../domain/messaging/ports/clock.js';

/** Adapter do relógio real. `performance.now()` é monotônico e imune a NTP. */
export class SystemClock extends Clock {
  now() {
    return new Date();
  }

  monotonicMs() {
    return performance.now();
  }
}
