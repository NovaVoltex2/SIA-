import { Global, Module } from '@nestjs/common';
import { FieldEncryptionService } from './field-encryption.service.js';

/** Global: any repository can encrypt its sensitive fields. */
@Global()
@Module({
  providers: [FieldEncryptionService],
  exports: [FieldEncryptionService],
})
export class EncryptionModule {}
