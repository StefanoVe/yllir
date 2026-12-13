import {
  ApplicationConfig,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  inject,
} from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { installChunkRecovery } from './core/chunk-recovery';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideAppInitializer(() => installChunkRecovery(inject(Router))),
  ],
};
