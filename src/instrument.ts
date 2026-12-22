import * as Sentry from '@sentry/nestjs';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import { configService } from './config/config.service';

const sentry = configService.sentryConfig;

// Ensure to call this before requiring any other modules!
Sentry.init({
  dsn: sentry.dsn,
  environment: sentry.environment,
  release: sentry.release,
  integrations: [
    // enables Profiling
    nodeProfilingIntegration(),
  ],
  // Enables Tracing.
  tracesSampleRate: sentry.tracesSampleRate,
  // Enables Profiling for every session.
  profileSessionSampleRate: sentry.profileSessionSampleRate,
  profileLifecycle: 'trace',
});
