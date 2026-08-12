import { randomUUID } from 'node:crypto';
import { IdGenerator } from '../../domain/messaging/ports/id-generator.js';

/**
 * Adapter de identidade baseado em UUID v4.
 *
 * `randomUUID` usa um buffer interno de entropia, portanto não paga syscall por
 * chamada — seguro em caminho quente de alta frequência.
 */
export class UuidIdGenerator extends IdGenerator {
  next() {
    return randomUUID();
  }
}
