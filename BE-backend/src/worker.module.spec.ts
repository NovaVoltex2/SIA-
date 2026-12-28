import { AuthModule } from './auth/auth.module.js';
import { AuthStoresModule } from './auth/auth-stores.module.js';
import { WorkerModule } from './worker.module.js';

const importsOf = (module: object) => Reflect.getMetadata('imports', module) as unknown[];

describe('authentication stores', () => {
  // Without them @nestjs/authentication stops the process at boot, but only with NODE_ENV=production.
  it('are registered in the API and in the worker', () => {
    expect(importsOf(AuthModule)).toContain(AuthStoresModule);
    expect(importsOf(WorkerModule)).toContain(AuthStoresModule);
  });
});
